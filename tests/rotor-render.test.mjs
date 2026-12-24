import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture, waitLive } from "./harness.mjs";
import { exposeScene } from "./film-harness.mjs";

let fixture;
before(async () => { fixture = await startFixture({ cassette: true }); });
after(() => fixture?.close());

async function post(t, quality, route) {
  const { context, page, errors } = await openPage(fixture.browser, { quality, viewport: { width: 640, height: 400 } });
  t.after(() => context.close());
  await exposeScene(page);
  if (route) await page.route("**/visit-rotors.*", route);
  await page.goto(fixture.server.origin + "/posts/docker-rootless/");
  await waitLive(page);
  await page.waitForFunction(() => scene.paused && scene.mode === "detail");
  return { page, errors };
}

function surfaces() {
  const legacy = ["Internal_Ceramic", "Optical_Edges", "Subsurface_Optics",
    "Optical_Film_Edge", "Optical_Film", "Amber_Optical_Inlay", "Champagne_Index"];
  return [!!scene.visit?.stock, ...[legacy, ["Visit_Rotor"]].map(names =>
    scene.model.children.filter(m => m.visible && names.includes(m.userData.surface)).length)];
}

for (const tier of ["low", "medium", "high"]) {
  test(tier + " detail draws two warmed rotor layers per pass and follows the paused wave", async t => {
    const { page, errors } = await post(t, tier);
    assert.deepEqual(await page.evaluate(surfaces), [true, 0, 2]);
    const result = await page.evaluate(async () => {
      const meshes = scene.model.children.filter(m => m.userData.surface === "Visit_Rotor");
      const { renderer } = scene;
      const programs = () => renderer.info.programs.filter(p => p.cacheKey.includes("visit-rotor-lut")).length;
      const before = programs(), draws = [];
      const original = renderer.renderBufferDirect;
      renderer.renderBufferDirect = function (...args) {
        const mesh = args[4];
        if (meshes.includes(mesh) && args[3] === mesh.material) draws.push([mesh.renderOrder, mesh.geometry.index.count / 3]);
        return original.apply(this, args);
      };
      const next = () => new Promise(resolve => requestAnimationFrame(resolve));
      scene.setTheme(false, true);
      while (scene.themePending) await next();
      renderer.renderBufferDirect = original;
      const values = () => meshes.map(m => m.userData.themeAmount.value);
      const light = values();
      scene.setTheme(true);
      let mid = false;
      while (scene.themePending) {
        await next();
        if (values().every(v => v > 0 && v < 1)) mid = true;
      }
      return { before, after: programs(), draws, light, mid, dark: values(), paused: scene.paused };
    });
    assert.ok(result.before > 0 && result.before === result.after);
    assert.deepEqual(result.draws.map(d => d[0]), [24, 25, 24, 25]);
    const triangles = result.draws[0][1] + result.draws[1][1];
    assert.ok(triangles >= 18000 && triangles <= 34000);
    assert.deepEqual(result.light, [0, 0]);
    assert.deepEqual(result.dark, [1, 1]);
    assert.ok(result.mid && result.paused);
    assert.deepEqual(errors, []);
  });
}

for (const status of [404, 200]) {
  test("optional rotor failure preserves Film and GLB internals " + status, async t => {
    const { page } = await post(t, "low", route => route.fulfill({ status, body: "broken" }));
    assert.deepEqual(await page.evaluate(surfaces), [true, 7, 0]);
  });
}

test("late rotor delivery replaces the paused GLB frame once", async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { page } = await post(t, "low", async route => { await gate; await route.continue(); });
  assert.deepEqual(await page.evaluate(surfaces), [true, 7, 0]);
  await page.evaluate(() => {
    window.draws = 0;
    const end = scene.gpu.end;
    scene.gpu.end = function (...args) { window.draws++; return end.apply(this, args); };
  });
  release();
  await page.waitForFunction(() => window.draws && !scene.raf && !scene.pendingDrawTimer);
  assert.deepEqual(await page.evaluate(surfaces), [true, 0, 2]);
  assert.equal(await page.evaluate(() => window.draws), 1);
});
