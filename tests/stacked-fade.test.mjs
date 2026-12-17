import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";
import { waitLive } from "./harness.mjs";

test("cold stacked reading stays usable before loading and fades without waking WebGL", async t => {
  const site = await featureSite(t);
  await site.put("content/posts/fade.md", "---\ntitle: Fade\ndate: 2024-01-01\n---\n## Test\n\n" + "Post body.\n\n".repeat(80));
  const { page, base, errors } = await featurePage(t, site, {}, { viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(90000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(/\/scene\.[^/?]+\.js$/, async route => {
    await gate;
    await route.fulfill({ contentType: "text/javascript",
      body: `import mount from ${JSON.stringify(route.request().url() + "?original")};
        export default async (...args) => window.scene = await mount(...args);` });
  });
  await page.goto(base + "posts/fade/", { waitUntil: "domcontentloaded" });
  await page.locator("html.js.rl-scene-pending .rl-prose").waitFor();
  assert.equal(await page.locator(".rl-caption").isVisible(), false);
  assert.ok(await page.locator(".rl-actions-share button").isVisible());
  const distance = await page.evaluate(() => document.querySelector(".rl-reader").getBoundingClientRect().top -
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop));
  release();
  await waitLive(page);
  await page.waitForFunction(() => scene.paused && !scene.raf && !scene.pendingDrawTimer);
  await page.evaluate(() => {
    window.draws = window.wakes = 0;
    const render = scene.renderer.render.bind(scene.renderer);
    scene.renderer.render = (...args) => { draws++; return render(...args); };
    let id = scene.raf;
    Object.defineProperty(scene, "raf", { get: () => id, set: next => { if (next) wakes++; id = next; } });
  });
  const sample = top => page.evaluate(async top => {
    scrollTo({ top, behavior: "instant" });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return Number(getComputedStyle(document.querySelector("#rl-scene")).opacity);
  }, top);
  assert.equal(await sample(0), 1);
  const middle = await sample(distance / 2);
  assert.ok(middle > .45 && middle < .65);
  assert.equal(await sample(Math.ceil(distance) + 1), 0);
  assert.equal(await sample(0), 1);
  assert.deepEqual(await page.evaluate(() => [draws, wakes]), [0, 0]);
  await page.evaluate(url => Rhine.navigate(url), base + "tags/");
  assert.equal(await page.locator("#rl-scene").evaluate(el => el.style.getPropertyValue("--rl-stage-alpha")), "");
  assert.deepEqual(errors, []);
});
