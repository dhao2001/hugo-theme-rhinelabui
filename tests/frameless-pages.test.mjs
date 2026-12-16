import assert from "node:assert/strict";
import { test } from "node:test";
import { startFixture } from "./harness.mjs";

test("the persistent HUD and frameless reading surfaces follow each route and theme", async t => {
  const fixture = await startFixture();
  t.after(() => fixture.close());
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
      assert.equal(await page.locator(".rl-brand-arrow").isVisible(), route === "/posts/docker-rootless/", label);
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
          fade: getComputedStyle(footer, "::before").top,
          page: sheet && [sheet.borderTopWidth, sheet.backgroundColor, sheet.boxShadow, sheet.backdropFilter,
            sheet.color, sheet.getPropertyValue("--rl-paper-rgb").trim(), surface.getBoundingClientRect().top >= top.getBoundingClientRect().bottom],
        };
      });
      assert.equal(state.overflow, false, label);
      assert.deepEqual(state.header, ["0px", "rgba(0, 0, 0, 0)"], label);
      assert.ok(state.tools, label);
      if (route === "/") {
        if (width < 600) assert.equal(state.fade, "-12px");
        continue;
      }
      assert.equal(state.fade, "-26px", label);
      assert.deepEqual(state.page, ["0px", "rgba(0, 0, 0, 0)", "none", "none",
        theme === "dark" ? "rgb(234, 232, 225)" : "rgb(69, 67, 60)",
        theme === "dark" ? "17,24,27" : "234,229,225", true], label);
    }
    await page.close();
  }
});
