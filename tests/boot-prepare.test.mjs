import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.mjs";
import { pauseBootClock, bootFixture, sceneBootFixture, BOOT_TIMING, BOOT_FRAMES, BOOT_PREPARE_FRAMES } from "./boot-harness.mjs";

const milliseconds = frame => frame * 1000 / BOOT_TIMING.fps;
const prepareMilliseconds = Object.fromEntries(Object.entries(BOOT_PREPARE_FRAMES)
  .map(([phase, frame]) => [phase, milliseconds(frame)]));
const pastBootMilliseconds = milliseconds(BOOT_FRAMES.welcomeEnd) + 1000;
const fadeMilliseconds = BOOT_TIMING.fadeSeconds * 1000 + 50;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function clockPage() {
  const page = await browser.newPage();
  await pauseBootClock(page);
  return page;
}

test("preparation nodes retain the name hold and completed processing hold, once each", async () => {
  const page = await clockPage();
  try {
    await bootFixture(page, { manual: false });
    await page.clock.runFor(prepareMilliseconds.context - 10);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 0);
    await page.clock.runFor(50);
    assert.deepEqual(await page.evaluate(() => window.bootState.phases.map(({ phase }) => phase)), ["context"]);
    assert.equal(await page.evaluate(() => window.bootState.entries), 0);
    await page.clock.runFor(prepareMilliseconds.warm - prepareMilliseconds.context - 50);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 1);
    await page.clock.runFor(50);
    assert.deepEqual(await page.evaluate(() => window.bootState.phases.map(({ phase }) => phase)), ["context", "warm"]);
    await page.clock.runFor(prepareMilliseconds.settle - prepareMilliseconds.warm - 50);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 2);
    await page.clock.runFor(50);
    assert.deepEqual(await page.evaluate(() => window.bootState.phases.map(({ phase }) => phase)), ["context", "warm", "settle"]);
    await page.evaluate(() => { window.bootState.handle.skip(); window.bootState.handle.skip(); });
    assert.equal(await page.evaluate(() => window.bootState.prepares), 3);
    assert.equal(await page.evaluate(() => window.bootState.entries), 1);
    await page.evaluate(() => window.bootState.handle.cancel());
    await page.clock.runFor(pastBootMilliseconds);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 3);
  } finally { await page.close(); }
});

test("context and warm keep text and placement static while the warm contour advances", async () => {
  const page = await browser.newPage();
  try {
    await bootFixture(page);
    assert.deepEqual(BOOT_PREPARE_FRAMES, { context: 100, warm: 206, settle: 298 });
    const windows = await page.evaluate(() => {
      const { bootMotion, BOOT_FRAMES: f, BOOT_PREPARE_FRAMES: prepare, BOOT_TIMING: timing } = window.bootTest;
      return [[f.nameEnd, f.requestStart], [prepare.warm, f.glitchStart]].map(([start, end]) => {
        const samples = [];
        for (let frame = start; frame < end; frame += .25) {
          const state = bootMotion(frame / timing.fps, "JOYCE MOORE", "RHINE·LAB");
          const { start: contour, length, ...placement } = state.logo;
          samples.push({ contour, length, placement, auth: state.auth, visible: state.authVisible, brand: state.brand });
        }
        return samples;
      });
    });
    assert.deepEqual(windows.map(samples => samples.length), [20 * 4, 16 * 4]);
    assert.deepEqual(windows.map(samples => samples[0].auth), ["ID CONFIRMED : JOYCE MOORE", "START PROCESSING..."]);
    for (const [index, samples] of windows.entries()) {
      const { contour, length, ...initial } = samples[0];
      assert.ok(initial.visible);
      for (const [i, sample] of samples.entries()) {
        const { contour: current, length: span, ...fixed } = sample;
        assert.deepEqual(fixed, initial);
        assert.ok(Math.abs(span - length) < 1e-9);
        if (!index) assert.equal(current, contour);
        else if (i) assert.ok(current > samples[i - 1].contour);
      }
    }
  } finally { await page.close(); }
});

test("skip releases immediately and reduced motion releases synchronously before returning its handle", async () => {
  for (const reducedMotion of [false, true]) {
    const page = await clockPage();
    try {
      await bootFixture(page, { manual: false, reducedMotion });
      if (!reducedMotion) await page.evaluate(() => window.bootState.handle.skip());
      assert.equal(await page.evaluate(() => window.bootState.prepares), 3);
      assert.deepEqual(await page.evaluate(() => window.bootState.events), reducedMotion ? ["context", "warm", "settle", "returned"] : ["returned", "context", "warm", "settle"]);
      const phases = await page.evaluate(() => window.bootState.phases);
      assert.equal(phases[0].time, phases[1].time, "skip releases both in the same synchronous turn");
      assert.equal(phases[1].time, phases[2].time);
      await page.evaluate(() => { window.bootState.handle.skip(); window.bootState.handle.cancel(); });
      assert.equal(await page.evaluate(() => window.bootState.prepares), 3);
    } finally { await page.close(); }
  }
});

test("shell keeps split and name input network-only, then mounts in the static name hold and warms at START completion", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page);
    await page.clock.runFor(prepareMilliseconds.context - 10);
    const logoEvents = await page.evaluate(() => window.sceneState.events.map(([name]) => name));
    assert.deepEqual(logoEvents, ["boot-dom", "fetch:/scene.js", "fetch:/visit-lighting.bin", "fetch:/visit-stock.json", "fetch:/visit-hero.json", "fetch:/model.glb", "fetch:/archive.json"]);
    assert.equal(await page.evaluate(() => window.sceneState.marks.filter(({ name }) => name === "rl:boot prepare").length), 0);
    assert.equal(await page.evaluate(() => window.sceneState.marks.filter(({ name }) => name === "rl:scene mount").length), 0);
    await page.clock.runFor(50);
    await page.evaluate(() => window.sceneState.mounted);
    const prepared = await page.evaluate(() => ({
      events: window.sceneState.events,
      bytes: window.sceneState.modelData,
      release: window.sceneState.marks.find(({ name }) => name === "rl:boot prepare").startTime,
      mount: window.sceneState.marks.find(({ name }) => name === "rl:scene mount").startTime,
      moduleReady: window.sceneState.marks.find(({ name }) => name === "rl:scene module + archive ready").startTime,
      releases: window.sceneState.marks.filter(({ name }) => name === "rl:boot prepare").length,
    }));
    const logoStart = prepared.events.find(([name]) => name === "boot-dom")[1];
    assert.ok(prepared.release - logoStart >= prepareMilliseconds.context);
    assert.equal(prepared.releases, 1);
    assert.ok(prepared.mount >= prepared.release);
    assert.ok(prepared.moduleReady >= prepared.release);
    for (const [name, time] of prepared.events) {
      if (["module", "context:webgl2", "mount"].includes(name)) assert.ok(time >= prepared.release, `${name} runs only after logo release`);
    }
    assert.deepEqual(prepared.bytes, [1, 2, 3, 4]);
    assert.equal(prepared.events.filter(([name]) => name === "fetch:/model.glb").length, 1);
    assert.equal(prepared.events.some(([name]) => name === "context:webgl2"), false, "no redundant probe context");
    assert.equal(prepared.events.some(([name]) => name === "warm"), false);
    await page.clock.runFor(prepareMilliseconds.warm - prepareMilliseconds.context - 50);
    assert.equal(await page.evaluate(() => window.sceneState.events.some(([name]) => name === "warm")), false);
    await page.clock.runFor(50);
    const warm = await page.evaluate(() => ({
      release: window.sceneState.marks.find(({ name, detail }) => name === "rl:boot prepare" && detail.phase === "warm").startTime,
      time: window.sceneState.events.find(([name]) => name === "warm")[1],
    }));
    assert.ok(warm.release - logoStart >= prepareMilliseconds.warm);
    assert.ok(warm.time >= warm.release);
    assert.equal(await page.evaluate(() => window.sceneState.events.some(([name]) => name === "target-warm")), false);
    await page.clock.runFor(prepareMilliseconds.settle - prepareMilliseconds.warm - 50);
    assert.equal(await page.evaluate(() => window.sceneState.events.some(([name]) => name === "target-warm")), false);
    await page.clock.runFor(50);
    const settled = await page.evaluate(() => ({
      release: window.sceneState.marks.find(({ name, detail }) => name === "rl:boot prepare" && detail.phase === "settle").startTime,
      time: window.sceneState.events.find(([name]) => name === "target-warm")[1],
    }));
    assert.ok(settled.release - logoStart >= prepareMilliseconds.settle);
    assert.ok(settled.time >= settled.release);
    await page.evaluate(() => document.querySelector(".rl-boot-skip").click());
    await page.evaluate(() => window.sceneState.intro);
    await page.clock.runFor(fadeMilliseconds);
    await page.evaluate(() => window.sceneState.started);
  } finally { await page.close(); }
});

test("skip during the static name hold releases pending warm and settle immediately", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page);
    await page.clock.runFor(prepareMilliseconds.context + 60);
    await page.evaluate(() => window.sceneState.mounted);
    assert.equal(await page.evaluate(() => window.sceneState.events.some(([name]) => name === "warm")), false);
    await page.evaluate(() => document.querySelector(".rl-boot-skip").click());
    await page.evaluate(() => window.sceneState.intro);
    const state = await page.evaluate(() => ({
      boot: window.sceneState.events.find(([name]) => name === "boot-dom")[1],
      warm: window.sceneState.events.find(([name]) => name === "warm")[1],
      releases: window.sceneState.marks.filter(({ name }) => name === "rl:boot prepare").map(({ detail }) => detail.phase),
    }));
    assert.deepEqual(state.releases, ["context", "warm", "settle"]);
    assert.ok(state.warm - state.boot < prepareMilliseconds.warm);
    await page.clock.runFor(fadeMilliseconds);
    await page.evaluate(() => window.sceneState.started);
  } finally { await page.close(); }
});

test("cancel after context release unblocks pending preparation without revealing the old boot", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page);
    await page.clock.runFor(prepareMilliseconds.context + 60);
    await page.evaluate(() => window.sceneState.mounted);
    await page.evaluate(async () => {
      window.sceneState.manager.cancelBoot();
      await window.sceneState.started;
    });
    await page.clock.runFor(pastBootMilliseconds);
    const state = await page.evaluate(() => ({
      names: window.sceneState.events.map(([name]) => name),
      releases: window.sceneState.marks.filter(({ name }) => name === "rl:boot prepare").map(({ detail }) => detail.phase),
      live: document.documentElement.classList.contains("rl-live"),
    }));
    assert.deepEqual(state.releases, ["context"], "cancel does not dispatch future visual nodes");
    assert.ok(state.names.includes("target-warm"), "pending waits are released for cleanup");
    assert.ok(!state.names.includes("intro"));
    assert.ok(!state.names.includes("resume"));
    assert.equal(state.live, false);
  } finally { await page.close(); }
});

test("synchronous reduced-motion release cannot deadlock the shell's mounting or entry promises", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page, { reducedMotion: true, replay: true });
    await page.evaluate(() => window.sceneState.mounted);
    assert.deepEqual(await page.evaluate(() => window.sceneState.modelData), [1, 2, 3, 4]);
    assert.equal(await page.evaluate(() => window.sceneState.marks.filter(({ name }) => name === "rl:boot prepare").length), 3);
    await page.clock.runFor(BOOT_TIMING.reducedHoldSeconds * 1000 + 100);
    await page.evaluate(() => window.sceneState.intro);
    await page.clock.runFor(50);
    await page.evaluate(() => window.sceneState.started);
    assert.equal(await page.locator("#rl-boot > *").count(), 0);
  } finally { await page.close(); }
});

test("skipping the logo releases shell preparation immediately without waiting for the authored boundary", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page);
    await page.evaluate(() => document.querySelector(".rl-boot-skip").click());
    await page.evaluate(() => window.sceneState.intro);
    const state = await page.evaluate(() => ({
      release: window.sceneState.marks.find(({ name }) => name === "rl:boot prepare").startTime,
      logoStart: window.sceneState.events.find(([name]) => name === "boot-dom")[1],
      bytes: window.sceneState.modelData,
    }));
    assert.ok(state.release - state.logoStart < prepareMilliseconds.context);
    assert.deepEqual(state.bytes, [1, 2, 3, 4]);
    await page.clock.runFor(fadeMilliseconds);
    await page.evaluate(() => window.sceneState.started);
  } finally { await page.close(); }
});

test("cancelling after release but before model download finishes never mounts the abandoned page", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page, { holdModel: true });
    await page.clock.runFor(prepareMilliseconds.context + 60);
    assert.equal(await page.evaluate(() => window.sceneState.marks.filter(({ name }) => name === "rl:boot prepare").length), 1);
    await page.evaluate(async () => {
      window.sceneState.manager.cancelBoot();
      await window.sceneState.started;
      window.sceneState.releaseModel();
    });
    await page.clock.runFor(pastBootMilliseconds);
    assert.deepEqual(await page.evaluate(() => window.sceneState.events.filter(([name]) => ["module", "context:webgl2", "mount", "intro"].includes(name))), []);
    assert.equal(await page.evaluate(() => !!window.sceneState.manager.controller), false);
  } finally { await page.close(); }
});

test("cancelling during the logo resolves shell startup without releasing abandoned scene work", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page, { holdModel: true });
    await page.evaluate(async () => {
      window.sceneState.manager.cancelBoot();
      await window.sceneState.started;
      window.sceneState.releaseModel();
    });
    await page.clock.runFor(pastBootMilliseconds);
    const state = await page.evaluate(() => ({
      names: window.sceneState.events.map(([name]) => name),
      mounted: !!window.sceneState.manager.controller,
      booting: document.documentElement.classList.contains("rl-booting"),
    }));
    assert.ok(!state.names.some(name => ["module", "context:webgl2", "mount", "resume", "intro"].includes(name)));
    assert.equal(state.mounted, false);
    assert.equal(state.booting, false);
    assert.equal(await page.locator("#rl-boot > *").count(), 0);
  } finally { await page.close(); }
});

test("cancelling an in-flight mount disposes its late controller instead of installing or revealing it", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page, { holdMount: true });
    await page.clock.runFor(prepareMilliseconds.context + 60);
    await page.evaluate(() => window.sceneState.mounted);
    await page.evaluate(async () => {
      window.sceneState.manager.cancelBoot();
      await window.sceneState.started;
      window.sceneState.releaseMount();
      await window.sceneState.disposed;
    });
    const state = await page.evaluate(() => ({
      names: window.sceneState.events.map(([name]) => name),
      mounted: !!window.sceneState.manager.controller,
      live: document.documentElement.classList.contains("rl-live"),
    }));
    assert.ok(state.names.includes("dispose"));
    assert.ok(!state.names.includes("intro"));
    assert.ok(!state.names.includes("resume"));
    assert.equal(state.mounted, false);
    assert.equal(state.live, false);
  } finally { await page.close(); }
});

test("no boot, reduced-motion entry, and direct nonhome navigation mount without waiting for animation frames", async () => {
  for (const options of [{ boot: "off" }, { reducedMotion: true }, { kind: "post" }]) {
    const page = await clockPage();
    try {
      await sceneBootFixture(page, options);
      const state = await page.evaluate(() => ({
        names: window.sceneState.events.map(([name]) => name),
        mounted: !!window.sceneState.manager.controller,
        live: document.documentElement.classList.contains("rl-live"),
        finished: window.sceneState.finished,
      }));
      assert.ok(state.names.includes("module"));
      assert.ok(!state.names.includes("context:webgl2"));
      assert.ok(state.names.includes("mount"));
      assert.ok(!state.names.includes("boot-dom"));
      assert.ok(!state.names.some(name => name === "fetch:/model.glb" || name === "fetch:/scene.js"));
      assert.equal(state.mounted, true);
      assert.equal(state.live, true);
      assert.equal(state.finished, true);
    } finally { await page.close(); }
  }
});

test("leaving boot after mount releases the intro hold before ambient navigation", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page);
    await page.clock.runFor(prepareMilliseconds.context + 60);
    await page.evaluate(() => window.sceneState.mounted);
    const names = await page.evaluate(async () => {
      const { manager, started, events } = window.sceneState;
      if (!manager.controller) throw new Error("scene not yet mounted");
      manager.cancelBoot();
      document.querySelector("#rl-swap").dataset.rlKind = "page";
      await Promise.all([started, manager.navigate()]);
      return events.map(([name]) => name);
    });
    assert.ok(names.includes("cancel-intro"));
    assert.ok(names.indexOf("resume") > names.indexOf("cancel-intro"));
    assert.ok(!names.includes("intro"));
  } finally { await page.close(); }
});

test("skipping boot keeps the canvas hidden until the scene finishes verification or rollback", async () => {
  const page = await clockPage();
  try {
    await sceneBootFixture(page);
    await page.clock.runFor(prepareMilliseconds.context + 60);
    await page.evaluate(() => window.sceneState.mounted);
    await page.evaluate(() => {
      const state = window.sceneState;
      const controller = state.manager.controller;
      const gate = new Promise(resolve => { state.finishVerification = resolve; });
      controller.waitUntilReady = async () => { await controller.ready; await gate; };
      document.querySelector(".rl-boot-skip").click();
    });
    await page.clock.runFor(2050);
    const before = await page.evaluate(() => ({
      events: window.sceneState.events.map(([name]) => name),
      live: document.documentElement.classList.contains("rl-live"),
    }));
    assert.ok(before.events.includes("target-warm"));
    assert.equal(before.live, false);
    assert.ok(!before.events.includes("intro"));
    await page.evaluate(() => window.sceneState.finishVerification());
    await page.evaluate(() => window.sceneState.intro);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("rl-live")), true);
  } finally { await page.close(); }
});
