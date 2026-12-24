import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, waitLive } from "./harness.mjs";
import { pauseBootClock, bootFixture, BOOT_TIMING } from "./boot-harness.mjs";

const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const sceneResource = url => /\/scene[^/]*\.js(?:\?|$)|\.glb(?:\?|$)/.test(url);
let fixture, browser, server;
before(async () => {
  fixture = await startFixture();
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

async function open({ device = phone, preferences = {}, boot = true, config = {} } = {}) {
  const context = await browser.newContext(device);
  await context.addInitScript(({ preferences, boot }) => {
    if (!localStorage.getItem("rl-settings")) localStorage.setItem("rl-settings", JSON.stringify({ quality: "low", ...preferences }));
    if (!boot) sessionStorage.setItem("rl-booted", "1");
  }, { preferences, boot });
  if (Object.keys(config).length) await context.route("**/*", async route => {
    if (!route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(/(<script[^>]*id="rl-config"[^>]*>)([\s\S]*?)(<\/script>)/,
      (_, start, json, end) => start + JSON.stringify({ ...JSON.parse(json), ...config }) + end);
    await route.fulfill({ response, body });
  });
  const page = await context.newPage();
  const requests = [], errors = [];
  page.on("request", request => { if (sceneResource(request.url())) requests.push(request.url()); });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  return { context, page, requests, errors };
}
const bootDone = page => page.waitForFunction(() => sessionStorage.getItem("rl-booted") === "1" && !document.documentElement.classList.contains("rl-booting"));

test("phone first visit completes logo-only boot, keeps HUD on poster and never downloads 3D across PJAX or replays", async () => {
  const { context, page, requests, errors } = await open();
  try {
    await page.goto(server.origin);
    await bootDone(page);
    const duration = await page.evaluate(() => {
      const start = performance.getEntriesByName("rl:boot start")[0].startTime;
      return performance.getEntriesByName("rl:boot done")[0].startTime - start;
    });
    assert.ok(duration >= 2000 && duration <= 3500, `logo-only boot took ${duration.toFixed(0)} ms`);
    assert.equal(await page.locator("html.rl-lite:not(.rl-live)").count(), 1);
    assert.ok(await page.locator(".rl-fallback").isVisible());
    assert.equal(await page.locator(".rl-archive-hud").isVisible(), false);
    await page.locator(".rl-list-toggle").click();
    assert.ok(await page.locator(".rl-archive-hud").isVisible());
    await page.locator(".rl-fallback").waitFor({ state: "hidden" });
    assert.ok(await page.locator("#rl-poster").isVisible());
    await page.locator('[data-rl-action="settings"]').click();
    assert.equal(await page.locator('select[name="fullEffects"]').inputValue(), "auto");
    for (const name of ["quality", "fps", "transmission", "antialias"]) {
      assert.ok(await page.locator(`select[name="${name}"]`).isDisabled(), name);
    }
    assert.doesNotMatch(await page.locator('select[name="quality"] option[value="auto"]').textContent(), /·/);
    assert.doesNotMatch(await page.locator('select[name="transmission"] option[value="auto"]').textContent(), /·/);
    await page.keyboard.press("Escape");
    await page.locator(".rl-terminal-modal").waitFor({ state: "detached" });
    const documentMarker = await page.evaluate(() => window.mobileDocument = Math.random());
    await page.locator('.rl-read-file[data-rl-action="open"]').click();
    await page.locator("article.rl-reader").waitFor();
    assert.equal(await page.evaluate(() => window.mobileDocument), documentMarker, "article uses PJAX");
    await page.goBack();
    await page.locator(".rl-archive-hud").waitFor();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.locator('[data-rl-action="reinit"]').click();
    await page.locator('#rl-boot[data-running="true"]').waitFor();
    await page.keyboard.press("Enter");
    await bootDone(page);
    await page.locator('[data-rl-action="settings"]').click();
    await page.locator('[data-rl-action="replay"]').click();
    await page.locator('#rl-boot[data-running="true"]').waitFor();
    await page.keyboard.press("Escape");
    await bootDone(page);
    assert.equal(await page.locator("html.rl-lite:not(.rl-live)").count(), 1);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("phone fullEffects on restores real scene and enabled 3D controls", async () => {
  const { context, page, requests, errors } = await open({ preferences: { fullEffects: "on" } });
  try {
    await page.goto(server.origin);
    await page.locator(".rl-boot-skip").click();
    await waitLive(page);
    await bootDone(page);
    assert.equal(await page.locator("html.rl-lite").count(), 0);
    assert.ok(requests.some(url => /\/scene[^/]*\.js/.test(url)));
    assert.ok(requests.some(url => /\.glb/.test(url)));
    assert.ok(await page.locator(".rl-fallback").isVisible(), "full effects does not change the phone's default view");
    assert.equal(await page.locator(".rl-archive-hud").isVisible(), false);
    assert.equal(await page.locator(".rl-view-label").textContent(), "CARD VIEW");
    await page.locator('[data-rl-action="settings"]').click();
    assert.equal(await page.locator('select[name="fullEffects"]').inputValue(), "on");
    for (const name of ["quality", "fps", "transmission", "antialias"]) assert.equal(await page.locator(`select[name="${name}"]`).isDisabled(), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("fullEffects change persists, reloads, clears session marker and starts boot again", async () => {
  const { context, page, requests, errors } = await open();
  try {
    await page.goto(server.origin);
    await bootDone(page);
    await page.locator('[data-rl-action="settings"]').click();
    await Promise.all([
      page.waitForEvent("domcontentloaded"),
      page.locator('select[name="fullEffects"]').selectOption("off"),
    ]);
    await page.locator('#rl-boot[data-running="true"]').waitFor();
    assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type), "reload");
    assert.equal(await page.evaluate(() => sessionStorage.getItem("rl-booted")), null);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).fullEffects), "off");
    await bootDone(page);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("iPad touch screen keeps full effects", async () => {
  const { context, page, errors } = await open({ boot: false,
    device: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true } });
  try {
    await page.goto(server.origin);
    await waitLive(page);
    assert.equal(await page.locator("html.rl-lite").count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const { name, device, config, preferences, lite } of [
  { name: "narrow fine-pointer desktop stays full", device: { viewport: phone.viewport, hasTouch: false }, lite: false },
  { name: "touch viewport does not override tablet screen", device: { ...phone, screen: { width: 820, height: 1180 } }, lite: false },
  { name: "landscape phone uses screen short edge", device: { ...phone, viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 } }, lite: true },
  { name: "site off enables lite on desktop", device: { viewport: { width: 960, height: 600 } }, config: { fullEffects: "off" }, lite: true },
  { name: "site on disables phone lite", config: { fullEffects: "on" }, lite: false },
  { name: "visitor auto overrides site on", config: { fullEffects: "on" }, preferences: { fullEffects: "auto" }, lite: true },
]) test(name, async () => {
  const session = await open({ device, preferences, config: { liveBackground: "off", ...config }, boot: false });
  try {
    await session.page.goto(server.origin);
    await session.page.waitForFunction(() => document.documentElement.classList.contains("js"));
    assert.equal(await session.page.locator("html.rl-lite").count(), lite ? 1 : 0);
    assert.deepEqual(session.requests, []);
    assert.deepEqual(session.errors, []);
  } finally { await session.context.close(); }
});

test("compact classification is fixed at startup, and lite guards direct article/all-background navigation", async () => {
  const { context, page, requests, errors } = await open({ config: { liveBackground: "all" } });
  try {
    await page.route("https://player.bilibili.com/**", route => route.fulfill({ contentType: "text/html", body: "" }));
    const index = await (await context.request.get(server.origin + "/archive.json")).json();
    await page.goto(server.origin + index.records[0].url);
    await page.locator("article.rl-reader").waitFor();
    await page.locator("html.rl-lite").waitFor();
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.evaluate(() => {
      localStorage.setItem("rl-settings", JSON.stringify({ quality: "low", theme: "light" }));
      window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await page.locator("html.rl-lite").count(), 1);
    assert.equal(await page.locator("html.rl-lite:not(.rl-live)").count(), 1);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("phone defaults to list, updates target button and settings, preserves card preference and restores PJAX labels", async () => {
  const { context, page, requests, errors } = await open({ boot: false });
  try {
    await page.goto(server.origin);
    const toggle = page.locator(".rl-list-toggle");
    assert.ok(await page.locator(".rl-fallback").isVisible());
    assert.equal(await page.locator(".rl-archive-hud").isVisible(), false);
    assert.equal(await page.locator(".rl-view-label").textContent(), "CARD VIEW");
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    assert.equal(await toggle.getAttribute("aria-label"), "卡片视图");
    await page.locator(".rl-fallback a.rl-record").first().click();
    await page.locator("article.rl-reader").waitFor();
    await page.goBack();
    await page.locator("html[data-rl-kind=home]").waitFor();
    await page.waitForFunction(() => document.querySelector(".rl-view-label")?.textContent === "CARD VIEW");
    await page.locator('[data-rl-action="settings"]').click();
    assert.ok(await page.locator('input[name="listView"]').isChecked());
    await page.keyboard.press("Escape");
    await page.locator(".rl-terminal-modal").waitFor({ state: "detached" });
    await toggle.click();
    assert.ok(await page.locator(".rl-archive-hud").isVisible());
    await page.locator(".rl-fallback").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".rl-view-label").textContent(), "LIST VIEW");
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    assert.equal(await toggle.getAttribute("aria-label"), "列表视图");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).listView), false);
    await page.reload();
    await page.locator("html.js").waitFor();
    assert.ok(await page.locator(".rl-archive-hud").isVisible());
    assert.equal(await page.locator(".rl-view-label").textContent(), "LIST VIEW");
    await page.locator('[data-rl-action="settings"]').click();
    const checkbox = page.locator('input[name="listView"]');
    assert.equal(await checkbox.isChecked(), false);
    await checkbox.check();
    assert.equal(await page.locator(".rl-view-label").textContent(), "CARD VIEW");
    await page.evaluate(() => {
      const values = JSON.parse(localStorage.getItem("rl-settings"));
      values.listView = false;
      localStorage.setItem("rl-settings", JSON.stringify(values));
      window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
    });
    assert.equal(await checkbox.isChecked(), false, "settings refresh uses the effective preference");
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("desktop defaults to card and L toggles target labels and visible views", async () => {
  const { context, page, errors } = await open({ boot: false,
    device: { viewport: { width: 960, height: 600 } } });
  try {
    await page.goto(server.origin);
    await waitLive(page);
    assert.ok(await page.locator(".rl-archive-hud").isVisible());
    assert.equal(await page.locator(".rl-fallback").isVisible(), false);
    assert.equal(await page.locator(".rl-view-label").textContent(), "LIST VIEW");
    await page.keyboard.press("l");
    assert.ok(await page.locator(".rl-fallback").isVisible());
    await page.locator(".rl-archive-hud").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".rl-view-label").textContent(), "CARD VIEW");
    assert.equal(await page.locator(".rl-list-toggle").getAttribute("aria-pressed"), "true");
    await page.keyboard.press("l");
    assert.ok(await page.locator(".rl-archive-hud").isVisible());
    await page.locator(".rl-fallback").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".rl-view-label").textContent(), "LIST VIEW");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("phone startup keeps list visible and never flashes card HUD across shell mutations and twelve frames", async () => {
  const { context, page, errors } = await open({ boot: false });
  await context.addInitScript(() => {
    window.mobileViewSamples = [];
    let frames = 0;
    const sample = source => {
      if (!document.documentElement.classList.contains("js")) return;
      const hud = document.querySelector(".rl-archive-hud");
      const fallback = document.querySelector(".rl-fallback");
      if (!hud || !fallback) return;
      window.mobileViewSamples.push({ source, listView: document.documentElement.classList.contains("rl-listview"),
        hud: getComputedStyle(hud).display, fallback: getComputedStyle(fallback).display });
    };
    const observer = new MutationObserver(() => sample("mutation"));
    observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    const frame = () => {
      sample("frame");
      if (document.documentElement.classList.contains("js")) frames++;
      if (frames < 12) requestAnimationFrame(frame);
      else observer.disconnect();
    };
    requestAnimationFrame(frame);
  });
  try {
    await page.goto(server.origin);
    await page.waitForFunction(() => window.mobileViewSamples?.filter(sample => sample.source === "frame").length >= 12);
    const samples = await page.evaluate(() => window.mobileViewSamples);
    assert.ok(samples.some(sample => sample.source === "mutation"), "observe shell class installation");
    assert.ok(samples.every(sample => sample.listView && sample.hud === "none" && sample.fallback !== "none"),
      JSON.stringify(samples));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("logo-only holds the last pure-logo frame at the entry gate, then fades without corner-brand ink or preparation", async () => {
  const page = await browser.newPage();
  try {
    await pauseBootClock(page);
    await bootFixture(page, { logoOnly: true, manual: false });
    assert.equal(await page.locator("#rl-boot").getAttribute("data-logo-only"), "true");
    const heldFrame = BOOT_TIMING.logoFrames - 1;
    const brandBoundary = await page.evaluate(() => {
      const { bootMotion, BOOT_TIMING: timing } = window.bootTest;
      return [timing.logoFrames - 1, timing.logoFrames - .5, timing.logoFrames]
        .map(frame => bootMotion(frame / timing.fps, "JOYCE MOORE", "RHINE·LAB").brand[0].opacity);
    });
    assert.equal(brandBoundary[0], 0);
    assert.ok(brandBoundary[1] > 0, "corner-brand ink appears before splitStart");
    assert.equal(brandBoundary[2], .4);
    await page.clock.runFor(1950);
    assert.equal(await page.evaluate(() => window.bootState.entries), 0);
    await page.clock.runFor(100);
    assert.equal(await page.evaluate(() => window.bootState.entries), 1);
    assert.equal(await page.locator("#rl-boot").getAttribute("data-boot-frame"), String(heldFrame));
    assert.ok(await page.locator(".rl-boot-brand > *").evaluateAll(lines => lines.every(line => Number(line.style.opacity) === 0)));
    await page.clock.runFor(5000);
    assert.equal(await page.locator(".rl-boot-auth-line").count(), 1);
    assert.equal(await page.locator(".rl-boot-auth-line").evaluate(line => line.checkVisibility({ opacityProperty: true })), false);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 0);
    assert.equal(await page.locator("#rl-boot").getAttribute("data-boot-frame"), String(heldFrame));
    await page.evaluate(() => window.bootState.release());
    await page.clock.runFor(BOOT_TIMING.fadeSeconds * 500);
    assert.ok(Number(await page.locator("#rl-boot").evaluate(host => host.style.opacity)) < 1);
    assert.ok(await page.locator("#rl-boot > *").count());
    assert.ok(await page.locator(".rl-boot-brand > *").evaluateAll(lines => lines.every(line => Number(line.style.opacity) === 0)));
    await page.clock.runFor(BOOT_TIMING.fadeSeconds * 500 + 50);
    assert.equal(await page.locator("#rl-boot > *").count(), 0);
    assert.equal(await page.locator("#rl-boot").getAttribute("data-logo-only"), null);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 0);
  } finally { await page.close(); }
});

for (const path of ["button", "Escape", "reduced", "cancel"]) test(`logo-only ${path} never prepares 3D and preserves entry gate semantics`, async () => {
  const page = await browser.newPage();
  try {
    await page.clock.install();
    await bootFixture(page, { logoOnly: true, manual: false, reducedMotion: path === "reduced" });
    if (path === "button") await page.locator(".rl-boot-skip").click();
    else if (path === "reduced") await page.clock.runFor(BOOT_TIMING.reducedHoldSeconds * 1000 + 50);
    else if (path === "cancel") await page.evaluate(() => window.bootState.handle.cancel());
    else await page.keyboard.press(path);
    assert.equal(await page.evaluate(() => window.bootState.entries), path === "cancel" ? 0 : 1);
    const held = await page.locator("#rl-boot").getAttribute("data-boot-frame");
    await page.clock.runFor(3000);
    assert.equal(await page.locator("#rl-boot").getAttribute("data-boot-frame"), held);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 0);
    await page.evaluate(() => window.bootState.release());
    await page.clock.runFor(BOOT_TIMING.fadeSeconds * 1000 + 50);
    assert.equal(await page.locator("#rl-boot > *").count(), 0);
    assert.equal(await page.locator("#rl-boot").getAttribute("data-logo-only"), null);
    assert.equal(await page.evaluate(() => window.bootState.prepares), 0);
  } finally { await page.close(); }
});
