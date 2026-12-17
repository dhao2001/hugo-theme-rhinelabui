import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

async function open(t, mode) {
  const site = await featureSite(t);
  if (["off", "cold", "failure"].includes(mode)) await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n');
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
        if (!this.src.endsWith("poster-post-dark.webp")) return decode.call(this);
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
  const stem = mode === "cold" ? "/blog/rhine/poster-post" : "/blog/rhine/poster";
  assert.equal(await overlay.getAttribute("src"), stem + "-dark.webp");
  assert.equal(await overlay.getAttribute("sizes"), "100vw");
  assert.equal(await overlay.getAttribute("srcset"), stem + "-dark.webp 1920w, " + stem + "-dark-4k.webp 3840w");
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
  assert.equal(await page.locator("#rl-poster").getAttribute("src"), stem + "-light.webp");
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
  assert.equal(await page.locator("#rl-poster").getAttribute("src"), "/blog/rhine/poster-post-light.webp");
  assert.ok(await page.locator("#rl-poster").evaluate(el => el.naturalWidth && getComputedStyle(el).opacity === "1"));
});

for (const [width, height, framing] of [[1280, 800, "landscape"], [760, 1024, "portrait"]]) {
  test("cold post reserves its " + framing + " slot before shell evaluation", async t => {
    const site = await featureSite(t);
    await site.put("content/posts/example.md", "---\ntitle: Poster\ndate: 2025-01-01\n---\nText");
    const { page, base } = await featurePage(t, site, {}, { viewport: { width, height } });
    const gate = Promise.withResolvers();
    await page.route(/\/shell\.[^/?]+\.js$/, async route => {
      await gate.promise;
      await route.fulfill({ contentType: "text/javascript", body: "" });
    });
    await page.goto(base + "posts/example/", { waitUntil: "commit" });
    await page.locator(".rl-stage-slot").waitFor();
    const config = await page.locator("#rl-config").evaluate(el => JSON.parse(el.textContent).posterURL);
    for (const [pair, prefix, w] of [[config.home, "poster", 1920], [config.post.landscape, "poster-post", 1920],
      [config.post.portrait, "poster-post-portrait", 1080]]) {
      for (const theme of ["dark", "light"]) {
        const path = "/blog/rhine/" + prefix + "-" + theme;
        assert.deepEqual(pair[theme], { src: path + ".webp", srcset: path + ".webp " + w + "w, " + path + "-4k.webp " + w * 2 + "w" });
      }
    }
    const image = page.locator("#rl-poster");
    assert.equal(await image.getAttribute("src"), config.post[framing].dark.src);
    assert.equal(await image.getAttribute("srcset"), config.post[framing].dark.srcset);
    assert.equal(await image.getAttribute("sizes"), "100vw");
    assert.equal(await page.locator("html.rl-scene-pending:not(.js)").count(), 1);
    gate.resolve();
    await page.waitForLoadState("domcontentloaded");
    assert.equal(await page.locator(".rl-stage-slot").isVisible(), false);
  });
}

for (const mode of ["lite", "off"]) test(mode + " PJAX swaps responsive posters behind centered paper", async t => {
  const page = await open(t, mode);
  await page.locator(".rl-poster-overlay").waitFor();
  await page.evaluate(() => document.querySelector('a[href$="/posts/example/"]').click());
  await page.locator('#rl-poster[data-framing="landscape"]').waitFor();
  await page.waitForFunction(() => document.querySelector("#rl-poster").getAnimations().length > 0);
  assert.equal(await page.locator(".rl-stage-slot").isVisible(), false);
  assert.match(await page.locator("#rl-main").evaluate(el => getComputedStyle(el, "::before").backgroundImage), /linear-gradient/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 760, height: 1024 });
  const portrait = page.locator('#rl-poster[data-framing="portrait"]');
  await portrait.waitFor();
  assert.equal(await portrait.evaluate(el => el.getAnimations().length), 0);
  await page.goBack();
  await page.locator('#rl-poster[data-framing="home"]').waitFor();
});
