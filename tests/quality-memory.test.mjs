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
      const scenario = window.calibrationScenario;
      if (scenario) {
        const draw = scene.hiddenFrame;
        const frames = window.qualityMemoryTest.frames = [];
        scene.hiddenFrame = async function (view, dark) {
          await draw.call(this, view, dark);
          if (!this.measuring) return;
          const high = this.activeLevel === "high";
          frames.push([this.activeLevel, view, this.visit?.lighting.blend, this.bokeh.enabled, this.governor.memory().level]);
          // Keep real draws and drains, control only the policy input and interruption.
          this.lastGPUFrameTime = high && scenario === "over" ? 16 : 5;
          if (!high) return;
          if (scenario === "deadline") this.gateDeadline = performance.now();
          if (scenario === "released") {
            await new Promise(resolve => setTimeout(resolve, this.gateDeadline - performance.now() + 50));
            window.qualityMemoryTest.earlyReveal = document.documentElement.classList.contains("rl-live");
          }
          if (scenario === "hidden") Object.defineProperty(document, "hidden", { value: true });
          if (scenario === "pending") this.setTransmission("half");
        };
      }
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

for (const version of [6, 5]) {
  test(`quality memory v${version}: ${version === 6 ? "compile and warm without measurement" : "discard obsolete calibration result"}`,
    { skip: hardwareSkip, timeout: 180000 }, async t => {
      const saved = version === 6 ? { version, level: "medium", scale: .76, capture: .5 }
        : { version, level: "high", scale: 1, capture: 1 };
      const { context, page, errors } = await openPage(browser, { quality: "auto", viewport: sceneViewport });
      try {
        await context.addInitScript(saved => {
          const gl = document.createElement("canvas").getContext("webgl2");
          const extension = gl.getExtension("WEBGL_debug_renderer_info");
          const renderer = String(gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
          const ratio = Math.min(devicePixelRatio, 1.5);
          const pixels = Math.floor(innerWidth * ratio) * Math.floor(innerHeight * ratio);
          const key = `rl-quality:v${saved.version}:${renderer}:${Math.round(pixels / 500000)}:${Math.round(devicePixelRatio * 4)}`;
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
          const start = performance.getEntriesByName("rl:prepare compile start")[0].startTime;
          const end = performance.getEntriesByName("rl:scene ready")[0].startTime;
          return { elapsed: end - start, gateRemaining: scene.gateDeadline - end, measurements, quality: scene.getQuality(), marks: performance.getEntriesByType("mark")
            .filter(mark => mark.name.startsWith("rl:prepare")).map(mark => ({ name: mark.name, detail: mark.detail })),
            remembered: JSON.parse(localStorage.getItem(scene.qualityStorageKey)) };
        });
        const measured = result.marks.find(mark => mark.name === "rl:prepare measured");
        assert.ok(result.marks.some(mark => mark.name === "rl:prepare compile end"));
        assert.ok(result.marks.some(mark => mark.name === "rl:prepare warm"));
        if (version === 6) {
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
          t.diagnostic(JSON.stringify({ elapsed: result.elapsed, gateRemaining: result.gateRemaining, ...measured.detail }));
          assert.ok(result.measurements > 0, "v5 must not bypass real calibration");
          assert.equal(result.marks.find(mark => mark.name === "rl:prepare compile start").detail.level, "medium");
          assert.equal(result.remembered.version, 6);
          assert.deepEqual(measured.detail.shots, ["seek", "detail"]);
          assert.equal(result.remembered.level, result.quality.level);
          if (result.remembered.level === "high") assert.ok(measured.detail.highMs > 0);
        }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
}

for (const scenario of ["pass", "over", "deadline", "released", "hidden", "pending"]) {
  test(`live high verification: ${scenario}`, { skip: hardwareSkip || capabilitySkip("gpuTimer") }, async t => {
    const { context, page, errors } = await openPage(browser, { quality: "auto", viewport: sceneViewport });
    try {
      await context.addInitScript(value => { window.calibrationScenario = value; }, scenario);
      await page.route(/\/scene\.[^/]*js$/, route => route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text }));
      await page.goto(server.origin + "/?rl-debug=perf");
      await page.waitForFunction(() => {
        const scene = window.qualityMemoryTest?.scene;
        return scene && !scene.preparing && !scene.pendingQuality;
      });
      const result = await page.evaluate(() => {
        const { scene, frames } = window.qualityMemoryTest;
        const end = performance.getEntriesByName("rl:scene ready")[0].startTime;
        const elapsed = end - performance.getEntriesByName("rl:prepare compile start")[0].startTime;
        return { frames, elapsed, gateRemaining: scene.gateDeadline - end, earlyReveal: window.qualityMemoryTest.earlyReveal,
          applied: scene.getQuality(), ao: scene.aoKernelSize, shadows: scene.light.shadow.mapSize.x,
          memory: JSON.parse(localStorage.getItem(scene.qualityStorageKey)) };
      });
      const pass = scenario === "pass";
      if (pass) t.diagnostic(JSON.stringify({ elapsed: result.elapsed, gateRemaining: result.gateRemaining }));
      if (scenario === "released") assert.equal(result.earlyReveal, false);
      const level = pass ? "high" : "medium";
      assert.equal(result.frames.length, pass || scenario === "over" ? 12 : 7);
      for (const [i, frame] of result.frames.entries()) {
        const detail = i % 6 >= 3;
        assert.deepEqual(frame, [i < 6 ? "medium" : "high", detail ? "detail" : "seek", 0, detail || i >= 6, "medium"]);
      }
      assert.equal(result.applied.level, level);
      assert.equal(result.applied.capture, scenario === "pending" ? .5 : pass ? 1 : .75);
      assert.equal(result.ao, pass ? 32 : 16);
      assert.equal(result.shadows, pass ? 2048 : 1024);
      assert.equal(result.memory.level, level);
      assert.equal(result.memory.capture, pass ? 1 : .75);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
