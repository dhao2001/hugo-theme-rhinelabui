import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

const render = `
window.renders = [];
window.renderMathInElement = (element, options) => {
  window.renders.push({ tags: options.ignoredTags, text: element.textContent });
  element.setAttribute("data-rendered", "");
};`;

async function mathSite(t, enabled = false, autoRender = render) {
  const site = await featureSite(t);
  await site.put("data/rhine/external.toml", `[katex]
style="mock/math.css"
script="mock/math.js"
autoRender="mock/auto.js"`);
  if (enabled) await site.put("hugo.toml", site.config + "\n[params.rhine.math]\nenabled=true\n");
  await site.put("content/posts/plain.md", "---\ntitle: Plain\n---\nPlain");
  await site.put("content/posts/off.md", "---\ntitle: Off\nmath: false\n---\nOff");
  await site.put("content/posts/on.md", "---\ntitle: On\nmath: true\n---\n## \\(x+y\\)\n\n$$a+b$$\n\n## Second\n\n### Hidden \\(z\\)\n");
  return featurePage(t, site, { "math.css": "", "math.js": "window.katex = {}", "auto.js": autoRender });
}

test("KaTeX renders inline math in prose and TOC on entry and PJAX, reusing scripts", async t => {
  const { page, base, requests, errors } = await mathSite(t);
  await page.goto(base + "posts/plain/");
  assert.deepEqual(requests, []);
  await page.goto(base + "posts/on/");
  for (let i = 0; i < 2; i++) {
    if (i) {
      await page.evaluate(url => Rhine.navigate(url), base + "posts/plain/");
      await page.evaluate(url => Rhine.navigate(url), base + "posts/on/");
    }
    for (const selector of [".rl-prose", ".rl-toc"]) {
      await page.waitForSelector(selector + "[data-rendered]", { state: "attached" });
    }
    assert.ok(await page.locator(".rl-toc-strip a").first().evaluate(link =>
      document.getElementById(link.hash.slice(1))?.matches(".rl-prose h2")));
    assert.equal(await page.locator(".rl-toc-panel[hidden]").count(), 1);
    const renders = await page.evaluate(() => window.renders);
    assert.equal(renders.length, (i + 1) * 2);
    for (const { tags, text } of renders) {
      assert.ok(text.includes("\\(x+y\\)"));
      assert.ok(text.includes("Hidden \\(z\\)"));
      for (const tag of ["code", "pre", "script", "noscript", "style", "textarea"]) assert.ok(tags.includes(tag));
    }
  }
  assert.deepEqual(requests, ["math.css", "math.js", "auto.js"]);
  assert.deepEqual(errors, []);
});

test("math false overrides site default and PJAX aborts pending auto-render", async t => {
  const pending = Promise.withResolvers();
  const { page, base, requests, errors } = await mathSite(t, true, pending.resolve);
  await page.goto(base + "posts/off/");
  assert.equal(await page.locator("[data-rl-math]").count(), 0);
  assert.deepEqual(requests, []);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/plain/");
  assert.equal(await page.locator('[data-rl-math="katex"]').count(), 1);
  await page.waitForSelector('script[src$="mock/auto.js"]', { state: "attached" });
  await page.evaluate(url => Rhine.navigate(url), base + "posts/off/");
  await (await pending.promise).fulfill({ contentType: "text/javascript", body: render });
  await page.waitForFunction(() => !!window.renders);
  assert.deepEqual(await page.evaluate(() => window.renders), []);
  assert.deepEqual(errors, []);
});
