import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture, waitLive } from "./harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

for (const [quality, filtering] of [["low", 4], ["medium", 8], ["high", 16]]) {
  test(`${quality} standard shells share warmed programs and correctly filtered labels in both themes`, async t => {
    const { context, page, errors } = await openPage(fixture.browser, { quality, viewport: { width: 480, height: 300 } });
    t.after(() => context.close());
    const requests = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    await page.route(/\/scene\.[^/?]+\.js$/, route => route.fulfill({
      contentType: "text/javascript",
      body: `import mount from ${JSON.stringify(route.request().url() + "?original")};
        export default async (...args) => window.scene = await mount(...args);`,
    }));
    await page.goto(fixture.server.origin + "/?rl-debug=perf");
    await waitLive(page);
    const result = await page.evaluate(async () => {
      const light = await window.__rlScene.capture({ dark: false });
      scene.selectIndex(1);
      const labels = [scene.model, scene.outgoing[0].group].map(group => {
        const material = group.children.at(-1).material;
        return [material.map.anisotropy, material.premultipliedAlpha, material.map.image.width];
      });
      const dark = await window.__rlScene.capture({ dark: true });
      return {
        labels, maximum: scene.renderer.capabilities.getMaxAnisotropy(),
        programs: [light.programsBefore, light.programsAfter, dark.programsBefore, dark.programsAfter],
        glError: scene.renderer.getContext().getError(),
      };
    });
    for (const label of result.labels) {
      assert.deepEqual(label, [Math.min(filtering, result.maximum), true, 1536]);
    }
    assert.equal(new Set(result.programs).size, 1);
    assert.equal(result.glError, 0);
    assert.equal(requests.filter(path => path.endsWith(".glb")).length, 1);
    assert.ok(!requests.some(path => /\/visit\/|visit-rotors|\.bin$/.test(path)));
    assert.deepEqual(errors, []);
  });
}
