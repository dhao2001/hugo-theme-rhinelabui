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
