import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

async function open(t, mode, { post = false, failDecode = false, gate } = {}) {
  const site = await featureSite(t);
  if (mode === "off") await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n');
  await site.put("content/posts/example.md", "---\ntitle: Poster\ndate: 2025-01-01\n---\nText");
  const { page, base, errors } = await featurePage(t, site);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const posters = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/rhine/poster-")) posters.push(path);
  });
  if (gate) await page.route(/\/scene\.[^/?]+\.js$/, async route => {
    await gate.promise;
    if (mode === "script") return route.fulfill({ contentType: "text/javascript", body: "throw Error('scene unavailable');" });
    await route.continue();
  });
  await page.addInitScript(({ mode, failDecode }) => {
    localStorage.setItem("rl-settings", JSON.stringify({
      theme: "light", quality: "low", fullEffects: mode === "lite" ? "off" : "on", listView: mode === "lite",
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
    if (failDecode) {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function() {
        if (!this.src.endsWith("poster-dark.webp")) return decode.call(this);
        window.decodeFailed = true;
        return Promise.reject(new Error("test decode failure"));
      };
    }
  }, { mode, failDecode });
  await page.goto(base + (post ? "posts/example/" : ""), { waitUntil: "domcontentloaded" });
  await page.locator("html.js").waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return { page, posters };
}

for (const mode of ["off", "lite", "webgl"]) test(`${mode} poster blends one alternate and reverses in place`, async t => {
  const { page } = await open(t, mode);
  const overlay = page.locator(".rl-poster-overlay");
  await overlay.waitFor();
  if (mode === "lite") assert.equal(await page.locator("html.rl-lite.rl-listview").count(), 1);
  if (mode === "webgl") assert.ok(await page.evaluate(() => window.webglAttempted));
  assert.equal(await overlay.getAttribute("aria-hidden"), "true");
  const stem = "/blog/rhine/poster";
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

for (const mode of ["off", "lite"]) test(mode + " failed alternate decode keeps the last good poster", async t => {
  const { page } = await open(t, mode, { failDecode: true });
  await page.waitForFunction(() => window.decodeFailed);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.changeTheme("dark"));
  await page.locator('html[data-rl-theme="dark"]:not([data-rl-theme-motion])').waitFor();
  assert.equal(await page.locator(".rl-poster-overlay").count(), 0);
  assert.equal(await page.locator("#rl-poster").getAttribute("src"), "/blog/rhine/poster-light.webp");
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

async function assertPaper(page) {
  await page.locator('html[data-rl-kind="post"]:not(.rl-live,.rl-scene-pending)').waitFor();
  assert.equal(await page.locator(".rl-stage-slot").isVisible(), false);
  const sheet = await page.locator("#rl-main").evaluate(el => {
    const style = getComputedStyle(el, "::before");
    return [style.content, style.backgroundImage];
  });
  assert.equal(sheet[0], '""');
  assert.match(sheet[1], /linear-gradient/);
}

async function assertHomePoster(page) {
  assert.deepEqual(await page.locator(".rl-poster").evaluateAll(images =>
    images.map(el => el.dataset.framing)), ["home", "home"]);
  assert.equal(await page.locator("#rl-poster").getAttribute("src"), "/blog/rhine/poster-light.webp");
}

for (const mode of ["lite", "off"]) {
  test(mode + " direct post loads only home posters behind paper", async t => {
    const { page, posters } = await open(t, mode, { post: true });
    await assertPaper(page);
    await page.locator(".rl-poster-overlay").waitFor();
    await assertHomePoster(page);
    assert.ok(posters.every(path => !path.includes("poster-post-")));
  });

  test(mode + " preserves the same home poster through PJAX post and back", async t => {
    const { page, posters } = await open(t, mode);
    await page.locator(".rl-poster-overlay").waitFor();
    const home = await page.locator("#rl-poster").elementHandle();
    await page.evaluate(() => document.querySelector('a[href$="/posts/example/"]').click());
    await assertPaper(page);
    await page.setViewportSize({ width: 760, height: 1024 });
    await assertHomePoster(page);
    await page.goBack();
    await page.locator('html[data-rl-kind="home"]').waitFor();
    await assertHomePoster(page);
    assert.ok(await home.evaluate(el => el === document.querySelector("#rl-poster")));
    assert.ok(posters.every(path => !path.includes("poster-post-")));
  });
}

test("pending post rotates both ways and keeps its disk throughout the live fade", async t => {
  const gate = Promise.withResolvers();
  const { page, posters } = await open(t, "live", { post: true, gate });
  await page.locator('html.rl-scene-pending #rl-poster[data-framing="landscape"]').waitFor();
  for (const [width, height, framing] of [[760, 1024, "portrait"], [1024, 760, "landscape"]]) {
    await page.setViewportSize({ width, height });
    await page.locator(`html.rl-scene-pending #rl-poster[data-framing="${framing}"]`).waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".rl-poster").length === 1);
  }
  await page.evaluate(() => {
    const disk = document.querySelector("#rl-poster");
    document.addEventListener("transitionend", event => {
      if (event.target === disk && event.propertyName === "opacity") window.fadeDuration = event.elapsedTime;
    });
    function sample() {
      const opacity = Number(getComputedStyle(disk).opacity);
      if (disk !== document.querySelector("#rl-poster")) window.replaced = true;
      if (opacity > 0 && opacity < 1) window.blended = true;
      if (opacity > 0) requestAnimationFrame(sample);
    }
    sample();
  });
  gate.resolve();
  await page.locator("html.rl-live.rl-poster-fade:not(.rl-scene-pending) #rl-scene canvas").waitFor({ timeout: 120000 });
  await page.waitForFunction(() => window.fadeDuration);
  assert.deepEqual(await page.evaluate(() => [window.fadeDuration, !!window.blended, !!window.replaced,
    getComputedStyle(document.querySelector("#rl-poster")).opacity]), [.52, true, false, "0"]);
  assert.ok(posters.every(path => path.includes("poster-post-")));
});

for (const mode of ["webgl", "script"]) test(mode + " failure restores the home poster behind post paper", async t => {
  const gate = Promise.withResolvers();
  const { page } = await open(t, mode, { post: true, gate });
  await page.locator('html.rl-scene-pending #rl-poster[data-framing="landscape"]').waitFor();
  gate.resolve();
  await assertPaper(page);
  if (mode === "webgl") assert.ok(await page.evaluate(() => window.webglAttempted));
  await page.locator('#rl-poster[data-framing="home"]').waitFor();
  assert.equal(await page.locator('.rl-poster:not([data-framing="home"])').count(), 0);
  await page.locator(".rl-poster-overlay").waitFor();
  await assertHomePoster(page);
  await page.locator(".rl-brand").click();
  await page.locator('html[data-rl-kind="home"]').waitFor();
  await assertHomePoster(page);
});
