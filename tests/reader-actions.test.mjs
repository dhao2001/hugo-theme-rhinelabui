import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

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
  const { page, base, errors } = await featurePage(t, site);
  const url = base + "posts/example/?from=nav";
  await page.goto(url + "#heading");
  const share = page.locator('[data-rl-action="share"]');
  const save = page.locator('[data-rl-action="save"]');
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
  assert.equal(await page.locator(".rl-reader-eyebrow").innerText(), "FILE X-002\nCLEARANCE // LEVEL 2");
  assert.deepEqual(await page.locator(".rl-meta dt").evaluateAll(nodes => nodes.map(n => n.innerText.split(" ")[0])), ["PROJECT","UPDATED","CREATED","READING","TAGS"]);
  assert.match(await page.locator(".rl-meta").innerText(), /字/);
  assert.doesNotMatch(await page.locator(".rl-meta").innerText(), /分钟阅读/);
  assert.equal(await page.locator(".rl-tags a").count(), 2);
  assert.equal(await page.locator(".rl-tags [aria-hidden]").innerText(), "·");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: async text => { window.copied = text; } } }));
  await share.click();
  assert.equal(await page.evaluate(() => window.copied), url.split("?")[0]);
  assert.equal(await share.innerText(), "COPIED / 已复制 ✓");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error("Denied"); };
    document.execCommand = command => {
      window.fallback = document.activeElement.value;
      return command === "copy";
    };
  });
  await share.click();
  assert.equal(await page.evaluate(() => window.fallback), url.split("?")[0]);
  assert.equal(await page.locator("textarea").count(), 0);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    document.execCommand = () => false;
  });
  await share.click();
  assert.equal(await page.locator(".rl-share-manual input").inputValue(), url.split("?")[0]);
  assert.ok(await page.locator(".rl-share-manual input").isVisible());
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
  assert.ok(!await share.isVisible() && !await save.isVisible());
  assert.deepEqual(errors, []);
});
