import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture, waitLive } from "./harness.mjs";

import { exposeScene } from "./film-harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

for (const [quality, filtering] of [["low", 4], ["medium", 8], ["high", 16]]) {
  test(`${quality} Film shells share warmed programs and correctly filtered labels in both themes`, async t => {
    const { context, page, errors } = await openPage(fixture.browser, { quality, viewport: { width: 480, height: 300 } });
    t.after(() => context.close());
    const requests = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    await exposeScene(page);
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
        labels, stock: !!scene.visit?.stock?.hero, batches: scene.instances.map(mesh => ({
          instanced: mesh.isInstancedMesh, faces: mesh.geometry.index.count / 3, cells: mesh.count,
        })), maximum: scene.renderer.capabilities.getMaxAnisotropy(),
        programs: [light.programsBefore, light.programsAfter, dark.programsBefore, dark.programsAfter],
        glError: scene.renderer.getContext().getError(),
      };
    });
    const [activeLabel, outgoingLabel] = result.labels;
    const anisotropy = Math.min(filtering, result.maximum);
    assert.deepEqual(activeLabel, [anisotropy, true, 1536]);
    assert.deepEqual(outgoingLabel, [anisotropy, true, 512]);
    assert.equal(new Set(result.programs).size, 1);
    assert.equal(result.glError, 0);
    assert.equal(requests.filter(path => path.endsWith(".glb")).length, 1);
    assert.equal(result.stock, true);
    assert.equal(result.batches.length, 1);
    const [batch] = result.batches;
    assert.ok(batch.instanced && batch.faces === 433 && batch.cells > 0, JSON.stringify(batch));
    assert.deepEqual(requests.filter(path => path.includes("/visit/")).sort().map(path =>
      path.replace(/\.[a-f0-9]{64}\./, ".")), [
      "/rhine/visit/visit-hero.json", "/rhine/visit/visit-lighting.bin", "/rhine/visit/visit-rotors.bin", "/rhine/visit/visit-stock.json",
    ]);
    assert.ok(!requests.some(path => /visit-daylight/.test(path)));
    assert.deepEqual(errors, []);
  });
}
