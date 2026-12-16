import test from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage, waitLive } from "./harness.mjs";
import { assertDraws, exposeScene, monitorFrames } from "./film-harness.mjs";

test("F744–792 hands the selected card to the live track without a second seek", async t => {
  const fixture = await startFixture();
  t.after(() => fixture.close());
  const { page, errors } = await openPage(fixture.browser, {
    boot: true, viewport: { width: 480, height: 270 },
  });
  await exposeScene(page);
  await page.goto(fixture.server.origin + "/");
  await page.locator("#rl-boot button").first().click();
  await waitLive(page);
  await page.waitForFunction(() => !document.documentElement.classList.contains("rl-booting"));
  assert.equal(await page.evaluate(() => scene.introStart), null, "skipping the logo also skips the seek");
  await page.evaluate(monitorFrames);
  const result = await page.evaluate(async () => {
    scene.playIntro();
    scene.pause();
    await scene.drainGPU();
    const start = scene.introStart;
    if (start === null) throw Error("The intro did not start");
    const frames = [];
    // Wait for the real fences but drive the production draw clock at 25 fps.
    // Include adjacent subframes around the exact handoff to detect even a small step.
    const samples = [673, ...Array.from({ length: 48 }, (_, i) => 744 + i),
      791.99, 792.01, 793, 794, 795, 796];
    for (const f of samples) {
      scene.drawFrame(start + (f - 673) / 25);
      await scene.drainGPU();
      const rect = scene.selectedCardRect();
      frames.push({ f, cinematic: scene.introStart !== null, mode: scene.mode, detail: scene.detail,
        lift: scene.lift.value, fov: scene.camera.fov, camera: scene.camera.position.toArray(),
        aim: scene.cameraAim.toArray(), orientation: scene.camera.quaternion.toArray(),
        model: scene.model.position.toArray(), track: [scene.columnCamera.value, scene.rail.value],
        rect: [rect.x, rect.y, rect.width, rect.height], mean: film.frames.at(-1)?.mean });
    }
    return { frames, monitor: film, selected: { ...scene.selectedCell } };
  });
  // At F673 the travelling light has yet to reach the dark rack.
  assertDraws(result.monitor, 3);
  assert.notEqual(result.selected.lane, 2, "exercise a nonzero lateral track offset");
  const { frames } = result;
  assert.ok(frames.every(frame => frame.cinematic === (frame.f < 792) && frame.mode === "archive" && !frame.detail));
  const i = frames.findIndex(frame => !frame.cinematic);
  const previous = frames[i - 1];
  assert.ok(Math.abs(previous.lift - .4) < .001);
  assert.ok(Math.abs(frames[0].fov - previous.fov) > .1, "the opening lens actually moved");
  const distance = (a, b) => Math.hypot(...a.map((value, j) => value - b[j]));
  for (const frame of frames.slice(i)) {
    const deltas = Object.fromEntries(["camera", "aim", "orientation", "model", "track", "rect"]
      .map(key => [key, distance(previous[key], frame[key])]));
    deltas.fov = Math.abs(frame.fov - previous.fov);
    deltas.mean = Math.abs(frame.mean - previous.mean);
    if (frame === frames[i]) t.diagnostic(`F792 displacement ${JSON.stringify(deltas)}`);
    assert.ok(Math.abs(frame.lift - .4) < .001);
    assert.ok(deltas.camera < .01 && deltas.aim < .01 && deltas.orientation < .001 &&
      deltas.model < .01 && deltas.track < .001 && deltas.rect < .5 && deltas.fov < .01 && deltas.mean < 1,
      `F${frame.f} displacement ${JSON.stringify(deltas)}`);
  }
  assert.deepEqual(errors, []);
});
