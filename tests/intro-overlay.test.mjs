import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleIntroOverlay as sample, introOverlayLayout as layout } from "../src/scene/intro-overlay.ts";

const stem = "SELECTING FILES";
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≈ ${expected}`);

test("typing includes the paired space and F, then exactly two runs of periods", () => {
  const letters = [674, 676, 678, 679, 681, 683, 684, 686, 688, 691, 691, 693, 694, 696, 698];
  for (let f = 673; f < 762; f++) {
    const dots = f < 726 ? [703, 708, 713] : [741, 746, 751];
    const expected = stem.slice(0, letters.filter(n => f >= n).length) + ".".repeat(dots.filter(n => f >= n).length);
    for (const frame of [f, f + .999]) assert.equal(sample(frame).text, expected, `F${frame}`);
  }
  for (const f of [673, 762, 792]) {
    const s = sample(f);
    assert.equal(s.text, "");
    assert.equal(s.lineScale, 0);
    assert.equal(s.textOpacity, 0);
    assert.ok(s.squares.every(value => value === 0));
  }
});

test("seven staggered finders soften independently and leave together before the text", () => {
  for (let i = 0; i < 7; i++) {
    const { squares } = sample(674 + i);
    assert.equal(squares.filter(Boolean).length, i + 1);
    close(squares[i], .35);
    close(sample(677 + i).squares[i], .675);
    close(sample(680 + i).squares[i], 1);
  }
  for (const [start, index] of [[695, 1], [701, 0], [709, 4], [716, 6], [721, 2], [733, 1]]) {
    close(sample(start).squares[index], 1);
    close(sample(start + 3.5).squares[index], .55);
    close(sample(start + 7).squares[index], 1);
    assert.deepEqual(sample(start + 3.5, true).squares, Array(7).fill(1));
  }
  for (const [frame, opacity] of [[746, 1], [748, .5], [750, 0], [751, 0]]) {
    assert.deepEqual(sample(frame).squares, Array(7).fill(opacity));
  }
  close(sample(753).textOpacity, 1);
  close(sample(758).textOpacity, 304 / 729);
  close(sample(761).textOpacity, 25 / 729);
});

test("rule interpolates measured endpoints and withdraws to the right edge", () => {
  const keys = [[676, 1920], [677, 1900], [678, 1796], [680, 1616], [685, 1349], [690, 1200],
    [695, 1105], [700, 1040], [705, 998], [710, 969], [715, 952], [718, 944], [725, 942]];
  const exit = [942, 943, 947, 953, 965, 981, 1001, 1028, 1061, 1104, 1160, 1232, 1328, 1464, 1675, 1920];
  keys.push(...exit.map((x, i) => [746 + i, x]));
  const left = frame => 1920 - sample(frame).lineScale * 978;
  keys.forEach(([f, x], i) => {
    close(left(f), x);
    if (i) close(left((f + keys[i-1][0]) / 2), (x + keys[i-1][1]) / 2);
  });
  for (let f = 746; f < 761; f += .25) assert.ok(left(f) < left(f + .25));
});

test("screen placement keeps the L distinct, fits safe margins and clamps the center", () => {
  assert.deepEqual(layout(1920, 1080).squares, [
    [80, 566], [80, 472], [440, 566], [942, 472], [1302, 472], [942, 566], [1302, 566],
  ]);
  for (const [w, h, x] of [[1920, 1080, 942], [1280, 720, 628], [768, 1024, 375], [844, 390, 413], [390, 844, 189]]) {
    const g = layout(w, h, { top: 100, bottom: 100 });
    assert.ok(g.visible && g.showL && g.a >= .5);
    close(g.x, x);
    close(g.textX, x + 66 * g.a);
    close(g.lineY, h / 2 + 60 * g.a);
    assert.ok(g.textX + 282 * g.a <= w);
    assert.ok(g.squares.every(([x, y]) => x >= 0 && x + 10 * g.a <= w && y >= 100 && y + 10 * g.a <= h - 100));
  }
  assert.equal(layout(390, 844).squares[2][0], 106);
  assert.ok(layout(390, 844, { right: 50 }).x <= 147);
  assert.ok(layout(844, 390, { top: 180 }).center >= 214);
  assert.ok(layout(844, 390, { bottom: 180 }).center <= 179);
  assert.equal(layout(844, 180, { top: 80, bottom: 80 }).visible, false);
  assert.equal(layout(220, 600).showL, false);
});
