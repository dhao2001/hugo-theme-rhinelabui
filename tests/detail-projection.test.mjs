import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { capabilitySkip } from "./capabilities.mjs";
import { exposeScene } from "./film-harness.mjs";
import { openPage, startFixture, waitLive } from "./harness.mjs";

const skip = capabilitySkip("hardware");
let fixture;
before(async () => { if (!skip) fixture = await startFixture({ cassette: true }); });
after(() => fixture?.close());

for (const quality of ["high", "medium", "low"]) {
  test(`${quality}: extraction fits the stage without new shaders or scroll draws`, { skip }, async t => {
    const { page, context, errors } = await openPage(fixture.browser, { quality });
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    await exposeScene(page);
    await page.goto(fixture.server.origin);
    await waitLive(page);
    await page.evaluate(() => {
      const gl = scene.renderer.getContext();
      window.calls = { compileShader: 0, linkProgram: 0, draws: 0, raf: 0 };
      for (const method of ["compileShader", "linkProgram"]) {
        const original = gl[method].bind(gl);
        gl[method] = (...args) => { calls[method]++; return original(...args); };
      }
    });
    await page.evaluate(url => Rhine.navigate(url), fixture.server.origin + "/posts/docker-rootless/");
    await page.locator(".rl-stage-slot").waitFor();
    const settled = () => page.waitForFunction(() => scene.paused && !scene.raf && !scene.pendingDrawTimer);
    await settled();
    for (const [width, height] of [[1440, 900], [740, 390], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(width => scene.viewportWidth === width, width);
      await settled();
      const { slot, card, level, dof, mist } = await page.evaluate(() => ({
        slot: scene.showcase, card: scene.selectedCardRect().toJSON(), level: scene.getQuality().level,
        dof: scene.bokeh.enabled, mist: getComputedStyle(document.querySelector(".rl-stage-slot")).backgroundImage,
      }));
      assert.equal(quality, level);
      assert.equal(dof, quality !== "low");
      assert.equal(mist, "none");
      assert.ok(Math.abs(Math.max(card.width / slot.width, card.height / slot.height) - .91) < .01);
      assert.ok(Math.abs(card.x + card.width / 2 - slot.left - slot.width / 2) < 2);
      assert.ok(Math.abs(card.y + card.height / 2 - slot.top - slot.height / 2) < 2);
    }
    await page.evaluate(() => {
      const render = scene.renderer.render.bind(scene.renderer);
      scene.renderer.render = (...args) => { calls.draws++; return render(...args); };
      let id = scene.raf;
      Object.defineProperty(scene, "raf", { get: () => id, set: next => { if (next) calls.raf++; id = next; } });
    });
    await page.waitForTimeout(2000);
    const distance = await page.evaluate(async () => {
      const end = document.scrollingElement.scrollHeight - innerHeight;
      for (const f of [.25, .5, .75, 1, .75, .5, .25, 0]) {
        scrollTo({ top: end * f, behavior: "instant" });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      return end;
    });
    assert.ok(distance > 0);
    const delta = await page.evaluate(() => calls);
    t.diagnostic(quality + " " + JSON.stringify(delta));
    assert.deepEqual(delta, { compileShader: 0, linkProgram: 0, draws: 0, raf: 0 });
  });
}
