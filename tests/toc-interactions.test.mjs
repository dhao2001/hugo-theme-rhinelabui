import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

const prose = "Long enough to scroll to each heading. ".repeat(100);
async function fixture(t, js = true) {
  const site = await featureSite(t);
  await site.put("content/posts/tabs.md", [
    "---\ntitle: Tabs\n---", "## First", prose, "### Chapter {#中文}", prose,
    "## Second", prose, "### Hidden", prose, "## Leaf", prose,
    "## " + "Long ".repeat(25) + "{#long}", prose,
  ].join("\n\n"));
  await site.put("content/posts/leaf.md", "---\ntitle: Leaf\n---\n## Only\n\n## Parent\n\n### Child\n\n" + prose);
  const result = await featurePage(t, site, {}, { js, viewport: { width: 390, height: 844 } });
  if (js) await result.page.addInitScript(() => localStorage.setItem("rl-settings",
    JSON.stringify({ fullEffects: "off", motion: "reduced" })));
  return result;
}

test("parent opens without moving or navigating, open parent and descendants jump", async t => {
  const { page, base } = await fixture(t);
  await page.goto(base + "posts/tabs/");
  const roots = page.locator(".rl-toc-strip a");
  await roots.first().waitFor();
  assert.equal(await roots.first().getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator(".rl-toc a").count(), 6);
  const before = await page.evaluate(() => [scrollY, history.length, location.href]);
  await roots.nth(1).click();
  assert.deepEqual(await page.evaluate(() => [scrollY, history.length, location.href]), before);
  assert.equal(await roots.first().getAttribute("aria-expanded"), "false");
  await page.locator('.rl-toc-panel a[href="#hidden"]').click();
  await page.waitForURL("**/#hidden");
  await page.locator('.rl-toc-panel [aria-current="location"][href="#hidden"]').waitFor();
  await roots.nth(1).click();
  await page.waitForURL("**/#second");
  await roots.nth(2).click();
  assert.ok(page.url().endsWith("#second"));
  assert.equal(await page.locator(".rl-toc-panel:visible").count(), 0);
  await roots.nth(2).click();
  await page.waitForURL("**/#leaf");
});

test("keyboard scrolls an overflowing strip and a first leaf has no empty panel", async t => {
  const { page, base } = await fixture(t);
  await page.goto(base + "posts/tabs/");
  const first = page.locator(".rl-toc-strip a").first();
  const strip = page.locator(".rl-toc-strip[data-overflow-right]");
  await strip.waitFor();
  assert.equal(await strip.evaluate(e => e.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, cancelable: true }))), false);
  await page.locator(".rl-toc-strip[data-overflow-left]").waitFor();
  await first.focus();
  const y = await page.evaluate(() => scrollY);
  await first.press("End");
  assert.equal(await page.evaluate(() => document.activeElement.hash), "#long");
  assert.ok(await page.locator(".rl-toc-strip").evaluate(e => e.scrollLeft > 0));
  assert.equal(await page.evaluate(() => scrollY), y);
  await page.goto(base + "posts/leaf/");
  await page.locator(".rl-toc-strip").waitFor();
  assert.equal(await page.locator(".rl-toc-strip").evaluate(e => e.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, cancelable: true }))), true);
  assert.equal(await page.locator(".rl-toc-panel:visible").count(), 0);
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test("no script exposes every anchor in prose order", async t => {
  const { page, base } = await fixture(t, false);
  await page.goto(base + "posts/tabs/");
  assert.deepEqual(await page.locator(".rl-toc a:visible").evaluateAll(links =>
    links.map(link => decodeURIComponent(link.hash.slice(1)))), ["first", "中文", "second", "hidden", "leaf", "long"]);
});

test("direct and PJAX fragments align after layout shifts until the reader takes control", async t => {
  const { page, base } = await fixture(t);
  const aligned = id => page.waitForFunction(id => Math.abs(document.getElementById(id).getBoundingClientRect().top -
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)) < 2, id);
  await page.goto(base + "posts/tabs/#中文");
  await aligned("中文");
  await page.evaluate(url => Rhine.navigate(url), base + "posts/leaf/");
  await page.evaluate(url => Rhine.navigate(url), base + "posts/tabs/#hidden");
  await aligned("hidden");
  await page.locator(".rl-toc-strip .rl-current-group").waitFor();
  await page.locator(".rl-reader-head").evaluate(e => e.style.paddingBottom = "120px");
  await aligned("hidden");
  await page.keyboard.press("Home");
  await page.waitForFunction(() => scrollY === 0);
  await page.locator(".rl-reader-head").evaluate(e => e.style.paddingBottom = "10px");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/leaf/#missing");
  assert.equal(await page.evaluate(() => scrollY), 0);
});
