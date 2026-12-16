import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

test("PJAX updates the persistent language menu when a translation becomes available", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + "\n[languages.zh]\nweight=1\n[languages.en]\nweight=2\n");
  await site.put("content/about.md", "---\ntitle: About\n---\n");
  for (const lang of ["zh", "en"]) {
    await site.put("content/posts/test." + lang + ".md", "---\ntitle: Test\n---\n");
  }
  const { page, base } = await featurePage(t, site);
  await page.goto(base + "about/");
  const language = page.locator(".rl-languages a[data-rl-no-pjax]");
  assert.equal(await language.getAttribute("href"), "/blog/en/");
  await page.evaluate(url => Rhine.navigate(url), base + "posts/test/");
  assert.equal(await language.getAttribute("href"), "/blog/en/posts/test/");
});
