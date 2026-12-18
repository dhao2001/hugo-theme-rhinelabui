import assert from "node:assert/strict";
import { test } from "node:test";
import { selectHudTier } from "../src/shell/hud-fit.ts";

test("asymmetric sides use equal gaps until viewport centering fits", () => {
  const row = { start: 160, center: 320, end: 80 };
  for (const candidate of [row, { ...row, start: 80, end: 160 }]) {
    assert.deepEqual(selectHudTier(657.5, 8.25, [candidate]), { tier: 0, symmetric: true });
    assert.deepEqual(selectHudTier(657.49, 8.25, [candidate]), { tier: 0, symmetric: false });
    assert.deepEqual(selectHudTier(577.5, 8.25, [candidate]), { tier: 0, symmetric: false });
    assert.deepEqual(selectHudTier(577.49, 8.25, [candidate]), { tier: 5, symmetric: false });
  }
});

test("shrinking takes each tier in order and honors the portrait floor", () => {
  const rows = [300, 250, 200, 180, 140].map(start => ({ start, center: 100, end: 120 }));
  for (const [tier, width] of [537, 487, 437, 417, 377, 376].entries()) {
    assert.equal(selectHudTier(width, 8, rows).tier, tier);
    assert.equal(selectHudTier(width, 8, rows, 3).tier, Math.max(3, tier));
  }
});

test("an empty center needs only one gap", () => {
  const rows = [{ start: 160, center: 0, end: 80 }];
  assert.deepEqual(selectHudTier(249, 8, rows), { tier: 0, symmetric: true });
  assert.equal(selectHudTier(248, 8, rows).tier, 5);
});
