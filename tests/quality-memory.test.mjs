import { capabilitySkip } from "./capabilities.mjs";
import { fileURLToPath } from "node:url";
// Real scene preparation: a valid stable baseline skips the cold calibration burst.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { startFixture, openPage, sceneViewport } from "./harness.mjs";

let fixture, browser, server, bundle;
const hardwareSkip = capabilitySkip("hardware");
before(async () => {
  if (hardwareSkip) return;
  const source = await readFile(new URL("../src/scene/index.ts", import.meta.url), "utf8");
  const mount = "const scene = new ArchiveScene(host, options);";
  assert.ok(source.includes(mount));
  bundle = await build({
    stdin: { contents: source.replace(mount, mount + `
      window.qualityMemoryTest = { scene, measurements: 0 };
      const measure = scene.measureCapture;
      scene.measureCapture = function (...args) {
        window.qualityMemoryTest.measurements++;
        return measure.apply(this, args);
      };`), resolveDir: fileURLToPath(new URL("../src/scene/", import.meta.url)), loader: "ts" },
    bundle: true, write: false, format: "esm", target: "es2022",
  });
  fixture = await startFixture();
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

for (const version of [5, 4]) {
  test(`quality memory v${version}: ${version === 5 ? "compile and warm without measurement" : "discard obsolete calibration result"}`,
    { skip: hardwareSkip, timeout: 180000 }, async () => {
      const saved = { version, level: "medium", scale: .76, capture: .5 };
      const { context, page, errors } = await openPage(browser, { quality: "auto", viewport: sceneViewport });
      try {
        await context.addInitScript(saved => {
          const gl = document.createElement("canvas").getContext("webgl2");
          const extension = gl.getExtension("WEBGL_debug_renderer_info");
          const renderer = String(gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
          const ratio = Math.min(devicePixelRatio, 1.5);
          const pixels = Math.floor(innerWidth * ratio) * Math.floor(innerHeight * ratio);
          const key = `rl-quality:v5:${renderer}:${Math.round(pixels / 500000)}:${Math.round(devicePixelRatio * 4)}`;
          localStorage.setItem(key, JSON.stringify(saved));
          gl.getExtension("WEBGL_lose_context")?.loseContext();
        }, saved);
        await page.route(/\/scene\.[^/]*js$/, route => route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text }));
        await page.goto(server.origin + "/?rl-debug=perf");
        await page.waitForFunction(() => window.qualityMemoryTest?.scene && !window.qualityMemoryTest.scene.preparing,
          null, { timeout: 180000 });
        const result = await page.evaluate(async () => {
          const { scene, measurements } = window.qualityMemoryTest;
          await scene.ready;
          return { measurements, quality: scene.getQuality(), marks: performance.getEntriesByType("mark")
            .filter(mark => mark.name.startsWith("rl:prepare")).map(mark => ({ name: mark.name, detail: mark.detail })),
            remembered: JSON.parse(localStorage.getItem(scene.qualityStorageKey)) };
        });
        const measured = result.marks.find(mark => mark.name === "rl:prepare measured");
        assert.ok(result.marks.some(mark => mark.name === "rl:prepare compile end"));
        assert.ok(result.marks.some(mark => mark.name === "rl:prepare warm"));
        if (version === 5) {
          assert.equal(result.measurements, 0);
          assert.equal(measured.detail.skipped, "remembered locked quality");
          assert.equal(result.quality.level, saved.level);
          assert.equal(result.quality.scale, saved.scale);
          assert.equal(result.quality.capture, saved.capture);
          const intro = await page.evaluate(() => {
            const { scene } = window.qualityMemoryTest;
            scene.pause();
            const before = { state: scene.governor.state(), samples: scene.liveSamples };
            scene.playIntro();
            const active = scene.introStart !== null;
            // Even valid, very expensive completion callbacks must be ignored during intro.
            for (let frame = 0; frame < 8; frame++) scene.measureGPUFrame(10000, performance.now(), false);
            const after = { state: scene.governor.state(), samples: scene.liveSamples };
            scene.pause();
            return { active, before, after };
          });
          assert.equal(intro.active, true, "exercise the production cinematic intro path");
          assert.equal(intro.after.samples, intro.before.samples);
          assert.equal(intro.after.state.gpuP75, intro.before.state.gpuP75, "intro never enters GPU-fit samples");
          assert.equal(intro.after.state.scale, saved.scale);
          assert.equal(intro.after.state.capture, saved.capture);
        } else {
          assert.ok(result.measurements > 0, "v4 must not bypass real calibration");
          assert.equal(result.marks.find(mark => mark.name === "rl:prepare compile start").detail.level, "medium");
          assert.equal(result.remembered.version, 5);
        }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
}
