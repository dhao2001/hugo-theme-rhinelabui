import { THEME_MS, CARD_MS, MAX_DELAY_MS, WAVE_MS, smoothstep, interpolateTheme } from "../src/shared/theme-motion.ts";
import { ThemeWave } from "../src/scene/theme-motion.ts";
import { ThemeTween } from "../src/shell/theme-tween.ts";

import { Group, Mesh, MeshPhysicalMaterial } from "three";
import { CardAppearance } from "../src/scene/appearance.ts";

import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import test from "node:test";
import assert from "node:assert/strict";
import { BOOT_SESSION_KEY, reducedMotion, shouldPlayBoot } from "../src/shared/boot-policy.ts";
import { decryptionFrame, DecryptionController, DECRYPTION_START, DECRYPTION_END, SCAN_FROM, SCAN_TO, SCAN_CORNERS } from "../src/scene/decryption.ts";

test("head and shell share boot eligibility, motion overrides and optional storage", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  let played = false;
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem(key) { assert.equal(key, BOOT_SESSION_KEY); return played ? "1" : null; },
  } });
  try {
    assert.equal(shouldPlayBoot(true, "session", false), true);
    assert.equal(shouldPlayBoot(false, "session", false), false);
    assert.equal(shouldPlayBoot(true, "off", false), false);
    assert.equal(shouldPlayBoot(true, "always", true), false);
    played = true;
    assert.equal(shouldPlayBoot(true, "session", false), false);
    assert.equal(shouldPlayBoot(true, "always", false), true);
    for (const [preference, system, expected] of [
      [undefined, false, false], [undefined, true, true], ["auto", true, true],
      ["full", true, false], ["reduced", false, true],
    ]) assert.equal(reducedMotion(preference, system), expected);
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get() { throw new Error("disabled"); } });
    assert.equal(shouldPlayBoot(true, "session", false), true);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else delete globalThis.sessionStorage;
  }
});

test("inspection marks use the film cover coordinates", () => {
  assert.deepEqual(SCAN_FROM, [-1.775, .54]);
  assert.deepEqual(SCAN_TO, [1.90, 3.158]);
  assert.deepEqual(SCAN_CORNERS, [[-2.19, 3.27], [2.02, 3.31], [-2.17, .42], [2.05, .40]]);
});

test("post switches trim only the motionless middle of the connected scan", () => {
  for (const t of [36.04, 36.2, 36.25, 37, 37.51, 37.72]) {
    const { intervals, markers, point, clarity } = decryptionFrame(t);
    assert.deepEqual(intervals, [[0, 1]]);
    assert.deepEqual([markers, point, clarity], [1, 0, 0]);
  }
  const scan = new DecryptionController();
  scan.enter(false, 2.5, true);
  scan.update(0, true, false);
  let elapsed = 0;
  const at = seconds => {
    scan.update(seconds - elapsed, true, false);
    elapsed = seconds;
    const { time, ...visual } = scan.frame;
    return visual;
  };
  assert.equal(at(.767).phase, "joining");
  assert.equal(at(.769).phase, "connected");
  const before = at(.851);
  assert.deepEqual(at(.853), before);
  assert.equal(at(.935).phase, "connected");
  assert.equal(at(.937).phase, "retracting");
  assert.equal(at(1.385).phase, "revealing");
  assert.equal(at(1.671).phase, "revealing");
  assert.equal(at(1.673).phase, "clear");
  scan.select();
  scan.enter();
  scan.update(0, true, false);
  assert.equal(at(1.673 + 2).phase, "connected");
  assert.equal(at(1.673 + 3.625).phase, "revealing");
  assert.equal(at(1.673 + 3.63).phase, "clear");
});

test("inspection waits for clearance and completes at the active rate on each entry", () => {
  const scan = new DecryptionController();
  for (const rate of [2, 1.5]) {
    scan.select();
    if (rate === 2) scan.enter(false, rate);
    else scan.enter();
    scan.update(10, false, false);
    assert.equal(scan.clarity, 0);
    scan.update(0, true, false);
    assert.equal(scan.frame.time, DECRYPTION_START);
    scan.update((38.84 - DECRYPTION_START) / rate, true, false);
    assert.ok(scan.clarity < 1e-12);
    assert.equal(scan.frame.point, 1);
    scan.update((39.52 - 38.84) / rate, true, false);
    assert.equal(scan.clarity, 1);
    assert.equal(scan.frame.phase, "revealing");
    scan.update(10, true, false);
    assert.equal(scan.frame.time, DECRYPTION_END);
    assert.equal(scan.frame.phase, "clear");
    assert.equal(scan.frame.point, 0);
    assert.deepEqual(scan.frame.intervals, []);
    scan.finish();
    scan.update(0, true, false);
    assert.equal(scan.frame.phase, "clear");
  }
});

test("selected and outgoing shells converge to the current rack even during decryption", () => {
  const appearance = new CardAppearance();
  const name = "Frosted_Polymer";
  const hero = new MeshPhysicalMaterial({ transmission: .9, thickness: .12, roughness: .42, clearcoat: .12, attenuationDistance: 2 });
  const rack = new MeshPhysicalMaterial({ transmission: .78, thickness: .28, roughness: .28, clearcoat: .3, attenuationDistance: 1.2 });
  const fast = new MeshPhysicalMaterial({ transmission: 0, roughness: .34, attenuationDistance: 2 });
  appearance.register(name, hero, rack);
  appearance.registerFast(name, fast);
  const group = new Group(), mesh = new Mesh();
  mesh.userData.surface = name;
  group.add(mesh);
  appearance.prepare(group);
  for (const baseline of [rack, fast, rack]) {
    appearance.setFast(baseline === fast);
    let last = 1;
    for (let step = 100; step >= 0; step--) {
      const weight = step / 100;
      appearance.apply(group, weight);
      appearance.setClarity(group, 1);
      assert.equal(mesh.userData.glassClarity.value, weight);
      assert.ok(Math.abs(mesh.material.transmission - last) < .02);
      assert.ok(mesh.material.transmission > 0 && mesh.material.clearcoat > 0, "no shader variant switch");
      last = mesh.material.transmission;
    }
    for (const key of ["transmission", "roughness", "thickness", "clearcoat", "attenuationDistance"]) {
      assert.ok(Math.abs(mesh.material[key] - baseline[key]) < .000002, key);
    }
  }
});

test("palette and scene share the clamped background curve and wave bounds", () => {
  assert.ok(THEME_MS > 0 && CARD_MS > 0 && MAX_DELAY_MS > 0);
  assert.equal(WAVE_MS, CARD_MS + MAX_DELAY_MS);
  assert.deepEqual([-1, 0, .25, .5, 1, 2].map(smoothstep), [0, 0, .15625, .5, 1, 1]);
  const wave = new ThemeWave();
  wave.set(true, 0, { lane: 0, row: 0 });
  for (const ms of [0, THEME_MS * .25, THEME_MS * .5, THEME_MS, THEME_MS + 50]) {
    assert.equal(wave.background(ms / 1000), interpolateTheme(0, 1, ms));
  }
  assert.equal(wave.sample({ lane: 0, row: 99 }, (MAX_DELAY_MS + CARD_MS / 2) / 1000), .5);
  assert.equal(wave.sample({ lane: 0, row: 99 }, WAVE_MS / 1000), 1);
});

test("card wave freezes its origin and delays rows, lanes and distant cells", () => {
  const wave = new ThemeWave();
  const origin = { row: 5, lane: 2 };
  assert.equal(wave.isActive(0), false);
  wave.set(true, 0, origin);
  origin.row++;
  assert.equal(wave.isActive(0), true);
  for (const [row, lane, delay] of [[5, 2, 0], [6, 2, 34], [5, 1, 110], [4, 3, 144], [99, 2, 600]]) {
    const cell = { row, lane };
    assert.equal(wave.sample(cell, delay / 1000), 0);
    assert.ok(Math.abs(wave.sample(cell, (delay + 290) / 1000) - .5) < 1e-12);
    assert.equal(wave.sample(cell, WAVE_MS / 1000), 1);
  }
  wave.set(true, .85, origin);
  assert.equal(wave.isActive(1.179), true);
  assert.equal(wave.isActive(1.18), false, "repeating the same target does not restart the wave");
});

test("reversal preserves each card's last value and owns a fresh window until settlement", () => {
  const wave = new ThemeWave();
  const cells = [{ row: 0, lane: 1 }, { row: 0, lane: 2 }, { row: 99, lane: 2 }];
  wave.set(true, 0, cells[0]);
  wave.beginFrame();
  const before = cells.map(cell => wave.sample(cell, .425));
  assert.ok(before[0] > before[1] && before[1] > before[2]);
  wave.set(false, .425, cells[1]);
  wave.beginFrame();
  assert.equal(wave.background(.425), .5);
  assert.deepEqual(cells.map(cell => wave.sample(cell, .425)), before);
  assert.equal(wave.sample(cells[1], .715), before[1] / 2);
  assert.equal(wave.isActive(1.604), true);
  assert.equal(wave.isActive(1.605), false);
  assert.deepEqual(cells.map(cell => wave.sample(cell, 1.605)), [0, 0, 0]);
  wave.set(true, 2, cells[0]);
  wave.set(true, 2.1, cells[0], true);
  assert.equal(wave.isActive(2.1), false);
  assert.equal(wave.background(2.1), 1);
  assert.equal(wave.sample(cells[2], 2.1), 1);
  wave.set(false, 2.2, cells[0]);
  assert.equal(wave.sample(cells[1], 2.2), 1, "an immediate settlement discards stale samples before the next draw");
});

test("paused redraw coalesces GPU retries and goes idle after the endpoint", async () => {
  // Load the real scheduling methods without creating a WebGL context or touching global timers.
  const source = await readFile(new URL("../src/scene/index.ts", import.meta.url), "utf8");
  const bundle = await build({
    stdin: { contents: source + "\nexport { ArchiveScene };", resolveDir: import.meta.dirname + "/../src/scene", loader: "ts" },
    bundle: true, write: false, format: "iife", globalName: "sceneModule",
  });
  let now = 0, ready = true, id = 0;
  const frames = new Map(), timers = new Map(), rendered = [];
  const schedule = queue => callback => { queue.set(++id, callback); return id; };
  const step = (queue, ms) => {
    now = ms;
    assert.equal(queue.size, 1, "only one callback should be pending");
    const [callback] = queue.values();
    queue.clear();
    callback(ms);
  };
  const { ArchiveScene } = runInNewContext(bundle.outputFiles[0].text + "\nsceneModule", {
    performance: { now: () => now }, document: { hidden: false },
    requestAnimationFrame: schedule(frames), cancelAnimationFrame: key => frames.delete(key),
    window: { setTimeout: schedule(timers) }, clearTimeout: key => timers.delete(key),
  });
  const scene = Object.assign(Object.create(ArchiveScene.prototype), {
    paused: true, loaded: true, initialized: true, preparing: false, introStart: null,
    clock: 0, raf: 0, pendingDrawTimer: 0,
    options: {}, motion: { surfaceTransitions: true }, selectedCell: { row: 0, lane: 0 },
    theme: new ThemeWave(), gpu: { poll: () => ready, idle: true },
    wakeCadence() {}, renderState: { invalidate() {} }, commitFrameSettings() {},
    update(time, cinematic, themeTime) {
      rendered.push([time, this.theme.sample({ row: 99, lane: 0 }, themeTime)]);
    },
  });
  scene.setTheme(true);
  step(frames, 890);
  ready = false;
  step(frames, 1179);
  scene.drawFrame(1.179); // A second redraw request must reuse the pending retry.
  step(timers, 1195);
  assert.equal(frames.size, 0);
  assert.deepEqual(rendered, [[0, 0], [0, .5]]);
  ready = true;
  step(timers, 1211);
  assert.deepEqual(rendered, [[0, 0], [0, .5], [0, 1]]);
  assert.equal(frames.size + timers.size, 0);
});

test("shell theme preserves elapsed time, samples on reversal and settles on cancellation", () => {
  const tween = new ThemeTween();
  tween.set(true, 0, true);
  assert.equal(tween.active(0), false);
  tween.set(false, 100);
  assert.equal(tween.sample(100), 1);
  tween.set(false, 300);
  assert.equal(tween.sample(525), .5);
  tween.set(true, 525);
  assert.equal(tween.sample(525), .5);
  assert.equal(tween.sample(950), .75);
  tween.set(true, 950, true);
  assert.equal(tween.active(950), false);
  assert.equal(tween.sample(950), 1);
  tween.set(false, 1000);
  assert.equal(tween.sample(1850), 0);
  assert.equal(tween.active(1850), false);
  assert.equal(tween.waveActive(1850), true);
  assert.equal(tween.waveActive(2180), false);
});
