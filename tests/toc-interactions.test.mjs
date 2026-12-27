import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

const prose = "Long enough to scroll to each heading. ".repeat(100);
async function fixture(t, js = true) {
  const site = await featureSite(t);
  await site.put("content/posts/outline.md", [
    "---\ntitle: Outline\n---", "## First", prose, "### Chapter {#中文}", prose,
    "## Second", prose, "### Hidden", prose, "## Leaf", prose,
    "## " + "Long ".repeat(25) + "{#long}", prose,
  ].join("\n\n"));
  await site.put("content/posts/leaf.md", "---\ntitle: Leaf\n---\n## Only\n\n## Parent\n\n### Child\n\n" + prose);
  const result = await featurePage(t, site, {}, { js, viewport: { width: 390, height: 844 } });
  if (js) await result.page.addInitScript(() => localStorage.setItem("rl-settings",
    JSON.stringify({ fullEffects: "off", motion: "reduced" })));
  return result;
}

test("manifest parents and leaves navigate on the first click", async t => {
  const { page, base } = await fixture(t);
  await page.goto(base + "posts/outline/");
  for (const id of ["second", "hidden", "leaf"]) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator(`.rl-toc a[href="#${id}"]`).click();
    await page.waitForURL("**/#" + id);
    await page.locator(`.rl-toc [aria-current="location"][href="#${id}"]`).waitFor();
  }
});

test("smooth TOC jumps travel directly from the current scroll offset and re-scroll on same hash", async t => {
  const { page, base } = await fixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("rl-settings",
    JSON.stringify({ fullEffects: "off", motion: "full" })));
  await page.goto(base + "posts/outline/");
  await page.locator("#second").evaluate(el => el.scrollIntoView({ behavior: "instant" }));
  const start = await page.evaluate(() => {
    window.__minY = scrollY;
    window.addEventListener("scroll", () => { if (scrollY < window.__minY) window.__minY = scrollY; }, { passive: true });
    return scrollY;
  });
  assert.ok(start > 400, `started mid-article at ${start}`);
  const dock = page.locator("#rl-main > .rl-toc-dock[data-visible]");
  await dock.hover();
  const drawer = dock.locator(".rl-toc-drawer");
  await drawer.waitFor();
  await drawer.locator('a[href="#long"]').click();
  await page.waitForFunction(() => document.querySelector('.rl-toc-drawer a[href="#long"]')?.getAttribute("aria-current") === "location");
  const minY = await page.evaluate(() => window.__minY);
  assert.ok(minY >= start - 2, `scroll never jumped back to top (start=${start}, min=${minY})`);
  // Scroll away manually, then click the exact same #long link again.
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "instant" }));
  await page.waitForFunction(() => scrollY < 400);
  await drawer.locator('a[href="#long"]').click();
  await page.waitForFunction(s => scrollY > s + 200, start);
});

test("folding the manifest at the top hands navigation to the dock", async t => {
  const { page, base } = await fixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + "posts/outline/");
  const head = page.locator(".rl-toc-head");
  const visible = page.locator("#rl-main > .rl-toc-dock[data-visible]");
  await head.click();
  await visible.waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0);
  await head.click();
  await visible.waitFor({ state: "detached" });
  assert.equal(await page.locator(".rl-toc a:visible").count(), 6);
});

test("rail tracks scrolling, stays open during jumps and consumes Escape", async t => {
  const { page, base } = await fixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + "posts/outline/");
  const dock = page.locator("#rl-main > .rl-toc-dock[data-visible]");
  const drawer = dock.locator(".rl-toc-drawer");
  const rail = dock.locator(".rl-toc-rail");
  for (const [id, index] of [["中文", "02"], ["second", "03"]]) {
    await page.locator("#" + id).evaluate(el => el.scrollIntoView());
    await rail.locator(`[data-active][data-index="${index}"]`).waitFor();
    assert.equal(await dock.locator(".rl-toc-progress").textContent(), index + " / 06");
  }
  await dock.hover();
  await drawer.locator('a[href="#leaf"]').click();
  await page.waitForURL("**/#leaf");
  await drawer.locator('a[href="#leaf"][aria-current="location"]').waitFor();
  await page.mouse.move(20, 300);
  await drawer.waitFor({ state: "hidden" });
  await dock.hover();
  await drawer.waitFor();
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  await page.mouse.move(20, 300);
  await page.evaluate(() => scrollTo(0, 0));
  await dock.waitFor({ state: "detached" });
  assert.equal(page.url(), base + "posts/outline/#leaf");
});

test("compact sheet closes on jumps, outside clicks and close button", async t => {
  const { page, base } = await fixture(t);
  await page.goto(base + "posts/outline/#second");
  const trigger = page.locator(".rl-toc-dock[data-visible] .rl-toc-trigger");
  const drawer = page.locator(".rl-toc-drawer");
  await trigger.waitFor();
  assert.equal(await trigger.textContent(), "03 / 06");
  await trigger.click();
  await drawer.locator('a[href="#leaf"]').click();
  await page.waitForURL("**/#leaf");
  await drawer.waitFor({ state: "hidden" });
  await trigger.click();
  await drawer.waitFor();
  await page.mouse.click(10, 300);
  await drawer.waitFor({ state: "hidden" });
  await trigger.click();
  await drawer.locator(".rl-toc-close").click();
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  await page.locator(".rl-reader-actions").evaluate(el => el.scrollIntoView({ block: "end" }));
  await trigger.waitFor({ state: "hidden" });
});

test("keyboard opening a long standalone outline reveals the current link without moving the page", async t => {
  const site = await featureSite(t);
  await site.put("content/manual.md", ["---\ntitle: Manual\n---",
    ...Array.from({ length: 50 }, (_, i) => "## Section " + i), prose].join("\n\n"));
  const { page, base } = await featurePage(t, site, {}, { viewport: { width: 1440, height: 900 } });
  await page.goto(base + "manual/#section-49");
  await page.locator(".rl-reader--page .rl-toc-fold[open]").waitFor();
  await page.locator('.rl-toc-rail [data-active][data-index="50"]').waitFor();
  const y = await page.evaluate(() => scrollY);
  await page.locator(".rl-toc-rail").focus();
  const nav = page.locator(".rl-toc-drawer nav");
  await nav.waitFor();
  assert.ok(await nav.evaluate(el => {
    const link = el.querySelector(".rl-active").getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return el.scrollTop > 0 && link.top >= box.top && link.bottom <= box.bottom + 1;
  }));
  assert.equal(await page.evaluate(() => scrollY), y);
  assert.equal(await page.locator("#TableOfContents").count(), 1);
  await page.keyboard.press("Escape");
  await nav.waitFor({ state: "hidden" });
});

test("no script exposes every anchor in prose order", async t => {
  const { page, base } = await fixture(t, false);
  await page.goto(base + "posts/outline/");
  assert.deepEqual(await page.locator(".rl-toc a:visible").evaluateAll(links =>
    links.map(link => decodeURIComponent(link.hash.slice(1)))), ["first", "中文", "second", "hidden", "leaf", "long"]);
});

test("direct and PJAX fragments align after layout shifts until the reader takes control", async t => {
  const { page, base } = await fixture(t);
  const aligned = id => page.waitForFunction(id => Math.abs(document.getElementById(id).getBoundingClientRect().top -
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)) < 2, id);
  await page.goto(base + "posts/outline/#中文");
  await aligned("中文");
  await page.evaluate(url => Rhine.navigate(url), base + "posts/leaf/");
  await page.evaluate(url => Rhine.navigate(url), base + "posts/outline/#hidden");
  await aligned("hidden");
  await page.locator(".rl-toc a.rl-active[href='#hidden']").waitFor();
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
