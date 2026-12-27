import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture } from "./harness.mjs";

let fixture, browser, server;
before(async () => {
  fixture = await startFixture();
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

test("phone list paper meets the measured header at narrow widths, orientation changes and every scroll position", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(() => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", listView: true, motion: "reduced" }));
  });
  try {
    const page = await context.newPage();
    await page.goto(server.origin);
    await page.locator("html.js.rl-listview").waitFor();
    for (const [width, height] of [[390,844],[320,700],[360,780],[430,932],[599,900],[844,390],[932,430]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => Math.abs(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--rl-header-height")) - document.querySelector("#rl-hud-top").getBoundingClientRect().height) < .5);
      for (const position of [0, .5, 1]) {
        await page.evaluate(position => scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * position, behavior: "instant" }), position);
        const geometry = await page.evaluate(() => {
          const header = document.querySelector("#rl-hud-top").getBoundingClientRect();
          const toggle = document.querySelector(".rl-list-toggle").getBoundingClientRect();
          const point = { x: innerWidth / 2, y: header.bottom + .5 };
          const coverage = [...document.querySelectorAll(".rl-home,.rl-fallback,.rl-list-toggle")].some(element => {
            const rect = element.getBoundingClientRect();
            const color = getComputedStyle(element).backgroundColor;
            const opaque = color.startsWith("rgb(") || /,\s*1\s*\)$/.test(color);
            return opaque && rect.top <= point.y && rect.bottom >= point.y && rect.left <= point.x && rect.right >= point.x;
          });
          return { headerBottom: header.bottom, toggleTop: toggle.top, coverage };
        });
        assert.ok(geometry.coverage, `${width}×${height} scroll ${position}: opaque paper covers the header/list join`);
        assert.ok(Math.abs(geometry.headerBottom - geometry.toggleTop) < .6,
          `${width}×${height} scroll ${position}: sticky strip follows actual header height: ${JSON.stringify(geometry)}`);
      }
    }
  } finally { await context.close(); }
});

test("desktop toggle remains above POWERED BY throughout the 900–1920 width sweep", async t => {
  const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
  await context.addInitScript(() => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", listView: false, motion: "reduced" }));
  });
  try {
    const page = await context.newPage();
    await page.goto(server.origin);
    await page.locator("html.js.rl-lite").waitFor();
    let minimumGap = Infinity;
    const heights = [700, 836, 1080];
    const widths = [900, 960, 1024, 1200, 1280, 1440, 1680, 1920];
    for (const height of heights) for (const width of widths) {
      await page.setViewportSize({ width, height });
      const geometry = await page.evaluate(() => {
        const toggle = document.querySelector(".rl-list-toggle").getBoundingClientRect();
        const powered = document.querySelector(".rl-powered").getBoundingClientRect();
        return { gap: powered.top - toggle.bottom, poweredHeight: powered.height,
          toggleTop: toggle.top, toggleLeft: toggle.left, toggleRight: toggle.right, toggleBottom: toggle.bottom };
      });
      minimumGap = Math.min(minimumGap, geometry.gap);
      assert.ok(geometry.poweredHeight > 0 && geometry.gap >= 8 - .1,
        `${width}×${height}: toggle stays at least 8 px above POWERED BY: ${JSON.stringify(geometry)}`);
      assert.ok(geometry.toggleTop >= 0 && geometry.toggleLeft >= 0 && geometry.toggleRight <= width && geometry.toggleBottom <= height,
        `${width}×${height}: toggle remains on screen`);
    }
    t.diagnostic(`${heights.length * widths.length} viewport combinations; minimum toggle/POWERED BY gap ${minimumGap.toFixed(3)} px`);
  } finally { await context.close(); }
});

test("portrait controls and wide-phone controls remain clear of the visible footer credit", async () => {
  for (const [width,height] of [[820,1180],[768,1024],[1000,1400],[932,430]]) {
    const context = await browser.newContext({ viewport: { width,height }, hasTouch: true });
    await context.addInitScript(() => {
      sessionStorage.setItem("rl-booted", "1");
      localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", listView: false, motion: "reduced" }));
    });
    try {
      const page = await context.newPage();
      await page.goto(server.origin);
      await page.locator("html.js.rl-lite").waitFor();
      const geometry = await page.evaluate(() => {
        const controls = [...document.querySelectorAll(".rl-archive-controls>button,.rl-file-ticks button,.rl-list-toggle,.rl-file-title,.rl-read-file")].flatMap(element => {
          const rect = element.getBoundingClientRect();
          let left = rect.left, right = rect.right;
          const rail = element.closest(".rl-file-ticks");
          if (rail) {
            const clip = rail.getBoundingClientRect();
            left = Math.max(left, clip.left); right = Math.min(right, clip.right);
          }
          if (left >= right || !rect.height) return [];
          return [{ name: element.getAttribute("data-rl-action") || element.getAttribute("aria-label"),
            left, right, top: rect.top, bottom: rect.bottom, height: rect.height }];
        });
        const footer = [...document.querySelectorAll("#rl-hud-bottom > * > *")].flatMap(element => {
          const rect = element.getBoundingClientRect();
          return rect.width && rect.height ? [{ name: element.className, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }] : [];
        });
        return { controls, footer };
      });
      for (let i = 0; i < geometry.controls.length; i++) {
        const control = geometry.controls[i];
        assert.ok(control.height >= 44, `${width}×${height}: ${control.name} is a touch target`);
        for (const other of [...geometry.controls.slice(i + 1), ...geometry.footer]) {
          const overlaps = Math.min(control.right, other.right) - Math.max(control.left, other.left) > .5 &&
            Math.min(control.bottom, other.bottom) - Math.max(control.top, other.top) > .5;
          assert.equal(overlaps, false, `${width}×${height}: ${control.name} overlaps ${other.name}`);
        }
      }
    } finally { await context.close(); }
  }
});
