import { fileURLToPath } from "node:url";
// Test-only scene instrumentation: no seeking/debug API is shipped in the bundle.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { startFixture, openPage } from "./harness.mjs";

test("boot entry hands its selected card to the live track without a second seek", async t => {
  const source = await readFile(new URL("../src/scene/index.ts", import.meta.url), "utf8");
  const mount = "const scene = new ArchiveScene(host, options);";
  assert.ok(source.includes(mount), "instrument the actual production scene mount");
  const instrumentation = `
    window.relocateTest = { scene, calls: [] };
    for (const name of ['select', 'selectIndex', 'setMode', 'playIntro']) {
      const original = scene[name];
      scene[name] = function (...args) {
        window.relocateTest.calls.push({ name, args });
        const result = original.apply(this, args);
        if (name === 'playIntro') {
          // The real boot callback starts the intro. Only its RAF is replaced
          // with explicit frame times; readiness, rendering and GPU gates stay real.
          this.pause();
          this.resume = () => {};
        }
        return result;
      };
    }`;
  const bundle = await build({
    stdin: { contents: source.replace(mount, mount + instrumentation),
      resolveDir: fileURLToPath(new URL("../src/scene/", import.meta.url)), loader: "ts" },
    bundle: true, write: false, format: "esm", target: "es2022",
  });
  const fixture = await startFixture();
  const { browser, server } = fixture;
  try {
    // Same 16:9 composition as the report, with fewer SwiftShader pixels.
    const { context, page, errors } = await openPage(browser, {
      boot: true, viewport: { width: 480, height: 270 },
    });
    await page.route(/\/scene\.[^/]*js$/, route => route.fulfill({
      contentType: "text/javascript", body: bundle.outputFiles[0].text,
    }));
    await page.goto(server.origin + "/");
    await page.locator("#rl-boot button").first().click();
    await page.waitForFunction(() => window.relocateTest?.scene.introStart !== null &&
      window.relocateTest?.scene.preparing === false &&
      !document.documentElement.classList.contains("rl-booting"), null, { timeout: 180000 });
    const result = await page.evaluate(async () => {
      const { scene, calls } = window.relocateTest;
      scene.pause();
      await scene.drainGPU();
      // Seed the scene clock as well as the intro epoch: idle wave phase and
      // its activation must not depend on SwiftShader preparation duration.
      const start = 0;
      scene.introStart = scene.last = scene.lastInteraction = start;
      const frames = [];
      // Cinematic state is authored from absolute time. Approach the handoff,
      // then submit adjacent 60 Hz frames, waiting for each real GPU fence.
      for (const offset of [4.95, 5.05, 5.066666666666666,
        5.083333333333334, 5.1000000000000005, 5.116666666666667]) {
        scene.drawFrame(start + offset);
        await scene.drainGPU();
        const center = scene.model.position.clone();
        center.y += 1.85;
        center.project(scene.camera);
        frames.push({ offset, cinematic: scene.introStart !== null,
          position: scene.camera.position.toArray(), target: scene.cameraAim.toArray(),
          model: scene.model.position.toArray(), screen: [(center.x + 1) * 960, (1 - center.y) * 540] });
      }
      return { frames, calls, selected: { ...scene.selectedCell } };
    });
    assert.notEqual(result.selected.lane, 2, "exercise a nonzero lateral track offset");
    const index = result.frames.findIndex(frame => !frame.cinematic);
    assert.ok(index > 0, "cross the actual drawFrame intro-completion branch");
    const previous = result.frames[index - 1], next = result.frames[index];
    const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
    const displacement = {
      camera: distance(previous.position, next.position),
      target: distance(previous.target, next.target),
      model: distance(previous.model, next.model),
      screen: distance(previous.screen, next.screen),
    };
    t.diagnostic(`60 Hz handoff displacement: ${JSON.stringify(displacement)}; screen normalized to 1920×1080`);
    assert.ok(displacement.model < .01, "the selected card stays in the same world-space track and wave phase");
    assert.ok(displacement.camera < .1, "the camera does not start another large seek");
    assert.ok(displacement.target < .1, "the camera aim stays continuous");
    // Retain the authored camera's small live-anchor adjustment (< 1 CSS px
    // at 960×540), rather than demanding a frozen image across the handoff.
    assert.ok(displacement.screen < 2, "the selected card does not jump on screen");
    assert.equal(result.calls.filter(call => call.name === "playIntro").length, 1);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await fixture.close();
  }
});
