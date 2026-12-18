import assert from "node:assert/strict";
import { test } from "node:test";
import { startFixture } from "./harness.mjs";
import { featurePage, featureSite } from "./feature-site.mjs";

const viewports = [
  [320, 568], [599, 800], [600, 900], [899, 700],
  [900, 600], [1024, 599], [1280, 800], [1920, 1080],
];
const fonts = ["", "DejaVu Sans", "Liberation Sans", "sans-serif", "serif", "monospace"];

function measure(brand, fonts) {
  const rows = [...brand.children];
  const systemText = document.createRange();
  systemText.selectNodeContents(rows[2].firstChild);
  const ends = rows.map(row => row.querySelector("span:last-child"));
  return fonts.map(font => {
    brand.style.fontFamily = font;
    const left = [rows[0].firstElementChild, rows[1].firstElementChild, systemText]
      .map(node => node.getBoundingClientRect().left);
    const right = ends.map(node => node.getBoundingClientRect().right);
    const heights = rows.map(row => row.getBoundingClientRect().height - parseFloat(getComputedStyle(row).lineHeight));
    const groups = [...document.querySelectorAll("#rl-hud-top > :is(.rl-brand,.rl-nav,.rl-tools)")]
      .map(node => node.getBoundingClientRect()).filter(box => box.width);
    const collision = groups.some((a, i) => groups.slice(i + 1).some(b =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    const overflow = document.documentElement.scrollWidth > innerWidth ||
      groups.some(box => box.left < 0 || box.right > innerWidth);
    return { font, left, right, heights, collision, overflow };
  });
}

test("stock brand aligns all three rows across fonts, routes and responsive breakpoints", async t => {
  const fixture = await startFixture();
  t.after(() => fixture.close());
  for (const theme of ["dark", "light", "no-js"]) {
    const page = await fixture.browser.newPage({ javaScriptEnabled: theme !== "no-js" });
    await page.addInitScript(theme => {
      sessionStorage.setItem("rl-booted", "1");
      localStorage.setItem("rl-settings", JSON.stringify({ theme, fullEffects: "off", motion: "reduced" }));
    }, theme);
    for (const route of ["/", "/posts/docker-rootless/", "/posts/"]) {
      await page.goto(fixture.server.origin + route);
      const mode = theme === "no-js" ? "html.no-js" : `html.rl-lite[data-rl-theme="${theme}"]`;
      await page.locator(mode).waitFor();
      const brand = page.locator(".rl-brand-text.rl-brand-stock");
      assert.equal(await page.getByRole("link", { name: "RHINE LAB — 首页", exact: true }).count(), 1);
      assert.deepEqual(await brand.locator(":scope > *").allTextContents(),
        ["RHINE LAB", "SYNTHESIZE INFORMATION", "ANALYSIS OS"]);
      for (const [selector, text] of [
        [".rl-brand-name", "RHINE LAB"], [".rl-brand-tagline", "SYNTHESIZE INFORMATION"], [".rl-brand-system b", "OS"],
      ]) {
        assert.deepEqual(await brand.locator(selector + " > span").allTextContents(), [...text]);
      }
      for (const [width, height] of viewports) {
        await page.setViewportSize({ width, height });
        assert.equal(await brand.locator(":scope > :visible").count(), 3);
        for (const result of await brand.evaluate(measure, fonts)) {
          const { left, right, heights, collision, overflow } = result;
          const label = `${theme} ${route} ${width}×${height} ${JSON.stringify(result)}`;
          assert.ok(heights.every(delta => Math.abs(delta) <= .5), label);
          for (const edges of [left, right]) assert.ok(Math.max(...edges) - Math.min(...edges) <= .5, label);
          assert.ok(!collision && !overflow, label);
        }
      }
    }
    await page.close();
  }
});

test("one custom field keeps the entire brand unsplit and allows wrapping", async t => {
  const site = await featureSite(t);
  const name = "Custom 标题 with a long wrapping name";
  await site.put("hugo.toml", `${site.config}\n[params.rhine.brand]\nname = "${name}"`);
  const { page, base } = await featurePage(t, site, {}, { js: false, viewport: { width: 320, height: 568 } });
  await page.goto(base);
  const brand = page.locator(".rl-brand-text");
  assert.equal(await page.locator(".rl-brand-stock").count(), 0);
  assert.deepEqual(await brand.locator(":scope > *").allTextContents(),
    [name, "SYNTHESIZE INFORMATION", "ANALYSIS OS"]);
  assert.equal(await brand.locator(":scope > * span").count(), 0);
  assert.ok(await brand.locator(".rl-brand-name").evaluate(row =>
    row.offsetHeight > parseFloat(getComputedStyle(row).lineHeight) * 1.5 &&
    document.documentElement.scrollWidth <= innerWidth));
});
