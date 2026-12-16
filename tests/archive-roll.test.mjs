import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startFixture } from "./harness.mjs";

let fixture, archive;
before(async () => {
  fixture = await startFixture();
  archive = JSON.parse(await readFile(join(fixture.server.directory, "archive.json"), "utf8"));
});
after(() => fixture?.close());

async function open(t, viewport) {
  const page = await fixture.browser.newPage({ viewport });
  t.after(() => page.close());
  const counts = [4, 4, 18];
  await page.route("**/archive.json", route => route.fulfill({ json: { ...archive,
    columns: counts.map((count, column) => ({ ...archive.columns[0], count, name: "Column " + column })),
    records: counts.flatMap((count, column) => Array.from({ length: count }, (_, row) => ({
      ...archive.records[0], column, row, id: `HUD-${column}-${row}`,
    }))),
  } }));
  await page.addInitScript(() => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", motion: "full", listView: false }));
    // Count even rolls that finish before the first assertion or get replaced in the same frame.
    const animate = Element.prototype.animate;
    window.rolls = { rail: 0, reading: 0 };
    Element.prototype.animate = function (...args) {
      if (this.matches(".rl-file-ticks") && !args[0].color) rolls.rail++;
      if (this.matches('[data-rl-field="reading"]')) rolls.reading++;
      return animate.apply(this, args);
    };
  });
  await page.goto(fixture.server.origin);
  await page.waitForFunction(() => document.querySelector('[data-rl-field="id"]').textContent === "HUD-0-0");
  return page;
}

for (const [width, height] of [[1366, 768], [360, 780]]) {
  test(`column rolls preserve the tick rail and arrow geometry at ${width}px`, async t => {
    const page = await open(t, { width, height });
    const samples = await page.evaluate(() => {
      const rail = document.querySelector(".rl-file-ticks");
      const first = rail.firstElementChild;
      const reading = document.querySelector('[data-rl-field="reading"]');
      const next = () => document.querySelector('[data-rl-action="column-next"]').click();
      const sample = () => ({
        arrows: [...document.querySelectorAll(".rl-archive-controls>button")].map(b => b.getBoundingClientRect().toJSON()),
        sameRail: document.querySelectorAll(".rl-file-ticks").length === 1 && document.querySelector(".rl-file-ticks") === rail,
        rows: [...rail.children].map(b => b.dataset.rlRow),
        selected: [...rail.querySelectorAll(".selected")].map(b => b.dataset.rlRow),
        pressed: [...rail.querySelectorAll('[aria-pressed="true"]')].map(b => b.dataset.rlRow),
        scroll: [scrollX, scrollY, rail.scrollLeft], mask: getComputedStyle(rail).maskImage,
        active: [rail.getAnimations().length, reading.getAnimations().length],
        rolls: { ...rolls }, text: reading.textContent,
      });
      const before = sample();
      next();
      const [entry] = rail.getAnimations();
      entry.currentTime = 150;
      const during = sample();
      const reused = rail.firstElementChild === first;
      rail.children[1].click();
      const retained = rail.getAnimations()[0] === entry;
      entry.finish();
      const after = sample();
      next();
      const long = sample();
      rail.children[9].click(); // Start a smooth scroll, then interrupt it immediately.
      next();
      const short = sample();
      next();
      next();
      const restored = sample();
      const a = rail.getBoundingClientRect(), b = rail.children[9].getBoundingClientRect();
      return { before, during, after, long, short, restored, retained, reused,
        centerError: Math.abs(a.left + a.right - b.left - b.right) / 2 };
    });
    const { before, during, after, long, short, restored } = samples;
    assert.ok(samples.reused && samples.retained);
    assert.deepEqual(during.arrows, before.arrows);
    assert.deepEqual(after.arrows, before.arrows);
    assert.deepEqual(short.arrows, before.arrows);
    assert.deepEqual(restored.arrows, long.arrows);
    for (const [state, count, row, rail, reading, active] of [
      [before, 4, 0, 0, 0, 0], [during, 4, 0, 1, 1, 1], [after, 4, 1, 1, 2, 0],
      [long, 18, 0, 2, 3, 1], [short, 4, 0, 3, 5, 1], [restored, 18, 9, 5, 7, 1],
    ]) {
      assert.ok(state.sameRail);
      assert.deepEqual(state.rows, Array.from({ length: count }, (_, i) => String(i)));
      assert.deepEqual(state.selected, [String(row)]);
      assert.deepEqual(state.pressed, state.selected);
      assert.deepEqual(state.rolls, { rail, reading });
      assert.deepEqual(state.active, [active, Number(reading > 0)]);
      assert.equal(state.text, before.text);
      assert.equal(state.arrows.length, 4);
      assert.ok(state.arrows.every(a => a.width === 44 && a.height === 44 && a.left >= 0 && a.right <= width));
      assert.deepEqual(state.scroll.slice(0, 2), [0, 0]);
      if (count === 4) assert.equal(state.mask, "none");
      else assert.match(state.mask, /linear-gradient/);
      if (row !== 9) assert.equal(state.scroll[2], 0);
    }
    assert.ok(restored.scroll[2] > 0 && samples.centerError < 1);
  });
}

test("refreshes preserve the selection baseline and reduced motion settles active rolls", async t => {
  const page = await open(t, { width: 1366, height: 768 });
  await page.setViewportSize({ width: 1280, height: 720 });
  const result = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rail = document.querySelector(".rl-file-ticks");
    const reading = document.querySelector('[data-rl-field="reading"]');
    const refresh = key => dispatchEvent(new StorageEvent("storage", { key }));
    localStorage.setItem("rl-saved", JSON.stringify(["/example/"]));
    refresh("rl-saved");
    refresh("rl-settings");
    rail.children[0].click();
    const baseline = { ...rolls };
    const unrelated = rail.animate({ color: ["red", "blue"] }, 2000);
    const next = () => document.querySelector('[data-rl-action="column-next"]').click();
    const active = () => rail.getAnimations().filter(a => a !== unrelated).length + reading.getAnimations().length;
    next();
    const running = active();
    localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", motion: "reduced", listView: false }));
    refresh("rl-settings");
    const settled = active();
    next();
    rail.children[9].click();
    return { unrelated: unrelated.playState, baseline, running, settled, remaining: active(), rolls: { ...rolls },
      saved: document.querySelector("[data-rl-saved-count]").textContent };
  });
  assert.deepEqual(result, { unrelated: "running", baseline: { rail: 0, reading: 0 }, running: 2, settled: 0,
    remaining: 0, rolls: { rail: 1, reading: 1 }, saved: "01" });
});
