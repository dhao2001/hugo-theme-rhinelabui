import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

test("persisted first paint, auto and cross-tab updates preserve overrides and cancel cleanly", async t => {
  const site = await featureSite(t);
  await site.put("content/posts/example.md", "---\ntitle: Example\ndate: 2025-01-01\n---\nExample");
  const { page, base, errors } = await featurePage(t, site);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("rl-settings", JSON.stringify({ theme: "light", motion: "full" }));
    window.changes = [];
    document.addEventListener("rl:themechange", e => changes.push(e.detail.theme));
    window.starts = 0;
    new MutationObserver(records => {
      starts += records.filter(r => r.oldValue === null).length;
    }).observe(document, { subtree: true, attributeFilter: ["data-rl-theme-motion"], attributeOldValue: true });
  });
  await page.goto(base + "posts/example/");
  await page.locator("html.js[data-rl-theme=light]").waitFor();
  await page.addStyleTag({ content: ":root { --rl-accent: red; --rl-accent-rgb: 255,0,0; }" });
  const peer = await page.context().newPage();
  await peer.goto(base + "posts/example/");
  const update = values => peer.evaluate(values => {
    localStorage.setItem("rl-settings", JSON.stringify({ theme: "auto", motion: "full", ...values }));
  }, values);
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--rl-user", "keep");
    window.now = performance.now();
    performance.now = () => window.now;
    window.snapshot = () => {
      const s = getComputedStyle(root);
      return [root.dataset.rlTheme, starts, changes, s.getPropertyValue("--rl-accent").trim(),
        s.getPropertyValue("--rl-accent-rgb").trim(), root.style.getPropertyValue("--rl-user"),
        [...root.style].filter(k => k.startsWith("--rl-motion-")).length];
    };
    window.addEventListener("storage", () => window.synced = true);
  });
  await update({ quality: "low", listView: true });
  await page.waitForFunction(() => window.synced);
  assert.deepEqual(await page.evaluate(() => snapshot()), ["light", 0, [], "red", "255,0,0", "keep", 0]);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => changes.length === 1);
  await page.evaluate(() => { window.now += 425; });
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--rl-motion-ink-rgb") === "116,119,114");
  assert.deepEqual(await page.evaluate(() => snapshot()), ["dark", 1, ["dark"], "red", "255,0,0", "keep", 11]);
  assert.deepEqual(await page.evaluate(() => {
    const reader = getComputedStyle(document.querySelector(".rl-reader"));
    return [reader.backgroundColor, reader.getPropertyValue("--rl-paper-rgb").trim(), reader.color, reader.textShadow !== "none"];
  }), ["rgba(0, 0, 0, 0)", "126,127,126", "rgb(152, 150, 143)", true]);
  await page.evaluate(() => { window.now += 425; });
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-rl-theme-motion"));
  assert.deepEqual(await page.evaluate(() => snapshot()), ["dark", 1, ["dark"], "red", "255,0,0", "keep", 0]);
  await update({ theme: "light" });
  await page.waitForFunction(() => changes.length === 2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-rl-theme-motion"));
  await update({ theme: "dark" });
  await page.waitForFunction(() => changes.length === 3);
  assert.deepEqual(await page.evaluate(() => snapshot()), ["dark", 2, ["dark", "light", "dark"], "red", "255,0,0", "keep", 0]);
  assert.deepEqual(errors, []);
});

test("live home starts scene and list palette before feature listeners without fetching a second poster", async t => {
  const site = await featureSite(t);
  await site.put("content/posts/example.md", "---\ntitle: Example\ndate: 2025-01-01\n---\nExample");
  const { page, base, errors } = await featurePage(t, site);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route(/\/scene\.[^/?]+\.js$/, route => route.fulfill({
    contentType: "text/javascript",
    body: `export default () => ({
      getQuality: () => ({ level: "low" }), on() {}, setMode: async () => true,
      waitUntilReady() {}, setLayout() {}, resume() {}, select() {}, setQuality() {},
      setFrameRateCap() {}, setTransmission() {}, setAntialias() {},
      setReducedMotion(value) { window.calls.push(["motion", value]); },
      setTheme(...args) { window.calls.push(["scene", ...args]); },
    })`,
  }));
  const posters = [];
  page.on("request", request => {
    if (request.url().includes("/poster-")) posters.push(request.url());
  });
  await page.addInitScript(() => {
    window.calls = [];
    localStorage.setItem("rl-settings", JSON.stringify({ theme: "dark", listView: true }));
  });
  await page.goto(base);
  await page.locator("html.rl-live.rl-listview").waitFor();
  const calls = await page.evaluate(() => {
    window.calls.length = 0;
    document.addEventListener("rl:themechange", e => {
      calls.push(["event", e.detail.theme, document.documentElement.hasAttribute("data-rl-theme-motion")]);
    });
    const apply = values => {
      localStorage.setItem("rl-settings", JSON.stringify({ listView: true, ...values }));
      window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
    };
    apply({ theme: "light" });
    apply({ theme: "light", quality: "low", fps: 30 });
    apply({ theme: "dark", motion: "reduced" });
    return window.calls;
  });
  assert.deepEqual(calls, [
    ["scene", false, false], ["event", "light", true],
    ["motion", true], ["scene", true, true], ["event", "dark", false],
  ]);
  assert.equal(await page.locator("#rl-poster").getAttribute("srcset"), "/blog/rhine/poster-dark.webp 1920w, /blog/rhine/poster-dark-4k.webp 3840w");
  assert.deepEqual(posters, [base + "rhine/poster-dark.webp"]);
  assert.deepEqual(errors, []);
});
