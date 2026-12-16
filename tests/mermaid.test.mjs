import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

const diagram = '~~~mermaid\ngraph TD\nA["<b>One</b>"] --> B\n~~~';
const mermaid = `
window.draws = [];
window.mermaid = {
  initialize(config) { this.config = config; },
  async render(id, source) {
    draws.push({ source, ...this.config });
    await window.renderGate;
    return { svg: '<svg width="160" height="80" data-mode="' + this.config.theme +
      '"><rect width="160" height="80"/></svg>' };
  },
};`;

test("Mermaid defers loading to the viewport, redraws and cleans up its viewer", async t => {
  const site = await featureSite(t);
  await site.put("data/rhine/external.toml", '[mermaid]\nscript="mock/mermaid.js"');
  await site.put("content/about.md", "---\ntitle: About\n---\nPlain");
  await site.put("content/posts/flow.md", "---\ntitle: Flow\n---\n" + "Space\n\n".repeat(60) + diagram);
  const { page, base, requests, errors } = await featurePage(t, site, { "mermaid.js": mermaid });
  await page.goto(base + "about/");
  assert.deepEqual(requests, []);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/flow/");
  const source = page.locator(".rl-diagram-source code");
  assert.ok((await source.textContent()).includes("<b>One</b>"));
  assert.equal(await source.locator("b").count(), 0);
  assert.deepEqual(requests, []);
  await source.scrollIntoViewIfNeeded();
  await page.waitForSelector('.rl-diagram svg[data-mode="dark"]');
  assert.deepEqual(requests, ["mermaid.js"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    localStorage.setItem("rl-settings", JSON.stringify({ theme: "light" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
  });
  await page.waitForSelector("html[data-rl-theme-motion]", { state: "detached" });
  const svg = page.locator('.rl-diagram svg[data-mode="default"]');
  await svg.click();
  const open = "html.rl-modal-open dialog.rl-diagram-viewer[open] svg";
  await page.waitForSelector(open);
  await page.keyboard.press("Escape");
  await page.waitForSelector(open, { state: "detached" });
  assert.equal(page.url(), base + "posts/flow/");
  await svg.click();
  await page.waitForSelector(open);
  await page.evaluate(url => Rhine.navigate(url), base + "about/");
  assert.equal(await page.locator("dialog.rl-diagram-viewer, html.rl-modal-open").count(), 0);
  const draws = await page.evaluate(() => window.draws);
  assert.equal(draws.length, 2);
  assert.equal(draws[0].securityLevel, "strict");
  assert.ok(draws[0].source.includes("<b>One</b>"));
  assert.equal(draws[0].source, draws[1].source);
  assert.deepEqual(errors, []);
});

test("disabled Mermaid keeps the ordinary code block", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + "\n[params.rhine.mermaid]\nenabled=false\n");
  await site.put("content/posts/flow.md", "---\ntitle: Flow\n---\n" + diagram);
  site.build();
  const html = await site.read("posts/flow/index.html");
  assert.doesNotMatch(html, /data-rl-diagram/);
  assert.match(html, /class="rl-code"[^>]*data-lang="mermaid"/);
});

test("Mermaid discards an in-flight render even when a reversal restores its theme", async t => {
  const site = await featureSite(t);
  await site.put("data/rhine/external.toml", '[mermaid]\nscript="mock/mermaid.js"');
  await site.put("content/posts/flow.md", "---\ntitle: Flow\n---\n" + diagram);
  const { page, base, errors } = await featurePage(t, site, { "mermaid.js": mermaid });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/flow/");
  await page.waitForSelector('.rl-diagram svg[data-mode="dark"]');
  await page.evaluate(() => {
    window.commits = 0;
    new MutationObserver(records => { window.commits += records.length; })
      .observe(document.querySelector(".rl-diagram button"), { childList: true });
    window.renderGate = new Promise(resolve => { window.releaseRender = resolve; });
    window.switchTheme = theme => {
      localStorage.setItem("rl-settings", JSON.stringify({ theme }));
      window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
    };
    switchTheme("light");
  });
  await page.waitForFunction(() => draws.length === 2);
  await page.evaluate(() => {
    switchTheme("dark");
    switchTheme("light");
    releaseRender();
  });
  await page.waitForSelector('.rl-diagram svg[data-mode="default"]');
  await page.waitForSelector("html[data-rl-theme-motion]", { state: "detached" });
  assert.deepEqual(await page.evaluate(() => draws.map(d => d.theme)), ["dark", "default", "default"]);
  assert.equal(await page.evaluate(() => window.commits), 1);
  assert.deepEqual(errors, []);
});
