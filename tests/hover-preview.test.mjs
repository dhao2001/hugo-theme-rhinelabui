import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, waitLive } from "./harness.mjs";

let fixture, archive;
before(async () => {
  fixture = await startFixture();
  archive = await (await fetch(fixture.server.origin + "/archive.json")).json();
  // A short column puts a wrapped copy next to the selected model.
  archive.columns[0].count = 2;
  archive.records = archive.records.filter(r => r.column || r.row < 2);
  archive.records[0].id = "LAB/7-X";
  archive.records[0].title = "<title> & " + "Long archive title ".repeat(12).trim();
});
after(() => fixture?.close());

async function open(t, motion = "full", hasTouch = false) {
  const page = await fixture.browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.addInitScript(motion => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ quality: "low", fullEffects: "on",
      theme: motion === "full" ? "dark" : "light", motion }));
  }, motion);
  await page.route("**/archive.json", r => r.fulfill({ json: archive }));
  await page.route(/\/scene\.[^/?]+\.js$/, r => r.fulfill({
    contentType: "text/javascript",
    body: `import mount from "${r.request().url()}?original";
      export default async (...args) => {
        window.scene = await mount(...args);
        window.hits = [];
        scene.on("hover", hit => hits.push(hit));
        return scene;
      }`,
  }));
  await page.goto(fixture.server.origin);
  await waitLive(page);
  await settled(page);
  return page;
}
const settled = page => page.waitForFunction(() => scene.canBrowse() && scene.tracksAligned(.01) &&
  !scene.archiveMomentum && !document.documentElement.matches(".rl-swapping,[data-rl-view-change]"));

// Probe the actual picker around the projected card, allowing for breathing and layout changes.
async function point(page, offset = 0) {
  return page.evaluate(offset => {
    const r = scene.selectedCardRect(), target = scene.selectedCell;
    for (const dy of [.3, .4, .2, .5, .6, .7]) {
      for (let dx = -.15; dx < 1.4; dx += .06) {
        const x = Math.round(r.x + dx * r.width), y = Math.round(r.y + dy * r.height);
        if (document.elementFromPoint(x, y) !== scene.renderer.domElement) continue;
        if ([-5, 5, 0].every(d => {
          const c = scene.pickCell(x + d, y);
          return c?.lane === target.lane && c.row === target.row + offset;
        })) return [x, y];
      }
    }
    throw Error("No exposed hit for row offset " + offset);
  }, offset);
}
async function preview(page, offset = 0) {
  const pos = await point(page, offset);
  await page.mouse.move(...pos);
  await page.waitForFunction(offset => scene.hoverCell?.lane === scene.selectedCell.lane &&
    scene.hoverCell.row === scene.selectedCell.row + offset && !document.querySelector(".rl-hover-label").hidden, offset);
  const hit = await page.evaluate(() => hits.at(-1));
  const record = archive.records.find(r => r.column === hit.column && r.row === hit.row);
  const label = page.locator(".rl-hover-label");
  assert.equal(await label.count(), 1);
  assert.equal(await label.textContent(), record.id + " / " + record.title);
  return pos;
}
async function cleared(page) {
  await page.waitForFunction(() => hits.at(-1) === null && !scene.hoverCell &&
    document.querySelector(".rl-hover-label")?.hidden);
}
const click = (page, action) => page.locator(`[data-rl-action="${action}"]`).first().evaluate(el => el.click());

test("selected card, wrapped copy, neighbor, sweeps and stationary re-pick after seeks", async t => {
  const page = await open(t);
  await page.evaluate(() => {
    window.rolls = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches(".rl-hover-row")) rolls++;
      return animate.apply(this, args);
    };
  });
  assert.equal(await page.locator("html").getAttribute("data-rl-theme"), "dark");
  const first = await preview(page);
  // Only admitted renders should sample breathing while the mouse stays still.
  await page.evaluate(() => {
    window.samples = [];
    const pick = scene.pickCell;
    scene.pickCell = function (...args) {
      samples.push(this.clock);
      return pick.apply(this, args);
    };
  });
  await page.waitForFunction(() => samples.length >= 3);
  assert.ok(await page.evaluate(() => samples.slice(1).every((time, i) => time - samples[i] >= .099)));
  const header = page.locator("#rl-hud-top");
  await header.evaluate(el => {
    el.style.height = document.querySelector(".rl-hover-label").getBoundingClientRect().top + 10 + "px";
  });
  await page.waitForFunction(() => document.querySelector(".rl-hover-label").hidden);
  await header.evaluate(el => el.style.removeProperty("height"));
  await page.waitForFunction(() => !document.querySelector(".rl-hover-label").hidden);
  await preview(page, 2);
  assert.equal(await page.evaluate(() => rolls), 0);
  const neighbor = await preview(page, 1);
  assert.equal(await page.evaluate(() => rolls), 1);
  for (const p of [first, neighbor, first, neighbor]) await page.mouse.move(...p);
  await preview(page);
  assert.equal(await page.locator('[data-rl-field="id"]').textContent(), archive.records[0].id);
  assert.equal(await page.evaluate(() => scene.selectedSlot), 0);
  // The looping rack fills the viewport. Remove the instanced background for
  // a genuine empty ray beside the selected model, without replacing pickCell.
  await page.evaluate(() => scene.visibility.update = () => []);
  await page.waitForFunction(() => !scene.drawnCells.length);
  await page.mouse.move(980, 330);
  await cleared(page);
  await page.evaluate(() => { delete scene.visibility.update; });
  await page.waitForFunction(() => scene.drawnCells.length > 0);
  await preview(page);
  await page.mouse.move(-1, -1);
  await cleared(page);
  await preview(page);
  for (const action of ["next", "column-next"]) {
    await click(page, action);
    await cleared(page);
    if (action === "next") {
      await page.waitForFunction(() => scene.tracksAligned(.06));
      await preview(page, -1);
      assert.ok(await page.evaluate(() => scene.outgoing.some(o =>
        o.cell.lane === scene.hoverCell.lane && o.cell.row === scene.hoverCell.row)));
    }
    await settled(page);
    await page.waitForFunction(() => scene.hoverCell && !document.querySelector(".rl-hover-label").hidden);
  }
  const [x, y] = await preview(page);
  await page.mouse.down();
  await page.mouse.move(x + 90, y + 15, { steps: 4 });
  await cleared(page);
  await page.mouse.up();
  await settled(page);
  await cleared(page);
  await preview(page);
});

test("view handoff, modal, PJAX and boot clear the current HUD", async t => {
  const page = await open(t);
  await preview(page);
  await click(page, "listview");
  await cleared(page);
  await page.locator("html.rl-listview:not([data-rl-view-change])").waitFor();
  await click(page, "listview");
  await page.locator("html:not(.rl-listview,[data-rl-view-change])").waitFor();
  await preview(page);
  await click(page, "settings");
  await cleared(page);
  await page.keyboard.press("Escape");
  await page.locator("html:not(.rl-modal-open)").waitFor();
  await preview(page);
  await click(page, "open");
  await page.locator("article.rl-reader").waitFor();
  assert.equal(await page.locator(".rl-hover-label").count(), 0);
  assert.equal(await page.evaluate(() => hits.at(-1)), null);
  await page.locator(".rl-brand").evaluate(link => link.click());
  await page.locator(".rl-hover-label").waitFor({ state: "attached" });
  await settled(page);
  await preview(page);
  await click(page, "settings");
  await click(page, "replay");
  await page.locator("html.rl-booting").waitFor();
  await cleared(page);
});

test("light reduced-motion preview truncates and clears across desktop breakpoints", async t => {
  const page = await open(t, "reduced");
  assert.equal(await page.locator("html").getAttribute("data-rl-theme"), "light");
  for (const [width, height] of [[1280, 720], [1440, 900], [1920, 1080], [3440, 1440], [1200, 700],
    [1199, 700], [1200, 700], [1200, 699], [1280, 680], [1200, 1400]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await settled(page);
    if (width < 1200 || height < 700 || width < height) {
      await page.mouse.move(...await point(page));
      await page.waitForFunction(() => scene.hoverCell);
      assert.equal(await page.locator(".rl-hover-label").evaluate(el => el.hidden && !el.checkVisibility()), true);
      continue;
    }
    await preview(page);
    const result = await page.evaluate(() => {
      const el = document.querySelector(".rl-hover-label"), rect = el.getBoundingClientRect();
      const title = el.querySelector(".rl-hover-title");
      const targets = "#rl-hud-top,.rl-nav,.rl-archive-counter,.rl-archive-callout,.rl-archive-controls";
      return {
        visible: rect.width > 0 && rect.height > 0 && rect.top >= 0 && getComputedStyle(el).opacity === "1",
        ellipsis: title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === "ellipsis",
        overlaps: [...document.querySelectorAll(targets)].filter(target => {
          const r = target.getBoundingClientRect();
          return rect.top < r.bottom && r.top < rect.bottom && rect.left < r.right && r.left < rect.right;
        }).map(el => el.className),
      };
    });
    assert.deepEqual(result, { visible: true, ellipsis: true, overlaps: [] }, `${width}×${height}`);
    await preview(page, 1);
    assert.equal(await page.locator(".rl-hover-label").evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  }
});

test("coarse pointers cannot show the preview", async t => {
  const page = await open(t, "reduced", true);
  assert.ok(await page.evaluate(() => matchMedia("(pointer: coarse)").matches));
  await page.mouse.move(...await point(page));
  await page.waitForFunction(() => scene.hoverCell);
  assert.ok(await page.locator(".rl-hover-label").evaluate(el => el.hidden && !el.checkVisibility()));
});
