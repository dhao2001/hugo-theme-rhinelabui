import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";
import { waitLive } from "./harness.mjs";

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };

async function cassetteSite(t, { live = "home", ...options } = {}) {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + `\n[params.rhine]\nliveBackground = "${live}"\n[params.rhine.footer]\ncopyright = "Cassette fixture"\n`);
  const paragraphs = "A paragraph of article text to exercise line wrapping and document scrolling.\n\n".repeat(12);
  for (const [slug, layout] of [["default", ""], ["unknown", "rhineLayout: unexpected"]]) {
    await site.put(`content/posts/${slug}.md`, `---
title: Cassette ${slug}
date: 2024-01-01
${layout}
---
## Start

${paragraphs}
## Middle

${paragraphs}
## End

${paragraphs}`);
  }
  await site.put("content/about.md", "---\ntitle: About\n---\nAbout the site.");
  return featurePage(t, site, {}, { viewport: portrait, ...options });
}

async function assertNoBand(page) {
  const gap = await page.evaluate(() => document.querySelector(".rl-reader").getBoundingClientRect().top -
    document.querySelector("#rl-hud-top").getBoundingClientRect().bottom);
  assert.ok(gap >= -1 && gap <= 80, `ordinary header spacing: ${gap}px`);
}

for (const mode of ["no-js", "lite", "off", "failed"]) test(`${mode}: cassette fallback retains article data without a showcase`, async t => {
  const { page, base, errors } = await cassetteSite(t, { js: mode !== "no-js", live: mode === "off" ? "off" : "home" });
  if (mode === "failed") await page.route(/\/scene\.[^/?]+\.js$/, route => route.fulfill({
    contentType: "text/javascript", body: "export default () => { throw Error('WebGL unavailable'); }",
  }));
  await page.addInitScript(mode => localStorage.setItem("rl-settings", JSON.stringify({
    fullEffects: mode === "lite" ? "off" : "on",
  })), mode);
  for (const slug of ["default", "unknown"]) {
    await page.goto(base + `posts/${slug}/`);
    await page.locator(mode === "no-js" ? "html.no-js" : mode === "lite" ? "html.js.rl-lite" : "html.js:not(.rl-live,.rl-scene-pending)").waitFor();
    const reader = page.locator("article.rl-reader[data-rl-path][data-rl-id][data-rl-column][data-rl-row][data-rl-gallery]");
    assert.equal(await reader.getAttribute("data-rl-layout"), "cassette");
    assert.equal(await reader.locator(".rl-prose #middle").count(), 1);
    assert.equal(await page.locator(".rl-caption").isVisible(), false);
    assert.equal(await page.locator(".rl-actions-share").isVisible(), mode !== "no-js");
    const actions = page.locator(".rl-reader-actions [data-rl-action]:visible");
    assert.deepEqual(await actions.evaluateAll(nodes => nodes.map(node => node.dataset.rlAction)),
      mode === "no-js" ? ["top"] : ["save", "top", "share"]);
    await assertNoBand(page);
  }
  assert.deepEqual(errors, []);
});

function luminance(rgb) {
  const [r, g, b] = rgb.match(/\d+/g).map(value => value / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}

// Wait for the paused scene to actually submit the new viewport, not just resize its CSS box.
async function resize(page, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(() => scene.paused && scene.viewportWidth === innerWidth &&
    scene.viewportHeight === innerHeight && !scene.resizePending && !scene.pendingDrawTimer);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function assertComposition(page, theme, stacked) {
  const geometry = await page.evaluate(stacked => {
    const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    const style = selector => getComputedStyle(document.querySelector(selector));
    return {
      theme: document.documentElement.dataset.rlTheme, veil: style("#rl-veil").opacity,
      paper: style(stacked ? ".rl-flow" : "#rl-veil").backgroundColor, slot: box(".rl-stage-slot"), overflow: document.documentElement.scrollWidth > innerWidth, ink: style(".rl-prose p").color,
      reader: box(".rl-reader"), footer: box(".rl-site-footer"), title: box(".rl-reader h1"), toc: box(".rl-toc"),
      top: box("#rl-hud-top").bottom, bottom: box("#rl-hud-bottom").top,
      width: innerWidth, height: innerHeight, card: scene.selectedCardRect().toJSON(),
    };
  }, stacked);
  const { width, height, reader, card, top, bottom, paper, ink, toc } = geometry;
  const label = `${width}×${height} ${theme}: ${JSON.stringify(geometry)}`;
  assert.equal(geometry.footer.left, reader.left, label);
  assert.equal(geometry.footer.width, reader.width, label);
  assert.equal(await page.locator(".rl-caption").isVisible(), !stacked, label);
  assert.equal(await page.locator(".rl-actions-share").isVisible(), true, label);
  assert.equal(await page.locator('[data-rl-action="share"]:visible').count(), stacked ? 1 : 2, label);
  assert.equal(geometry.theme, theme);
  assert.equal(geometry.veil, stacked ? "0" : "1");
  assert.match(paper, stacked ? /^rgb\(/ : /0\.8[56]\)$/);
  const [light, dark] = [luminance(paper), luminance(ink)].sort((a, b) => b - a);
  assert.ok((light + .05) / (dark + .05) >= 7, label);
  assert.equal(geometry.overflow, false, label);
  const right = geometry.slot.right;
  const floor = geometry.slot.bottom;
  assert.ok(Math.abs(right - width * (stacked ? 1 : height <= 599 ? .38 : .44)) < 1, label);
  assert.ok(card.left >= 0 && card.right <= right && card.top >= top && card.bottom <= floor, label);
  assert.ok(Math.max(card.width, card.height) >= .4 * Math.min(right, floor - top), label);
  assert.ok(geometry.title.bottom < bottom, label);
  assert.ok(reader.width <= 780 && toc.left >= reader.left && toc.right <= reader.right + 1 && toc.width > 0, label);
  if (width === portrait.width) assert.ok(reader.top - top > .32 * height && reader.top - top < .48 * height, label);
  return card;
}

async function exposeScene(page, theme) {
  page.setDefaultTimeout(90000);
  await page.addInitScript(theme => localStorage.setItem("rl-settings", JSON.stringify({
    theme, quality: "low", fullEffects: "on", motion: "reduced",
  })), theme);
  // Expose only this page's controller while keeping the shipped scene module intact.
  await page.route(/\/scene\.[^/?]+\.js$/, route => route.fulfill({
    contentType: "text/javascript",
    body: `import mount from ${JSON.stringify(route.request().url() + "?original")};
      export default async (...args) => window.scene = await mount(...args);`,
  }));
}

test("direct live post frames the first detail without displacing its URL fragment", async t => {
  const { page, base, errors } = await cassetteSite(t, { live: "all" });
  await exposeScene(page, "dark");
  await page.goto(base + "posts/default/#middle");
  await waitLive(page);
  await page.waitForFunction(() => document.querySelector('.rl-toc a[href="#middle"].rl-active'));
  const offset = await page.evaluate(() => document.querySelector("#middle").getBoundingClientRect().top -
    document.querySelector("#rl-hud-top").getBoundingClientRect().bottom);
  assert.ok(offset >= -1 && offset < 80, `fragment remains below HUD: ${offset}px`);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await assertComposition(page, "dark", true);
  assert.deepEqual(errors, []);
});

for (const theme of ["dark", "light"]) test(`${theme}: paused detail fits the free area and preserves reading position on rotation`, async t => {
  const { page, base, errors } = await cassetteSite(t);
  await exposeScene(page, theme);
  await page.goto(base);
  await waitLive(page);
  const post = base + "posts/unknown/";
  await page.evaluate(url => Rhine.navigate(url), post);
  await page.waitForFunction(() => scene.mode === "detail" && scene.paused);
  for (const [width, height] of [[1920, 1080], [2560, 1080], [3440, 1440], [1280, 1024], [1099, 800], [1100, 800], [1024, 1366], [739, 390], [740, 390], [1024, 768], [1024, 1000], [360, 780], [430, 932], [844, 390]]) {
    await resize(page, { width, height });
    await assertComposition(page, theme, width < 1100 && !(width >= 740 && height <= 599));
  }
  await resize(page, portrait);
  const card = await assertComposition(page, theme, true);
  assert.ok(await page.evaluate(() => {
    const previous = scene.showcase;
    scene.setLayout({ kind: "post", articleLayout: "cassette", showcase: { ...previous, left: previous.left + .4 } });
    return scene.showcase === previous;
  }), "subpixel jitter is ignored");
  const canvas = await page.locator("#rl-scene canvas").elementHandle();
  await page.locator("#middle").evaluate(el => el.scrollIntoView({ behavior: "instant" }));
  await page.locator('.rl-toc a[href="#middle"][aria-current="location"]').waitFor({ state: "attached" });
  assert.ok(await page.evaluate(() => scrollY > innerHeight && document.querySelector(".rl-reader").getBoundingClientRect().top < 0));
  assert.deepEqual(await page.evaluate(() => scene.selectedCardRect().toJSON()), card);
  for (const viewport of [landscape, portrait]) {
    await resize(page, viewport);
    assert.equal(page.url(), post);
    assert.ok(await canvas.evaluate(el => el === document.querySelector("#rl-scene canvas")));
    assert.ok(await page.evaluate(() => scene.options.index.records[scene.selectedSlot].id === document.querySelector(".rl-reader").dataset.rlId));
    const offset = await page.evaluate(() => document.querySelector("#middle").getBoundingClientRect().top -
      document.querySelector("#rl-hud-top").getBoundingClientRect().bottom);
    assert.ok(offset >= -1 && offset < 80, `heading remains below HUD: ${offset}px`);
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await assertComposition(page, theme, true);
  const saved = await page.evaluate(() => {
    document.querySelector("#middle").scrollIntoView({ behavior: "instant" });
    return scrollY;
  });
  await page.evaluate(url => Rhine.navigate(url), base + "about/");
  await page.locator("html.rl-live .rl-reader--page").waitFor();
  await assertNoBand(page);
  await page.goBack();
  await page.locator("html[data-rl-kind=post]:not(.rl-swapping) .rl-reader").waitFor();
  assert.equal(await page.evaluate(() => scrollY), saved);
  assert.deepEqual(errors, []);
});
