import { THEME_MS, CARD_MS, MAX_DELAY_MS, WAVE_MS, smoothstep, interpolateTheme } from "../src/shared/theme-motion.ts";
import { ThemeWave } from "../src/scene/theme-motion.ts";
import { ThemeTween } from "../src/shell/theme-tween.ts";

import { Group, Mesh, MeshPhysicalMaterial } from "three";
import { CardAppearance } from "../src/scene/appearance.ts";

import test from "node:test";
import assert from "node:assert/strict";
import { BOOT_SESSION_KEY, reducedMotion, shouldPlayBoot } from "../src/shared/boot-policy.ts";
import { DecryptionController, DECRYPTION_START, DECRYPTION_END } from "../src/scene/decryption.ts";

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

test("detail material hold follows the original authored scan, not a shell timer", () => {
  const scan = new DecryptionController();
  scan.enter();
  scan.update(10, false, false);
  assert.equal(scan.clarity, 0, "waits for physical extraction clearance");
  scan.update(0, true, false);
  assert.equal(scan.frame.time, DECRYPTION_START);
  const hold = (38.84 - DECRYPTION_START) / 1.5;
  scan.update(hold, true, false);
  assert.equal(scan.clarity, 0, "frosted face remains opaque through scan/retraction");
  scan.update((DECRYPTION_END - 38.84) / 1.5, true, false);
  assert.equal(scan.clarity, 1);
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
  assert.deepEqual([THEME_MS, CARD_MS, MAX_DELAY_MS, WAVE_MS], [850, 580, 600, 1180]);
  assert.deepEqual([-1, 0, .25, .5, 1, 2].map(smoothstep), [0, 0, .15625, .5, 1, 1]);
  const wave = new ThemeWave();
  wave.set(true, 0, { lane: 0, row: 0 });
  for (const ms of [0, 212.5, 425, 850, 900]) {
    assert.equal(wave.background(ms / 1000), interpolateTheme(0, 1, ms));
  }
  assert.equal(wave.sample({ lane: 0, row: 99 }, .89), .5);
  assert.equal(wave.sample({ lane: 0, row: 99 }, 1.18), 1);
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
