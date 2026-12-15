import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

test("gallery loads on demand, handles Escape and destroys the viewer on PJAX", async t => {
  const site = await featureSite(t);
  await site.put("data/rhine/external.toml", `[photoswipe]
style="mock/viewer.css"
lightbox="mock/lightbox.js"
core="mock/core.js"`);
  await site.put("content/about.md", "---\ntitle: About\n---\nPlain text");
  await site.put("content/posts/photos/art.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"/>');
  await site.put("content/posts/photos/index.md", "---\ntitle: Photos\n---\n![Art](art.svg)");
  const { page, base, errors, requests } = await featurePage(t, site, {
    "viewer.css": ".pswp { display: block }",
    "core.js": "export default class Core {}",
    "lightbox.js": `
      window.events = [];
      export default class Lightbox {
        constructor(options) { this.options = options; this.listeners = {}; }
        init() {}
        on(name, fn) { this.listeners[name] = fn; }
        loadAndOpen(index) {
          const { width, height } = this.options.dataSource[index];
          events.push([width, height]);
          this.pswp = { close: () => {
            events.push("close");
            this.listeners.destroy();
            this.pswp = undefined;
          }};
          this.listeners.afterInit?.();
          return true;
        }
        destroy() { events.push("destroy"); this.listeners.destroy?.(); }
      }`,
  });
  await page.goto(base + "about/");
  assert.deepEqual(requests, []);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/photos/");
  const link = page.locator("a[data-rl-lightbox][data-rl-no-pjax]");
  assert.equal(await link.getAttribute("href"), "/blog/posts/photos/art.svg");
  await link.click();
  await page.waitForSelector("html.rl-modal-open");
  assert.deepEqual(requests.sort(), ["core.js", "lightbox.js", "viewer.css"]);
  await page.keyboard.press("Escape");
  assert.equal(page.url(), base + "posts/photos/");
  assert.equal(await page.locator(".rl-modal-open").count(), 0);
  assert.deepEqual(await page.evaluate(() => events.slice(0, 2)), [[320, 240], "close"]);
  await link.click();
  await page.waitForSelector("html.rl-modal-open");
  await page.evaluate(url => Rhine.navigate(url), base + "about/");
  assert.equal(await page.locator(".rl-modal-open").count(), 0);
  assert.equal(await page.evaluate(() => events.at(-1)), "destroy");
  assert.deepEqual(errors, []);
});
