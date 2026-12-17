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
  assert.match(await save.innerText(), /已收藏/);
  await page.evaluate(() => {
    localStorage.setItem("rl-saved", "[]");
    dispatchEvent(new StorageEvent("storage", { key: "rl-saved" }));
  });
  assert.equal(await save.getAttribute("aria-pressed"), "false");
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
  const host = page.locator(split ? ".rl-caption" : ".rl-actions-share");
  const share = host.locator('[data-rl-action="share"]');
  assert.equal(await page.locator('[data-rl-action="share"]:visible').count(), 1);
  assert.equal(await page.locator(".rl-caption").isVisible(), split);
  assert.equal(await page.locator(".rl-actions-share").isVisible(), !split);
  assert.equal(await share.innerText(), "SHARE / 分享 ↗");
  const actions = page.locator(".rl-reader-actions [data-rl-action]:visible");
  assert.deepEqual(await actions.evaluateAll(nodes => nodes.map(node => node.dataset.rlAction)),
    split ? ["save", "top"] : ["save", "top", "share"]);
  const [saveBox, topBox, shareBox] = await actions.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  assert.ok(Math.abs(saveBox.top - topBox.top) < 1);
  if (!split) assert.ok(topBox.right < shareBox.left && Math.abs(topBox.top - shareBox.top) < 1);
  const gaps = await page.locator('[data-rl-action="top"]').evaluate(top => {
    const range = document.createRange();
    range.selectNodeContents(top.firstChild);
    const label = range.getBoundingClientRect();
    return {
      arrow: top.querySelector("svg").getBoundingClientRect().left - label.right,
      save: label.left - document.querySelector('[data-rl-action="save"]').getBoundingClientRect().right,
    };
  });
  assert.ok(gaps.arrow >= 0 && gaps.arrow <= 20, `TOP arrow gap: ${gaps.arrow}px`);
  assert.ok(gaps.save > 20, `SAVE ARCHIVE to TOP gap: ${gaps.save}px`);
  await page.evaluate(() => {
    window.copied = window.fallback = null;
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => { window.copied = text; } } });
  });
  await share.click();
  assert.equal(await page.evaluate(() => window.copied), canonical);
  assert.equal(await share.innerText(), "COPIED / 已复制 ✓");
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
}

test("live post keeps one functional SHARE when resizing between split and stacked layouts", async t => {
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
