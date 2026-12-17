import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, serve, startFixture, waitLive } from "./harness.mjs";
import { featureSite } from "./feature-site.mjs";
import { assertDraws, exposeScene, monitorFrames } from "./film-harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

async function open(t) {
  const { context, page, errors } = await openPage(fixture.browser, { viewport: { width: 384, height: 240 } });
  t.after(() => context.close());
  await exposeScene(page);
  return { page, errors };
}

test("Film on /blog/ prints the site's brand and real article number on a one-record archive", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine.brand]\nname = "ORBIT ARCHIVE"\n');
  await site.put("content/posts/test.md", "---\ntitle: Archive\nfileNumber: L-843\n---\nContent\n");
  site.build("/blog/");
  const server = await serve(site.dest, "/blog/");
  t.after(() => server.close());
  const { page, errors } = await open(t);
  const requests = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await page.goto(server.origin + "/blog/");
  await waitLive(page);
  const ink = await page.evaluate(() => {
    if (!scene.visit?.stock?.hero) throw Error("Visit did not load");
    const label = scene.labelCanvas.getContext("2d");
    const ink = [];
    const draw = label.fillText;
    label.fillText = function (text, ...args) {
      ink.push(text);
      return draw.call(this, text, ...args);
    };
    scene.drawLabel(scene.selectedSlot);
    return ink;
  });
  assert.ok(ink.includes("ORBIT ARCHIVE") && ink.includes("L-843"), JSON.stringify(ink));
  assert.ok(!ink.includes("RHINE LAB, LLC."));
  assert.deepEqual(requests.filter(path => path.includes("/visit/")).sort().map(path =>
    path.replace(/\.[a-f0-9]{64}\./, ".")), [
    "/blog/rhine/visit/visit-hero.json", "/blog/rhine/visit/visit-lighting.bin", "/blog/rhine/visit/visit-rotors.bin", "/blog/rhine/visit/visit-stock.json",
  ]);
  assert.ok(!requests.some(path => /visit-daylight/.test(path)));
  assert.deepEqual(errors, []);
});

for (const [asset, status] of [["lighting", 404], ["stock", 200], ["hero", 200]]) {
  test(`Visit ${asset} ${status === 404 ? "404" : "corruption"} retains the standard WebGL scene`, async t => {
    const { page, errors } = await open(t);
    let failed = 0;
    await page.route(`**/visit-${asset}.*`, route => {
      failed++;
      return route.fulfill({ status, body: "broken" });
    });
    await page.goto(fixture.server.origin + "/");
    await waitLive(page);
    await page.evaluate(monitorFrames);
    const fallback = await page.evaluate(async () => {
      await scene.setMode("detail", true);
      return { standard: !scene.visit && scene.instances.length > 1, monitor: film };
    });
    assert.equal(failed, 1);
    assert.ok(fallback.standard);
    assertDraws(fallback.monitor);
    assert.deepEqual(errors.filter(e => status !== 404 || !/Failed to load resource.*404/.test(e)), []);
  });
}

test("live Film frames survive drag, compile, pipeline rebuild, theme wave and paused replacement", async t => {
  const { page, errors } = await open(t);
  await page.goto(fixture.server.origin + "/");
  await waitLive(page);
  await page.evaluate(monitorFrames);
  // Keep HUD hit targets out of the drag path on the small test viewport.
  await page.addStyleTag({ content: "#rl-scene { z-index: 9999 !important }" });
  await page.evaluate(() => {
    if (!scene.visit) throw Error("Expected Film rack");
    scene.setTheme(true, true);
    // Re-enter asynchronous preparation even if every tier was compiled at startup.
    scene.compiledTiers.clear();
    film.compiles = [];
    const compile = scene.compileTier;
    scene.compileTier = function (level, ...args) {
      film.compiles.push(level);
      return compile.call(this, level, ...args);
    };
  });
  for (const dark of [true, false]) {
    if (!dark) {
      await page.evaluate(() => scene.setTheme(false));
      await page.waitForFunction(() => film.frames.at(-1)?.theme === 0);
    }
    await page.mouse.move(100, 112);
    await page.mouse.down();
    await page.mouse.move(225, 146, { steps: 8 });
    await page.waitForFunction(theme => film.frames.some(f => f.drag && f.theme === theme), Number(dark));
    await page.mouse.up();
    const level = dark ? "medium" : "high";
    await page.evaluate(level => scene.setQuality(level), level);
    await page.waitForFunction(level => film.frames.at(-1)?.level === level, level);
    await page.evaluate(() => {
      scene.pause();
      scene.setTransmission("half");
      scene.setAntialias("off");
    });
    await page.waitForFunction(() => film.frames.at(-1)?.paused && scene.antialias === "off");
    const oldWidth = await page.evaluate(() => {
      film.restorePoll = scene.gpu.poll;
      scene.gpu.poll = () => false;
      return scene.renderer.domElement.width;
    });
    const width = dark ? 412 : 392;
    await page.setViewportSize({ width, height: 240 });
    await page.waitForFunction(() => scene.resizePending);
    assert.equal(await page.evaluate(() => {
      scene.gpu.poll = film.restorePoll;
      delete film.restorePoll;
      return scene.renderer.domElement.width;
    }), oldWidth, "an occupied GPU leaves the displayed canvas intact");
    await page.waitForFunction(width => film.frames.at(-1)?.width === width, width);
    await page.evaluate(() => {
      scene.resume();
      scene.setTransmission("full");
      scene.setAntialias("auto");
      scene.setQuality("low");
    });
    await page.waitForFunction(() => film.frames.at(-1)?.level === "low" && !film.frames.at(-1).paused);
  }
  const monitor = await page.evaluate(() => film);
  assertDraws(monitor);
  assert.ok(["medium", "high", "low"].every(level => monitor.compiles.includes(level)));
  assert.ok(monitor.frames.some(f => f.theme > 0 && f.theme < 1));
  // A real theme change persists. An isolated outlier differs from both neighbours.
  const { frames } = monitor;
  for (let i = 1; i + 1 < frames.length; i++) {
    const neighbours = [frames[i-1], frames[i+1]];
    for (const [key, limit] of [["mean", 42], ["min", 100], ["max", 100]]) {
      assert.ok(neighbours.some(f => Math.abs(f[key] - frames[i][key]) < limit),
        `single-frame ${key} spike ${JSON.stringify(frames.slice(i-1, i+2))}`);
    }
  }
  t.diagnostic(`${frames.length} WebGL frames, live tier requests ${monitor.compiles.join(", ")}`);
  assert.deepEqual(errors, []);
});

for (const film of [true, false]) {
  test(`${film ? "Film" : "404 fallback"} uses the correct shell shading on selected and returning cards`, async t => {
    const { page, errors } = await open(t);
    if (!film) await page.route("**/visit-lighting.*", route => route.fulfill({ status: 404 }));
    await page.goto(fixture.server.origin);
    await waitLive(page);
    await page.evaluate(monitorFrames);
    for (const dark of [true, false]) {
      await page.waitForFunction(() => scene.lift.value > .35 && !scene.outgoing.length);
      const shells = await page.evaluate(dark => {
        scene.setTheme(dark, true);
        scene.select({ column: 0, row: dark ? 1 : 2 });
        return [scene.model, scene.outgoing[0].group].map(group =>
          ["Frosted_Polymer", "Ivory_Edges"].map(name => {
            const mesh = group.children.find(child => child.userData.surface === name);
            const shader = { uniforms: {}, vertexShader: "#include <begin_vertex>\n#include <project_vertex>",
              fragmentShader: "#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>" };
            mesh.material.onBeforeCompile(shader, scene.renderer);
            return { hero: !!shader.uniforms.heroPlate, panel: /vPanel|float seam|vec3 glint/.test(shader.fragmentShader),
              joint: shader.fragmentShader.includes("abs(vPanel.z - 0.105)") };
          }));
      }, dark);
      for (const group of shells) for (const shell of group) {
        assert.deepEqual(shell, { hero: film, panel: !film, joint: !film });
      }
      await page.waitForFunction(theme => window.film.frames.at(-1)?.theme === theme, Number(dark));
    }
    assertDraws(await page.evaluate(() => film));
    assert.deepEqual(errors.filter(e => film || !/Failed to load resource.*404/.test(e)), []);
  });
}
