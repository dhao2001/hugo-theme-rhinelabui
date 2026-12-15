import test from "node:test";
import assert from "node:assert/strict";
import { QualityGovernor, RefreshClock, cadenceDivisor, idleCadenceDivisor, parseRememberedQuality, QUALITY_MEMORY_VERSION, CALIBRATION_BUDGET } from "../src/scene/quality-governor.ts";
import { GPUFrameTiming } from "../src/scene/gpu-frame-timing.ts";

function measure(governor, ms, now, settled = true) {
  governor.setSamplingEligible(settled);
  for (let i = 0; i < 8; i++) governor.sample(ms, now);
  return governor.update(now, settled);
}

test("sustained severe settled load reduces only resolution after five wall-clock seconds", () => {
  const governor = new QualityGovernor();
  for (let now = 1000; now < 6000; now += 250) {
    assert.equal(measure(governor, 40, now), false);
    assert.equal(governor.state().scale, 1);
  }
  assert.equal(measure(governor, 40, 5999), false);
  assert.equal(measure(governor, 40, 6000), true);
  assert.equal(governor.state().scale, .92);
  assert.equal(governor.state().level, "high");
  assert.equal(governor.state().capture, 1);
  assert.equal(governor.state().decision, "severe scale down");
  assert.ok(governor.state().k > 1, "GPU-fit backpressure remains independent");
});

test("fallback cools down and requires a fresh five-second severe interval", () => {
  const governor = new QualityGovernor("auto", "max", { level: "medium", scale: .76, capture: .5 });
  measure(governor, 40, 1000);
  assert.equal(measure(governor, 40, 6000), true);
  assert.equal(governor.state().scale, .68);
  assert.equal(measure(governor, 40, 6500), false);
  assert.equal(measure(governor, 40, 6999), false);
  assert.equal(measure(governor, 40, 7000), false);
  for (let now = 7250; now < 12000; now += 250)
    assert.equal(measure(governor, 40, now), false);
  assert.equal(measure(governor, 40, 12000), true);
  assert.equal(governor.state().scale, .6);
  for (let now = 13000; now <= 22000; now += 250)
    assert.equal(measure(governor, 100, now), false);
  assert.equal(governor.state().level, "medium", "the resolution floor never lowers a tier");
  assert.equal(governor.state().capture, .5);
});

test("ordinary overload, threshold equality and headroom preserve the locked auto state", () => {
  for (const load of [.1, 1.1, 1.5]) {
    const governor = new QualityGovernor("auto", "max", { level: "medium", scale: .76, capture: .5 });
    for (let now = 1000; now <= 20000; now += 250)
      assert.equal(measure(governor, governor.state().budget * load, now), false);
    assert.equal(governor.state().level, "medium");
    assert.equal(governor.state().scale, .76);
    assert.equal(governor.state().capture, .5);
  }
});

test("ineligible observations cannot accumulate a decision or survive settled entry", () => {
  const governor = new QualityGovernor();
  for (let now = 1000; now <= 10000; now += 250)
    assert.equal(measure(governor, 100, now, false), false);
  assert.equal(governor.update(20000, true), false);
  assert.equal(governor.state().scale, 1, "entering settled does not apply earlier observations");
  measure(governor, 40, 20000);
  assert.equal(measure(governor, 40, 24000), false);
  assert.equal(governor.update(24999, false), false);
  assert.equal(governor.update(25000, true), false);
  measure(governor, 40, 25000);
  for (let now = 25250; now < 30000; now += 250)
    assert.equal(measure(governor, 40, now), false);
  assert.equal(measure(governor, 40, 30000), true);
  assert.equal(governor.state().scale, .92);
});

test("the settled sample window expires by wall time rather than drawn-frame count", () => {
  const governor = new QualityGovernor();
  measure(governor, 40, 1000);
  assert.equal(governor.update(7000, true), false, "stale severe samples cannot complete the interval");
  measure(governor, 40, 7000);
  for (let now = 7250; now < 12000; now += 250)
    assert.equal(measure(governor, 40, now), false);
  assert.equal(measure(governor, 40, 12000), true);
});

test("falling below severe p75 resets the continuous overload interval", () => {
  const governor = new QualityGovernor();
  for (let now = 1000; now <= 2000; now += 250)
    assert.equal(measure(governor, 40, now), false);
  // At 5750 the window has 120 cheap and 40 severe samples: p75 is index
  // floor(159 * .75) = 119, so it falls to 2ms before the original 6000 deadline.
  for (let now = 2250; now <= 6000; now += 250)
    assert.equal(measure(governor, 2, now), false);
  assert.equal(governor.state().scale, 1);
  // The full five-second window first becomes severe again at 7500:
  // six of its 21 eight-sample batches are severe, versus only five at 7250.
  for (let now = 6250; now < 12500; now += 250)
    assert.equal(measure(governor, 40, now), false, "old severe interval was discarded");
  assert.equal(measure(governor, 40, 12499), false, "the fresh severe interval needs five full seconds");
  assert.equal(governor.state().scale, 1);
  assert.equal(measure(governor, 40, 12500), true);
  assert.equal(governor.state().scale, .92);
});

test("locked tiers ignore resolution decisions but retain measured pacing", () => {
  for (const tier of ["low", "medium", "high"]) {
    const governor = new QualityGovernor(tier);
    for (let now = 1000; now < 15000; now += 1000) measure(governor, 100, now);
    assert.equal(governor.state().level, tier);
    assert.equal(governor.state().scale, 1);
    assert.equal(governor.state().auto, false);
    assert.ok(governor.state().k > 1);
  }
});

test("returning from a manual tier to auto retains its state without recalibration", () => {
  const governor = new QualityGovernor("medium");
  governor.setTransmission("half");
  governor.setPreference("auto");
  assert.equal(governor.state().auto, true);
  assert.equal(governor.state().level, "medium");
  assert.equal(governor.state().scale, 1);
  assert.equal(governor.state().capture, .5);
  assert.equal(governor.calibrate(1000, 100, 80), false);
  for (let now = 1000; now <= 10000; now += 250) measure(governor, 2, now);
  assert.equal(governor.state().level, "medium");
  assert.equal(governor.state().capture, .5);
});

test("cap and refresh choose integer divisors with GPU headroom", () => {
  for (const [hz, k] of [[60, 1], [120, 2], [144, 3], [165, 3], [170, 3], [240, 4]]) {
    assert.equal(cadenceDivisor(1000 / hz, "60"), k, `${hz}Hz / 60`);
    assert.equal(cadenceDivisor(1000 / hz, "max"), 1, `${hz}Hz / max`);
    assert.ok(1000 / hz * cadenceDivisor(1000 / hz, "max", 20) * .85 >= 20);
  }
  const governor = new QualityGovernor();
  assert.equal(governor.state().auto, true);
  assert.equal(governor.state().level, "high");
  assert.equal(governor.state().scale, 1);
  governor.setRefresh(1000 / 170);
  assert.equal(governor.state().k, 1);
  assert.ok(Math.abs(governor.state().fps - 170) < .001);
  governor.sample(7, 1000);
  assert.equal(governor.state().k, 2);
  assert.ok(Math.abs(governor.state().fps - 85) < .001);
  governor.setCap("60");
  assert.equal(governor.state().k, 3);
});

test("idle target rounds to an even integer refresh cadence", () => {
  for (const [hz, k] of [[60, 2], [120, 4], [144, 5], [165, 6], [170, 6], [240, 8]]) {
    assert.equal(idleCadenceDivisor(1000 / hz), k, `${hz}Hz idle`);
    const governor = new QualityGovernor("low", "max");
    governor.setRefresh(1000 / hz);
    governor.updateCadence(1000, true, true);
    governor.updateCadence(2999, true, true);
    assert.equal(governor.state().cadence, "active");
    governor.updateCadence(3000, true, true);
    assert.equal(governor.state().cadence, "idle");
    assert.equal(governor.state().k, k);
    assert.ok(Math.abs(governor.state().fps - hz / k) < 1e-9);
  }
});

test("input restores active cadence on the very next phase tick", () => {
  const governor = new QualityGovernor("low", "max");
  const clock = new RefreshClock();
  governor.setRefresh(1000 / 170);
  clock.period = 1000 / 170;
  governor.updateCadence(0, true, true);
  governor.updateCadence(2000, true, true);
  assert.equal(governor.state().k, 6);
  clock.tick(2000, governor.state().k);
  assert.equal(clock.tick(2000 + 1000 / 170, governor.state().k), false);
  governor.input();
  governor.updateCadence(2000 + 2000 / 170, true, true);
  assert.equal(governor.state().cadence, "active");
  assert.equal(governor.state().k, 1);
  assert.equal(clock.tick(2000 + 2000 / 170, governor.state().k), true);
  governor.updateCadence(3999, true, true);
  assert.equal(governor.state().cadence, "active");
});

test("idle requires uninterrupted settlement and an enabled wave without relaxing GPU fit", () => {
  const governor = new QualityGovernor("high", "60");
  governor.setRefresh(1000 / 170);
  governor.updateCadence(0, true, true);
  governor.updateCadence(1999, false, true);
  governor.updateCadence(2000, true, true);
  governor.updateCadence(3999, true, true);
  assert.equal(governor.state().cadence, "active");
  governor.updateCadence(4000, true, true);
  governor.sample(100, 4000);
  assert.equal(governor.state().cadence, "idle");
  assert.equal(governor.state().k, cadenceDivisor(1000 / 170, "60", 100));
  governor.updateCadence(4001, true, false);
  assert.equal(governor.state().cadence, "active");
  governor.updateCadence(10000, true, false);
  assert.equal(governor.state().cadence, "active");
});

test("runtime budget follows target cap and idle cadence without GPU-fit feedback", () => {
  for (const cap of ["60", "max"]) {
    for (const hz of [60, 120, 144, 170, 240]) {
      const governor = new QualityGovernor("auto", cap);
      governor.setRefresh(1000 / hz);
      const targetK = cadenceDivisor(1000 / hz, cap);
      assert.ok(Math.abs(governor.state().budget - targetK * 1000 / hz * .85) < 1e-10);
      governor.sample(100, 1000);
      assert.ok(governor.state().k > targetK);
      assert.ok(Math.abs(governor.state().budget - targetK * 1000 / hz * .85) < 1e-10);
      governor.updateCadence(1000, true, true);
      governor.updateCadence(3000, true, true);
      const idleK = Math.max(targetK, idleCadenceDivisor(1000 / hz));
      assert.ok(Math.abs(governor.state().budget - idleK * 1000 / hz * .85) < 1e-10);
    }
  }
});

test("idle's wider target budget ignores ordinary overload but catches sustained severe load", () => {
  const governor = new QualityGovernor();
  governor.updateCadence(0, true, true);
  governor.updateCadence(2000, true, true);
  assert.equal(governor.state().budget, 1000 / 30 * .85);
  for (let now = 2000; now <= 10000; now += 250)
    assert.equal(measure(governor, 35, now), false, "35ms is not severe at idle cadence");
  const severe = new QualityGovernor();
  severe.updateCadence(0, true, true);
  severe.updateCadence(2000, true, true);
  for (let now = 2000; now < 7000; now += 250)
    assert.equal(measure(severe, 60, now), false);
  assert.equal(measure(severe, 60, 7000), true);
  assert.equal(severe.state().scale, .92);
});

test("calibration always uses the fixed 60fps budget instead of the runtime target budget", () => {
  assert.equal(CALIBRATION_BUDGET, 1000 / 60 * .85);
  for (const idle of [false, true]) {
    const governor = new QualityGovernor();
    governor.setRefresh(1000 / 240);
    if (idle) {
      governor.updateCadence(0, true, true);
      governor.updateCadence(2000, true, true);
    }
    assert.notEqual(governor.state().budget, CALIBRATION_BUDGET);
    assert.equal(governor.calibrate(3000, 15, 13), true);
    assert.equal(governor.state().level, "high");
    assert.equal(governor.state().scale, 1);
    assert.equal(governor.state().capture, .5);
  }
});

test("refresh median ignores isolated long frames and maintains even integer cadence", () => {
  const clock = new RefreshClock();
  const draws = [];
  for (let tick = 1; tick <= 200; tick++) {
    if (clock.tick(tick * 1000 / 170, 3)) draws.push(tick);
  }
  assert.ok(Math.abs(clock.period - 1000 / 170) < .01);
  assert.ok(draws.slice(8).every((tick, index, selected) => index === 0 || tick - selected[index - 1] === 3));
  clock.tick(200 * 1000 / 170 + 90, 3);
  assert.ok(Math.abs(clock.period - 1000 / 170) < .01);
  clock.reset();
  for (let tick = 1; tick <= 100; tick++) clock.tick(3000 + tick * 1000 / 120, 2);
  assert.ok(Math.abs(clock.period - 1000 / 120) < .01);
});

test("resume preserves the last submitted frame deadline instead of forcing a duplicate draw", () => {
  const clock = new RefreshClock();
  clock.reset(1000);
  assert.equal(clock.tick(1100, 60), false);
  assert.equal(clock.tick(1999, 60), false);
  assert.equal(clock.tick(2000, 60), true);
  assert.equal(clock.tick(2016.667, 60), false);
});

test("prepare picks high plus half before reducing resolution", () => {
  const governor = new QualityGovernor();
  assert.equal(governor.calibrate(1000, 15, 13), true);
  assert.equal(governor.state().level, "high");
  assert.equal(governor.state().scale, 1);
  assert.equal(governor.state().capture, .5);
  assert.equal(governor.calibrate(2000, 100, 100), false, "measure only once");
});

test("prepare keeps full when it fits and uses measured half cost for resolution", () => {
  const full = new QualityGovernor();
  assert.equal(full.calibrate(1000, 7, 5), false);
  assert.equal(full.state().capture, 1);
  const half = new QualityGovernor();
  assert.equal(half.calibrate(1000, 30, 20), true);
  assert.equal(half.state().capture, .5);
  assert.equal(half.state().scale, .84);
  const slow = new QualityGovernor();
  slow.calibrate(1000, 100, 80);
  assert.equal(slow.state().level, "medium");
  assert.equal(slow.state().scale, .6);
});

test("prepare respects transmission overrides and an incomplete deadline", () => {
  for (const transmission of ["full", "half"]) {
    const governor = new QualityGovernor("auto", "max", undefined, transmission);
    governor.calibrate(1000, 20, 7);
    assert.equal(governor.state().capture, transmission === "full" ? 1 : .5);
    assert.equal(governor.state().scale, .84);
  }
  const incomplete = new QualityGovernor();
  assert.equal(incomplete.calibrate(1000, 30), false);
  assert.equal(incomplete.state().capture, 1);
  assert.equal(incomplete.state().scale, 1);
  const locked = new QualityGovernor("high");
  assert.equal(locked.calibrate(1000, 30, 7), false);
});

test("remembered quality and deadline rollback are adopted as calibrated locks", () => {
  const baseline = { level: "medium", scale: .84, capture: .5 };
  const remembered = new QualityGovernor("auto", "max", baseline);
  remembered.lockQuality(baseline);
  assert.equal(remembered.calibrate(1000, 100, 80), false);
  assert.equal(remembered.state().level, baseline.level);
  assert.equal(remembered.state().scale, baseline.scale);
  assert.equal(remembered.state().capture, baseline.capture);
  const rollback = new QualityGovernor("auto", "max", baseline);
  assert.equal(rollback.calibrate(1000, 100), true);
  rollback.lockQuality(baseline);
  assert.equal(rollback.state().level, baseline.level);
  assert.equal(rollback.state().scale, baseline.scale);
  assert.equal(rollback.state().capture, baseline.capture);
  assert.equal(rollback.calibrate(2000, 100), false);
});

test("intro samples are discarded entirely rather than feeding a later settled fallback", () => {
  const governor = new QualityGovernor();
  governor.setSamplingEligible(false);
  for (let now = 1000; now <= 7000; now += 250) {
    assert.equal(governor.sample(2000, now, true), false);
    assert.equal(governor.update(now, false), false);
  }
  assert.equal(governor.state().gpuP75, 0);
  assert.equal(governor.state().k, 1);
  assert.equal(governor.update(8000, true), false);
  assert.equal(governor.state().scale, 1);
});

test("explicitly excluded runtime samples never affect pacing or quality", () => {
  const governor = new QualityGovernor();
  for (let i = 0; i < 8; i++) {
    assert.equal(governor.sample(2000, i * 20, true), false);
    assert.equal(governor.sample(7, i * 20 + 10), true);
  }
  assert.equal(governor.state().gpuP75, 7);
  assert.equal(governor.state().k, 1);
  assert.equal(governor.update(1000, true), false);
  assert.equal(governor.state().scale, 1);
});

test("full and half overrides remain fixed during runtime fallback", () => {
  for (const transmission of ["full", "half"]) {
    const governor = new QualityGovernor("auto", "max", undefined, transmission);
    measure(governor, 40, 1000);
    assert.equal(measure(governor, 40, 6000), true);
    assert.equal(governor.state().capture, transmission === "full" ? 1 : .5);
    assert.equal(governor.state().scale, .92);
    governor.setPreference("medium");
    assert.equal(governor.state().scale, 1);
    assert.equal(governor.state().capture, transmission === "full" ? 1 : .5);
    governor.setTransmission("auto");
    assert.equal(governor.state().capture, 1, "explicit tier defaults auto capture to full");
  }
  const governor = new QualityGovernor();
  governor.setTransmission("half");
  governor.setTransmission("auto");
  assert.equal(governor.state().capture, .5, "returning capture to auto retains the current lock");
});

test("remembered quality accepts schema four and rejects schema three and malformed states", () => {
  assert.equal(QUALITY_MEMORY_VERSION, 4, "memory now supplies a locked value without recalibration");
  const quality = { level: "low", scale: .76, capture: .5 };
  assert.deepEqual(parseRememberedQuality(JSON.stringify({ version: QUALITY_MEMORY_VERSION, ...quality })), quality);
  for (const saved of [
    quality,
    { version: 3, ...quality },
    { version: QUALITY_MEMORY_VERSION + 1, ...quality },
    { version: QUALITY_MEMORY_VERSION, level: "ultra", scale: 1 },
    { version: QUALITY_MEMORY_VERSION, level: "high", scale: "1" },
    { version: QUALITY_MEMORY_VERSION, level: "high", scale: .59 },
    { version: QUALITY_MEMORY_VERSION, level: "high", scale: 1.01 },
    { version: QUALITY_MEMORY_VERSION, level: "high", scale: 1 },
    { version: QUALITY_MEMORY_VERSION, level: "high", scale: 1, capture: .75 },
    null, [], 1,
  ]) assert.equal(parseRememberedQuality(JSON.stringify(saved)), null);
  assert.equal(parseRememberedQuality(null), null);
  assert.equal(parseRememberedQuality("{"), null);
  const stale = parseRememberedQuality(JSON.stringify(quality));
  const governor = new QualityGovernor("auto", "max", stale ?? undefined);
  assert.equal(governor.state().level, "high");
  assert.equal(governor.state().scale, 1);
});

test("invalid samples are ignored and explicit tiers disable fallback", () => {
  const governor = new QualityGovernor();
  for (const value of [NaN, Infinity, 0, -1]) governor.sample(value, 1000);
  assert.equal(governor.state().gpuP75, 0);
  measure(governor, 50, 2000);
  governor.setPreference("high");
  for (let now = 3000; now <= 12000; now += 250)
    assert.equal(measure(governor, 50, now), false);
  assert.equal(governor.state().level, "high");
  assert.equal(governor.state().scale, 1);
});

test("initial GPU timing paces immediately without an immediate quality change", () => {
  const governor = new QualityGovernor();
  governor.sample(8000, 1000);
  assert.ok(governor.state().k > 1);
  assert.equal(governor.update(1000, true), false);
  assert.equal(governor.state().scale, 1);
  for (let i = 1; i <= 3; i++) governor.sample(2, 1000 + i * 5000);
  assert.equal(governor.state().gpuP75, 2);
  assert.equal(governor.state().k, 1);
});

test("frame fences bound two submitted frames and sample coarse fallback latency", () => {
  const fences = [];
  const samples = [];
  const gl = {
    TIMEOUT_EXPIRED: 1, CONDITION_SATISFIED: 2, WAIT_FAILED: 3, SYNC_GPU_COMMANDS_COMPLETE: 4,
    getExtension: () => null, isContextLost: () => false,
    fenceSync: () => { const sync = { ready: false }; fences.push(sync); return sync; },
    clientWaitSync: sync => sync.ready ? 2 : 1,
    deleteSync: sync => { sync.deleted = true; }, flush() {},
  };
  const timing = new GPUFrameTiming(gl, ms => samples.push(ms), false);
  assert.equal(timing.poll(), true);
  timing.begin(); timing.end();
  assert.equal(timing.poll(), true);
  timing.begin(); timing.end();
  assert.equal(timing.poll(), false);
  fences[0].ready = true;
  assert.equal(timing.poll(performance.now() + 10), true);
  assert.equal(samples.length, 1);
  assert.ok(samples[0] >= 10);
  timing.dispose();
  assert.ok(fences.every(sync => sync.deleted));
});

test("probe owns timer queries exclusively; standalone disjoint samples are discarded", () => {
  let opened = 0;
  let deleted = 0;
  const samples = [];
  const gl = {
    TIMEOUT_EXPIRED: 1, WAIT_FAILED: 3, SYNC_GPU_COMMANDS_COMPLETE: 4, QUERY_RESULT_AVAILABLE: 5,
    getExtension: () => ({ TIME_ELAPSED_EXT: 6, GPU_DISJOINT_EXT: 7 }), isContextLost: () => false,
    createQuery: () => ({}), beginQuery: () => { opened++; }, endQuery() {},
    fenceSync: () => ({}), clientWaitSync: () => 2, deleteSync() {}, flush() {},
    getParameter: () => true, deleteQuery: () => { deleted++; }, getQueryParameter: () => true,
  };
  const probe = new GPUFrameTiming(gl, ms => samples.push(ms), true);
  probe.begin(); probe.end(); probe.poll(); probe.dispose();
  assert.equal(opened, 0);
  const standalone = new GPUFrameTiming(gl, ms => samples.push(ms), false);
  standalone.begin(); standalone.end(); standalone.poll(); standalone.dispose();
  assert.equal(opened, 1);
  assert.equal(deleted, 1);
  assert.deepEqual(samples, []);
});

test("compile-frame exclusion survives GPU queries and the fence fallback", () => {
  for (const timer of [false, true]) {
    const governor = new QualityGovernor();
    const samples = [];
    const gl = {
      TIMEOUT_EXPIRED: 1, WAIT_FAILED: 3, SYNC_GPU_COMMANDS_COMPLETE: 4, QUERY_RESULT_AVAILABLE: 5, QUERY_RESULT: 6,
      getExtension: () => timer ? { TIME_ELAPSED_EXT: 7, GPU_DISJOINT_EXT: 8 } : null,
      isContextLost: () => false, createQuery: () => ({}), beginQuery() {}, endQuery() {},
      fenceSync: () => ({}), clientWaitSync: () => 2, deleteSync() {}, flush() {}, deleteQuery() {},
      getParameter: () => false,
      getQueryParameter: (_query, parameter) => parameter === 5 ? true : 2e9,
    };
    const timing = new GPUFrameTiming(gl, (ms, now, excluded) => {
      samples.push({ ms, excluded });
      governor.sample(ms, now, excluded);
    }, false);
    timing.begin(); timing.end(true);
    timing.poll(performance.now() + 2000);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].excluded, true);
    assert.ok(samples[0].ms >= 2000);
    assert.equal(governor.state().gpuP75, 0);
    assert.equal(governor.state().level, "high");
    timing.dispose();
  }
});
