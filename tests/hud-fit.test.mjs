import assert from "node:assert/strict";
import { test } from "node:test";
import { selectHudTier } from "../src/shell/hud-fit.ts";

test("symmetric fit reserves both sides, fractional gaps and one pixel", () => {
  const row = { start: 160, center: 320, end: 80 };
  for (const candidate of [row, { ...row, start: 80, end: 160 }]) {
    assert.equal(selectHudTier(657.5, 8.25, [candidate]), 0);
    assert.equal(selectHudTier(657.49, 8.25, [candidate]), 4);
  }
});

test("richest fitting tier wins, empty centers need only one gap", () => {
  const rows = [300, 250, 200, 180].map(start => ({ start, center: 100, end: 120 }));
  for (const [tier, width] of [717, 617, 517, 477, 476].entries())
    assert.equal(selectHudTier(width, 8, rows), tier);
  assert.equal(selectHudTier(249, 8, [{ start: 160, center: 0, end: 80 }]), 0);
});
