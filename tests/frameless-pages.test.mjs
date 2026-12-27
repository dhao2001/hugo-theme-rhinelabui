import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startFixture } from "./harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

function luminance(channels) {
  const linear = channels.slice(0, 3).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function parseChannels(value) {
  const parts = value.match(/[\d.]+/g);
  return parts ? parts.slice(0, 3).map(Number) : [];
}

test("the persistent HUD and frameless reading surfaces follow each route and theme", async () => {
  const { server, browser } = fixture;
  for (const [width, height, theme] of [[1440, 900, "light"], [320, 568, "dark"]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 600 });
    await page.addInitScript(theme => {
      sessionStorage.setItem("rl-booted", "1");
      localStorage.setItem("rl-settings", JSON.stringify({ theme, fullEffects: "off", motion: "reduced" }));
    }, theme);
    await page.goto(server.origin);
    await page.locator("html.js.rl-lite").waitFor();
    for (const route of ["/", "/posts/docker-rootless/", "/about/", "/tags/", "term", "/archives/", "/posts/", "/search/", "/missing/"]) {
      if (route === "/missing/") {
        assert.equal((await page.goto(server.origin + route)).status(), 404);
        await page.locator(".rl-not-found").waitFor();
      } else if (route !== "/") {
        const url = route === "term" ? await page.locator(".rl-tag-cloud a").first().getAttribute("href") : route;
        await page.evaluate(url => window.Rhine.navigate(new URL(url, location.href).href), url);
        await page.locator("html:not(.rl-swapping)").waitFor();
      }
      const label = [width, route].join(" ");
      assert.equal(await page.locator(".rl-brand-text > :visible").count(), 3, label);
      assert.equal(await page.locator(".rl-brand-arrow").isVisible(), route !== "/", label);
      assert.equal(await page.locator(".rl-reader-eyebrow a").count(), 0, label);
      const state = await page.evaluate(() => {
        const top = document.querySelector("#rl-hud-top");
        const footer = document.querySelector("#rl-hud-bottom");
        const style = getComputedStyle(top);
        const surface = document.querySelector(".rl-list-page,.rl-reader,.rl-not-found");
        const sheet = surface && getComputedStyle(surface);
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          header: [style.borderBottomWidth, style.backgroundColor],
          tools: [...top.querySelectorAll("button")].every(button => {
            const rect = button.getBoundingClientRect();
            return rect.right <= innerWidth && (innerWidth >= 600 || (rect.width >= 44 && rect.height >= 44));
          }),
          fade: parseFloat(getComputedStyle(footer, "::before").top),
          page: sheet && {
            borderTopWidth: sheet.borderTopWidth,
            backgroundColor: sheet.backgroundColor,
            boxShadow: sheet.boxShadow,
            backdropFilter: sheet.backdropFilter,
            color: sheet.color,
            paperRgb: sheet.getPropertyValue("--rl-paper-rgb").trim(),
            belowHeader: surface.getBoundingClientRect().top >= top.getBoundingClientRect().bottom,
          },
        };
      });
      assert.equal(state.overflow, false, label);
      assert.deepEqual(state.header, ["0px", "rgba(0, 0, 0, 0)"], label);
      assert.ok(state.tools, label);
      if (route === "/") {
        if (width < 600) assert.ok(state.fade < 0, label);
        continue;
      }
      assert.ok(state.fade < 0, label);
      assert.equal(await page.locator(".rl-footer-info:visible").count(), 1, label);
      const column = await page.locator(".rl-list-page,.rl-reader,.rl-not-found").boundingBox();
      const siteFooter = await page.locator(".rl-site-footer").boundingBox();
      assert.ok(Math.abs(column.x - siteFooter.x) < 1 && Math.abs(column.width - siteFooter.width) < 1, label);
      assert.equal(state.page.borderTopWidth, "0px", label);
      assert.equal(state.page.backgroundColor, "rgba(0, 0, 0, 0)", label);
      assert.equal(state.page.boxShadow, "none", label);
      assert.equal(state.page.backdropFilter, "none", label);
      assert.equal(state.page.belowHeader, true, label);
      const inkLum = luminance(parseChannels(state.page.color));
      const paperLum = luminance(parseChannels(state.page.paperRgb));
      const contrast = (Math.max(inkLum, paperLum) + 0.05) / (Math.min(inkLum, paperLum) + 0.05);
      assert.ok(contrast >= 4.5, `${label}: low ink/paper contrast ${contrast.toFixed(2)}`);
      assert.ok(theme === "dark" ? inkLum > paperLum : inkLum < paperLum, `${label}: theme polarity mismatch`);
    }
    await page.close();
  }
});

test("portrait navigation centers content-sized indicators inside touch targets", async () => {
  for (const [width, height] of [[390, 844], [320, 568]]) {
    const page = await fixture.browser.newPage({ viewport: { width, height }, hasTouch: true });
    await page.goto(fixture.server.origin + "/about/");
    const links = page.locator(".rl-nav a");
    const archive = links.getByText("首页", { exact: true });
    const about = page.locator(".rl-nav a[aria-current] .rl-nav-label");
    assert.equal(await about.innerText(), "关于");
    const iconWidth = (await archive.boundingBox()).width;
    for (const name of ["关于", "文", "Technical documentation"]) {
      const metrics = await about.evaluate((label, name) => {
        label.textContent = name;
        const text = document.createRange();
        text.selectNodeContents(label);
        const box = label.getBoundingClientRect();
        const link = label.parentElement.getBoundingClientRect();
        const style = getComputedStyle(label);
        return {
          width: box.width, textWidth: text.getBoundingClientRect().width,
          offset: (box.left + box.right - link.left - link.right) / 2,
          target: Math.min(link.width, link.height),
          indicator: style.borderBottomWidth === "1px" && style.borderBottomColor === style.color,
          overflow: box.width > link.width || document.documentElement.scrollWidth > innerWidth,
        };
      }, name);
      assert.ok(metrics.target >= 44 && Math.abs(metrics.offset) < 1, name);
      assert.ok(metrics.indicator && Math.abs(metrics.width - metrics.textWidth) < 1, name);
      assert.equal(metrics.overflow, false, name);
      if (name === "关于") assert.ok(metrics.width < 44 && metrics.width + 10 < iconWidth);
    }
    await page.close();
  }
});
