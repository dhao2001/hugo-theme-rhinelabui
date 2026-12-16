import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

async function open(t, mode) {
  const site = await featureSite(t);
  if (mode === "off") await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n');
  await site.put("content/posts/example.md", "---\ntitle: Poster\ndate: 2025-01-01\n---\nText");
  const { page, base, errors } = await featurePage(t, site);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(mode => {
    localStorage.setItem("rl-settings", JSON.stringify({
      theme: "light", fullEffects: mode === "lite" ? "off" : "on", listView: mode === "lite",
    }));
    window.changeTheme = theme => {
      localStorage.setItem("rl-settings", JSON.stringify({ ...JSON.parse(localStorage.getItem("rl-settings")), theme }));
      window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
    };
    if (mode === "webgl") {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        if (type === "webgl2") { window.webglAttempted = true; return null; }
        return getContext.call(this, type, ...args);
      };
    }
    if (mode === "failure") {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function() {
        if (!this.src.endsWith("poster-dark.webp")) return decode.call(this);
        window.decodeFailed = true;
        return Promise.reject(new Error("test decode failure"));
      };
    }
  }, mode);
  await page.goto(base + (["cold", "failure"].includes(mode) ? "posts/example/" : ""));
  await page.locator("html.js").waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

for (const mode of ["cold", "off", "lite", "webgl"]) test(`${mode} poster blends one alternate and reverses in place`, async t => {
  const page = await open(t, mode);
  const overlay = page.locator(".rl-poster-overlay");
  await overlay.waitFor();
  if (mode === "lite") assert.equal(await page.locator("html.rl-lite.rl-listview").count(), 1);
  if (mode === "webgl") assert.ok(await page.evaluate(() => window.webglAttempted));
  assert.equal(await overlay.getAttribute("aria-hidden"), "true");
  assert.equal(await overlay.getAttribute("src"), "/blog/rhine/poster-dark.webp");
  assert.equal(await overlay.evaluate(el => getComputedStyle(el).opacity), "0");
  await page.evaluate(() => window.changeTheme("dark"));
  await page.waitForFunction(() => {
    const el = document.querySelector(".rl-poster-overlay");
    const amount = Number(getComputedStyle(el).opacity);
    if (amount < .2 || amount > .9) return false;
    window.changeTheme("light");
    return Number(getComputedStyle(el).opacity) >= amount - .01;
  });
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".rl-poster-overlay")).opacity === "0");
  await page.evaluate(() => window.changeTheme("dark"));
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".rl-poster-overlay")).opacity === "1");
  assert.equal(await page.locator("#rl-poster").getAttribute("src"), "/blog/rhine/poster-light.webp");
  assert.equal(await page.locator(".rl-poster").count(), 2);
  assert.deepEqual(await page.evaluate(() => {
    document.documentElement.classList.add("rl-live");
    return [...document.querySelectorAll(".rl-poster")].map(el => getComputedStyle(el).opacity);
  }), ["0", "0"]);
});

test("failed alternate decode keeps the last good poster", async t => {
  const page = await open(t, "failure");
  await page.waitForFunction(() => window.decodeFailed);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.changeTheme("dark"));
  await page.locator('html[data-rl-theme="dark"]:not([data-rl-theme-motion])').waitFor();
  assert.equal(await page.locator(".rl-poster-overlay").count(), 0);
  assert.equal(await page.locator("#rl-poster").getAttribute("src"), "/blog/rhine/poster-light.webp");
  assert.ok(await page.locator("#rl-poster").evaluate(el => el.naturalWidth && getComputedStyle(el).opacity === "1"));
});
