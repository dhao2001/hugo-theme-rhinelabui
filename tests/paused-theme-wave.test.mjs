import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture, waitLive } from "./harness.mjs";
import { exposeScene } from "./film-harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

function blend(ms, duration) {
  const t = Math.max(0, Math.min(1, ms / duration));
  return t * t * (3 - 2 * t);
}

function close(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} vs ${expected}`);
}

for (const film of [true, false]) {
  test(`Paused ${film ? "Film" : "standard"} wave updates live materials with frozen card transforms`, async t => {
    const { context, page, errors } = await openPage(fixture.browser, { viewport: { width: 480, height: 300 } });
    t.after(() => context.close());
    await exposeScene(page);
    if (!film) await page.route("**/visit-lighting.*", route => route.fulfill({ body: "broken" }));
    await page.goto(fixture.server.origin);
    await waitLive(page);
    await page.waitForFunction(() => scene.lift.value > .35);
    const result = await page.evaluate(async () => {
      scene.setTheme(false, true);
      scene.selectIndex(1);
      const next = () => new Promise(resolve => requestAnimationFrame(resolve));
      const frame = scene.renderer.info.render.frame;
      while (scene.renderer.info.render.frame === frame) await next();
      scene.pause();

      const delay = cell => Math.min(600, Math.abs(cell.row - scene.selectedCell.row) * 34 +
        Math.abs(cell.lane - scene.selectedCell.lane) * 110);
      const uniform = group => group.children.find(mesh => mesh.userData.surface === "Frosted_Polymer").userData.themeAmount.value;
      const lights = [];
      scene.scene.traverse(obj => { if (obj.isLight && obj.intensity) lights.push(obj); });
      function snapshot() {
        const old = scene.outgoing[0];
        const distant = scene.drawnCells.reduce((a, b) => delay(a) >= delay(b) ? a : b);
        return {
          selected: uniform(scene.model), outgoing: uniform(old.group), outgoingDelay: delay(old.cell),
          distant: scene.themeAttribute.getX(scene.drawnCells.indexOf(distant)), distantDelay: delay(distant),
          fog: scene.scene.fog.color.toArray(), background: scene.scene.background.toArray(),
          lights: lights.map(light => light.intensity),
          transforms: [scene.clock, ...scene.camera.matrixWorld.elements, ...scene.model.matrixWorld.elements,
            ...old.group.matrixWorld.elements, scene.rail.value, scene.columnCamera.value, scrollY],
          paused: scene.paused, programs: scene.renderer.info.programs.length,
        };
      }
      // Keep native RAF delivery and GPU admission, advancing the theme clock
      // only after a real WebGL submission at the previous checkpoint.
      const frames = [];
      const gl = scene.renderer.getContext();
      const createProgram = gl.createProgram.bind(gl);
      let compiled = 0;
      gl.createProgram = () => { compiled++; return createProgram(); };
      let now = 2000;
      performance.now = () => now;
      for (const ms of [0, 290, 425, 850, 1180]) {
        const previous = scene.renderer.info.render.frame;
        now = 2000 + ms;
        if (!ms) scene.setTheme(true);
        for (let i = 0; i < 120 && previous === scene.renderer.info.render.frame; i++) await next();
        if (previous === scene.renderer.info.render.frame) throw Error(`No draw at ${ms}ms`);
        frames.push(snapshot());
      }
      return { film: !!scene.visit, frames, compiled };
    });
    assert.equal(result.film, film);
    assert.equal(result.compiled, 0);
    const [start, , , , end] = result.frames;
    assert.ok(start.distantDelay === 600 && start.outgoingDelay > 0);
    assert.ok(start.lights.length);
    for (const key of ["fog", "background", "lights"]) assert.notDeepEqual(start[key], end[key]);
    for (const [i, ms] of [0, 290, 425, 850, 1180].entries()) {
      const frame = result.frames[i];
      assert.ok(frame.paused);
      assert.equal(frame.programs, start.programs);
      assert.deepEqual(frame.transforms, start.transforms);
      close(frame.selected, blend(ms, 580), `selected at ${ms}`);
      close(frame.outgoing, blend(ms - start.outgoingDelay, 580), `outgoing at ${ms}`);
      close(frame.distant, blend(ms - 600, 580), `distant at ${ms}`);
      for (const key of ["fog", "background", "lights"]) {
        frame[key].forEach((v, j) => close(v, start[key][j] + (end[key][j] - start[key][j]) * blend(ms, 850), `${key} at ${ms}`));
      }
    }
    assert.deepEqual(errors, []);
  });
}
