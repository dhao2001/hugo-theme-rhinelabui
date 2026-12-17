import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";
import { waitLive } from "./harness.mjs";

test("post metadata, share fallbacks, storage synchronization and hash-free TOP under a subpath", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n');
  await site.put("content/posts/example.md", `---
title: Example
date: 2025-12-01
lastmod: 2025-12-05
categories: [Posts]
tags: [One, Two]
clearance: LEVEL 2
readingTime: false
wordCount: true
---
## Heading

${"Article text.\n\n".repeat(50)}`);
  await site.put("content/posts/other.md", `---
title: Other
date: 2025-11-01
categories: [Science]
readingTime: true
wordCount: false
---
Body`);
  const { page, base, errors } = await featurePage(t, site, {}, { viewport: { width: 1280, height: 800 } });
  const url = base + "posts/example/?from=nav";
  await page.goto(url + "#heading");
  const save = page.locator('[data-rl-action="save"]');
  assert.equal(await page.locator(".rl-reader-eyebrow").innerText(), "FILE X-002\nCLEARANCE // LEVEL 2");
  assert.deepEqual(await page.locator(".rl-meta dt").evaluateAll(nodes => nodes.map(n => n.innerText.split(" ")[0])), ["PROJECT","UPDATED","CREATED","READING","TAGS"]);
  assert.match(await page.locator(".rl-meta").innerText(), /字/);
  assert.doesNotMatch(await page.locator(".rl-meta").innerText(), /分钟阅读/);
  assert.equal(await page.locator(".rl-tags a").count(), 2);
  assert.equal(await page.locator(".rl-tags [aria-hidden]").innerText(), "·");
  await checkShare(page, base + "posts/example/", false);
  await save.click();
  assert.equal(await save.getAttribute("aria-pressed"), "true");
  assert.equal(await save.locator("[data-save-label]").innerText(), "ARCHIVED");
  assert.equal(await save.locator("[data-save-subtitle]").innerText(), "已收藏");
  await page.evaluate(() => {
    localStorage.setItem("rl-saved", "[]");
    dispatchEvent(new StorageEvent("storage", { key: "rl-saved" }));
  });
  assert.equal(await save.getAttribute("aria-pressed"), "false");
  assert.equal(await save.locator("[data-save-label]").innerText(), "SAVE ARCHIVE");
  const entry = await page.evaluate(() => history.state.rl.id);
  await page.locator('[data-rl-action="top"]').click();
  assert.deepEqual(await page.evaluate(() => [location.href, history.state.rl.id, scrollY, document.activeElement.id]), [url, entry, 0, "rl-main"]);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/other/");
  assert.match(await page.locator(".rl-categories").innerText(), /Science/);
  assert.match(await page.locator(".rl-meta").innerText(), /分钟阅读/);
  assert.doesNotMatch(await page.locator(".rl-meta").innerText(), /字/);
  await page.emulateMedia({ media: "print" });
  assert.ok(!await page.locator('[data-rl-action="share"]:visible').count() && !await save.isVisible());
  assert.deepEqual(errors, []);
});

async function checkShare(page, canonical, split) {
  const stage = page.locator(".rl-caption");
  const host = page.locator(".rl-actions-share");
  const share = host.locator('[data-rl-action="share"]');
  assert.equal(await stage.isVisible(), split);
  assert.equal(await page.locator('[data-rl-action="share"]:visible').count(), split ? 2 : 1);
  const actions = page.locator(".rl-reader-actions [data-rl-action]:visible");
  assert.deepEqual(await actions.evaluateAll(nodes => nodes.map(node => node.dataset.rlAction)), ["save", "top", "share"]);
  assert.deepEqual((await actions.locator(".rl-action-command").allTextContents()).map(s => s.trim()), ["SAVE ARCHIVE", "TOP", "SHARE"]);
  assert.deepEqual(await actions.locator(".rl-action-sub").allInnerTexts(), ["收藏档案", "返回顶部", "分享档案"]);
  const [save, top, footer] = await actions.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  assert.deepEqual([save.height, top.height, footer.height], [46, 46, 46]);
  assert.ok(save.y === top.y && top.y === footer.y);
  assert.equal(top.left - save.right, 12);
  assert.equal(footer.left - top.right, 12);
  assert.ok(Math.abs(top.width - footer.width) < .1 && Math.abs(save.width - top.width * 1.45) < .1);
  const icons = await actions.locator("svg").evaluateAll(nodes => nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    return [width, height, getComputedStyle(node).strokeWidth];
  }));
  assert.deepEqual(icons, Array(3).fill([12, 12, "1.35px"]));

  await page.evaluate(() => {
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => { window.copied.push(text); } } });
  });
  if (split) {
    const button = stage.locator("button");
    assert.equal(await button.innerText(), "SHARE / 分享 ↗");
    await button.click();
    assert.equal(await button.innerText(), "已复制");
    assert.equal(await stage.locator('[role="status"]').innerText(), "已复制");
  }
  await share.click();
  assert.deepEqual(await page.evaluate(() => window.copied), split ? [canonical, canonical] : [canonical]);
  assert.equal(await share.locator("[data-share-label]").innerText(), "COPIED");
  assert.equal(await share.locator("[data-share-subtitle]").innerText(), "已复制");
  assert.equal(await host.locator('[role="status"]').innerText(), "已复制");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error("Denied"); };
    document.execCommand = command => {
      window.fallback = document.activeElement.value;
      return command === "copy";
    };
  });
  await share.click();
  assert.equal(await page.evaluate(() => window.fallback), canonical);
  assert.equal(await page.locator("textarea").count(), 0);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    document.execCommand = () => false;
  });
  await share.click();
  assert.equal(await host.locator(".rl-share-manual input").inputValue(), canonical);
  assert.ok(await host.locator(".rl-share-manual input").isVisible());
  assert.equal(await share.locator("[data-share-label]").innerText(), "COPY ERROR");
  assert.equal(await share.locator("[data-share-subtitle]").innerText(), "复制失败");
  await share.getByText("SHARE", { exact: true }).waitFor();
  assert.equal(await share.locator("[data-share-subtitle]").innerText(), "分享档案");
}

test("live post keeps footer SHARE and toggles stage SHARE when resizing between split and stacked layouts", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "home"\n');
  await site.put("content/posts/layout.md", "---\ntitle: Layout\ndate: 2025-12-01\n---\n## Heading\n\n" + "Content.\n\n".repeat(50));
  const { page, base, errors } = await featurePage(t, site);
  const canonical = base + "posts/layout/";
  await page.goto(canonical + "?from=nav#heading");
  await waitLive(page);
  for (const [width, height] of [[1440, 900], [760, 1024], [1280, 800], [960, 1024]]) {
    await page.setViewportSize({ width, height });
    await checkShare(page, canonical, width >= 1100);
  }
  assert.deepEqual(errors, []);
});

test("English commands omit subtitles and reflow at 540px of available width", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config.replace('"zh-CN"', '"en-US"').replace('"zh"', '"en"') +
    '\n[params.rhine]\nliveBackground = "off"\n');
  await site.put("content/posts/example.md", "---\ntitle: Example\ndate: 2025-12-01\n---\nBody");
  const { page, base } = await featurePage(t, site);
  await page.goto(base + "posts/example/");
  const bar = page.locator(".rl-reader-actions");
  assert.equal(await bar.locator(".rl-action-sub").count(), 0);
  for (const width of [780, 560, 540, 539]) {
    await page.locator(".rl-reader").evaluate((node, width) => node.style.width = width + "px", width);
    assert.equal((await bar.boundingBox()).width, width);
    const rows = await bar.locator("[data-rl-action]").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
    assert.equal(new Set(rows).size, width < 540 ? 2 : 1);
  }
});
