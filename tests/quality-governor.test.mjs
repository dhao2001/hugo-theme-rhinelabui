import test from "node:test";
import assert from "node:assert/strict";
import { QualityGovernor, RefreshClock, cadenceDivisor, idleCadenceDivisor, parseRememberedQuality, qualityMemoryKey, QUALITY_MEMORY_VERSION, CALIBRATION_BUDGET } from "../src/scene/quality-governor.ts";
import { GPUFrameTiming } from "../src/scene/gpu-frame-timing.ts";

function measure(governor, ms, now, settled = true) {
  governor.setSamplingEligible(settled);
  for (let i = 0; i < 8; i++) governor.sample(ms, now);
  return governor.update(now, settled);
}

function windowLoad(governor, start, load, { active = true, waits = 0, frames = 40 } = {}) {
  assert.equal(governor.update(start, active), false);
  for (let i = 0; i < waits; i++) governor.gpuWait();
  for (let i = 0; i < frames; i++)
    governor.sample(typeof load === "function" ? load(i) : load, start + i * 1000 / frames);
  return governor.update(start + 1000, active);
}

test("auto starts at medium and measures once against a fixed 60fps budget", () => {
  assert.equal(CALIBRATION_BUDGET, 1000 / 60 * .85);
  for (const [ms, level, capture] of [[0, "medium", .75], [7, "medium", .75], [12, "medium", .75], [15, "medium", .75]]) {
    const governor = new QualityGovernor();
    assert.equal(governor.state().level, "medium");
    assert.equal(governor.state().capture, .75);
    governor.setRefresh(1000 / 240);
    assert.notEqual(governor.state().budget, CALIBRATION_BUDGET);
    assert.equal(governor.calibrate(1000, ms), ms === 15);
    assert.equal(governor.state().level, level);
    assert.equal(governor.state().quality.aoSamples, ms === 15 ? 0 : 16);
    assert.equal(governor.state().capture, capture);
    assert.equal(governor.state().scale, 1);
    assert.equal(governor.calibrate(2000, 100), false);
  }
});

test("only a clean high verification can commit a promotion", () => {
  const threshold = .55 * CALIBRATION_BUDGET, limit = .85 * CALIBRATION_BUDGET;
  for (const [medium, high, coarse, candidate, promoted] of [
    [threshold - .01, limit, false, true, true],
    [threshold, 5, false, false, false],
    [9, 5, false, false, false],
    [5, limit + .01, false, true, false],
    [5, 5, true, false, false],
    ...[undefined, 0, -1, NaN, Infinity].map(ms => [5, ms, false, true, false]),
  ]) {
    const governor = new QualityGovernor("auto", "max", undefined, "auto", "auto", coarse);
    const baseline = governor.memory();
    const preview = governor.upgradeCandidate(medium);
    assert.equal(preview?.level ?? null, candidate ? "high" : null);
    assert.deepEqual(governor.memory(), baseline);
    assert.equal(governor.state().level, "medium");
    assert.equal(governor.calibrate(0, medium, high), promoted);
    assert.equal(governor.upgradeCandidate(5), null);
    if (promoted) {
      assert.equal(governor.memory().level, "high");
      assert.deepEqual(governor.state().quality, preview.quality);
    } else assert.deepEqual(governor.memory(), baseline);
  }
});

test("consecutive overload via p75 or p95 lowers one control, followed by cooldown", () => {
  for (const load of [15, i => i < 4 ? 20 : 5]) {
    const governor = new QualityGovernor();
    assert.equal(windowLoad(governor, 0, load), false);
    assert.equal(governor.state().overloadWindows, 1);
    assert.equal(windowLoad(governor, 1000, load), true);
    assert.equal(governor.state().capture, .75);
    assert.equal(governor.state().quality.aoSamples, 0);
    assert.equal(governor.state().decision, "down");
    assert.equal(governor.state().cooldownUntil, 4000);
    assert.equal(windowLoad(governor, 2000, load), false);
    assert.equal(windowLoad(governor, 3000, load), false);
    assert.equal(governor.state().overloadWindows, 0);
    assert.equal(windowLoad(governor, 4000, load), false);
    assert.equal(windowLoad(governor, 5000, load), true);
    assert.equal(governor.state().capture, .5);
    assert.equal(governor.state().scale, 1);
  }
});

test("coarse fences need missed refreshes or corroborating GPU waits to indicate pressure", () => {
  for (const [ms, waits] of [[1000 / 60, 4], [1000 / 30, 0]]) {
    const governor = new QualityGovernor("auto", "max", undefined, "auto", "auto", true);
    assert.equal(governor.state().timing, "fence");
    assert.equal(governor.calibrate(0, 8), false);
    for (let t = 0; t < 4000; t += 1000)
      assert.equal(windowLoad(governor, t, 1000 / 60), false);
    assert.equal(windowLoad(governor, 4000, ms, { waits }), false);
    assert.equal(windowLoad(governor, 5000, ms, { waits }), true);
    for (let t = 6000; t < 8000; t += 1000)
      assert.equal(windowLoad(governor, t, ms, { waits: 10 }), false);
    assert.equal(windowLoad(governor, 8000, 1000 / 60), false);
    assert.equal(governor.state().gpuWaitRatio, 0);
  }
});

test("quality falls in single steps, with no half-size AO while bokeh is active", () => {
  const governor = new QualityGovernor();
  governor.calibrate(0, 6, 10);
  const ladder = [governor.memory()];
  const changes = [
    ["depthOfField", 0], ["aoSamples", 16], ["capture", .75], ["shadows", 1024],
    ["aoSamples", 0], ["capture", .5], ["shadows", 0], ["msaa", 2], ["msaa", 0],
    ...[.92, .84, .76, .68, .60].map(scale => ["scale", scale]), ["low", true],
  ];
  const read = ({ level, capture, scale, quality: { depthOfField, aoSamples, shadows, msaa } }) =>
    ({ low: level === "low", capture, scale, depthOfField, aoSamples, shadows, msaa });
  let time = 0;
  for (const [key, value] of changes) {
    const previous = read(governor.state());
    assert.equal(windowLoad(governor, time, 40), false);
    assert.equal(windowLoad(governor, time + 1000, 40), true);
    const state = governor.state();
    assert.deepEqual(read(state), { ...previous, [key]: value });
    assert.ok(state.k > 1, "GPU fit stays independent of quality");
    assert.ok(!state.quality.depthOfField || state.quality.aoResolution === 1);
    assert.equal(state.quality.transmission, state.capture);
    const parsed = parseRememberedQuality(JSON.stringify(governor.memory()));
    assert.ok(parsed);
    assert.deepEqual(new QualityGovernor("auto", "max", parsed).state().quality, state.quality);
    ladder.push(governor.memory());
    time += 4000;
  }
  for (let i = 0; i < 5; i++) assert.equal(windowLoad(governor, time + 1000 * i, 100), false);
  assert.equal(governor.state().scale, .6);
  time += 5000;
  for (const expected of ladder.reverse().slice(1)) {
    for (let i = 0; i < 13; i++, time += 1000)
      assert.equal(windowLoad(governor, time, 5), i === 9);
    assert.deepEqual(governor.memory(), expected);
    const { version, ...profile } = expected;
    assert.deepEqual(parseRememberedQuality(JSON.stringify(governor.memory())), profile);
  }
});

test("stale, interrupted, sparse and neutral windows break overload streaks", () => {
  for (const interrupt of [
    g => windowLoad(g, 1000, 60, { frames: 7 }),
    g => windowLoad(g, 1000, 60, { active: false }),
    g => windowLoad(g, 1000, g.state().budget),
    g => g.update(5000, true),
  ]) {
    const governor = new QualityGovernor();
    assert.equal(windowLoad(governor, 0, 60), false);
    assert.equal(interrupt(governor), false);
    assert.equal(governor.state().overloadWindows, 0);
    governor.setSamplingEligible(false);
    assert.equal(windowLoad(governor, 6000, 60), false);
    assert.equal(windowLoad(governor, 7000, 60), true);
  }
});

test("ten spare active windows start a trial, persisted after three observed windows", () => {
  const governor = new QualityGovernor();
  const saved = governor.memory();
  for (let i = 0; i < 9; i++) assert.equal(windowLoad(governor, 1000 * i, 5), false);
  assert.equal(windowLoad(governor, 9000, 5), true);
  assert.equal(governor.state().decision, "trial");
  assert.equal(governor.state().quality.shadows, 2048);
  assert.deepEqual(governor.memory(), saved);
  assert.equal(windowLoad(governor, 10000, 10), false);
  assert.equal(windowLoad(governor, 11000, 10, { active: false }), false);
  assert.equal(governor.state().observationRemaining, 2);
  assert.equal(windowLoad(governor, 12000, 10), false);
  assert.deepEqual(governor.memory(), saved);
  assert.equal(windowLoad(governor, 13000, 10), false);
  assert.equal(governor.state().decision, "stable");
  assert.equal(governor.consumeMemoryChange(), true);
  assert.equal(governor.consumeMemoryChange(), false);
  assert.equal(governor.memory().effects.shadows, 2048);
});

test("one overloaded observation rolls back exactly and freezes upgrades for 30s", () => {
  const governor = new QualityGovernor();
  const before = governor.memory();
  for (let i = 0; i < 10; i++) windowLoad(governor, i * 1000, 5);
  assert.equal(windowLoad(governor, 10000, 10), false);
  assert.equal(windowLoad(governor, 11000, 10), false);
  assert.equal(windowLoad(governor, 12000, 30), true);
  assert.equal(governor.state().decision, "rollback");
  assert.equal(governor.state().freezeUntil, 43000);
  assert.deepEqual(governor.memory(), before);
  for (let t = 13000; t < 43000; t += 1000) assert.equal(windowLoad(governor, t, 5), false);
  assert.equal(governor.state().headroomWindows, 0);
  for (let t = 43000; t < 52000; t += 1000) assert.equal(windowLoad(governor, t, 5), false);
  assert.equal(windowLoad(governor, 52000, 5), true);
});

test("GPU waits, marginal headroom and idle never trigger promotion", () => {
  for (const [load, waits] of [[5, 3], [10, 0], [i => i < 4 ? 13 : 5, 0]]) {
    const governor = new QualityGovernor();
    for (let i = 0; i < 12; i++) assert.equal(windowLoad(governor, 1000 * i, load, { waits }), false);
    assert.equal(governor.state().headroomWindows, 0);
  }
  const governor = new QualityGovernor();
  governor.updateCadence(0, true, true);
  governor.updateCadence(2000, true, true);
  for (let t = 2000; t < 24000; t += 1000) assert.equal(windowLoad(governor, t, t < 15000 ? 5 : 100), false);
  assert.equal(governor.state().cadence, "idle");
  assert.equal(governor.state().eligible, false);
  governor.input();
  assert.equal(windowLoad(governor, 24000, 100), false);
  assert.equal(windowLoad(governor, 25000, 100), true);
});

test("manual overrides stay isolated, and returning to auto starts a fresh load assessment", () => {
  for (const transmission of ["full", "half"]) {
    for (const aa of ["off", "smaa", "4x", "2x"]) {
      const governor = new QualityGovernor("auto", "max", undefined, transmission, aa);
      governor.calibrate(0, 40);
      assert.equal(governor.state().quality.aoSamples, 0);
      for (let t = 2000; t < 14000; t += 4000) {
        windowLoad(governor, t, 40);
        assert.equal(windowLoad(governor, t + 1000, 40), true);
        assert.equal(governor.state().capture, transmission === "full" ? 1 : .5);
        assert.equal(governor.state().quality.msaa, 4, "the automatic AA control is untouched");
      }
      assert.equal(governor.state().scale, .84);
      assert.equal(governor.memory().capture, .75, "automatic memory excludes forced capture");
      governor.setPreference("medium");
      assert.equal(governor.state().scale, 1);
      assert.equal(governor.state().capture, transmission === "full" ? 1 : .5);
      governor.setPreference("auto");
      governor.setAntialias("auto");
      governor.setTransmission("auto");
      assert.equal(governor.state().capture, .75);
      assert.equal(windowLoad(governor, 15000, 40), false);
      assert.equal(windowLoad(governor, 16000, 40), true);
      assert.equal(governor.state().capture, .5);
    }
  }
});

test("memory schema v6 separates renderer, pixel bucket and DPR, rejecting invalid controls", () => {
  assert.equal(QUALITY_MEMORY_VERSION, 6);
  const key = qualityMemoryKey("GPU", 1920 * 1080, 1);
  assert.equal(key, qualityMemoryKey("GPU", 1920 * 1079, 1));
  assert.notEqual(key, qualityMemoryKey("GPU", 3840 * 2160, 1));
  assert.notEqual(key, qualityMemoryKey("GPU", 1920 * 1080, 2));
  assert.notEqual(key, qualityMemoryKey("other", 1920 * 1080, 1));
  const saved = new QualityGovernor().memory();
  for (const patch of [{ version: 5 }, { version: 7 }, { level: "ultra" }, { scale: "1" }, { scale: .59 },
    { scale: 1.01 }, { capture: .375 }, { effects: null }, { effects: { ...saved.effects, msaa: 8 } },
    { effects: { ...saved.effects, depthOfField: 100 } }])
    assert.equal(parseRememberedQuality(JSON.stringify({ ...saved, ...patch })), null);
  for (const raw of [null, "{", "null", "[]", "1", "{}"]) assert.equal(parseRememberedQuality(raw), null);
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
  assert.equal(governor.calibrate(1000, 100), false);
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
  assert.equal(governor.state().level, "medium");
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

test("remembered quality and deadline rollback are adopted as calibrated locks", () => {
  const baseline = { level: "medium", scale: .84, capture: .5 };
  const remembered = new QualityGovernor("auto", "max", baseline);
  remembered.lockQuality(baseline);
  assert.equal(remembered.calibrate(1000, 100), false);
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
    assert.equal(governor.state().level, "medium");
    timing.dispose();
  }
});
