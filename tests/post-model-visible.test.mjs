import { capabilitySkip } from "./capabilities.mjs";
import { fileURLToPath } from "node:url";
// Instrument only the test bundle; boot, PJAX, GPU gates and rendering stay real.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { startFixture, openPage, waitLive } from "./harness.mjs";

const timeout = 180000;
let fixture, browser, server, bundle;

const hardwareSkip = capabilitySkip("hardware");
before(async () => {
  if (hardwareSkip) return;
  const source = await readFile(new URL("../src/scene/index.ts", import.meta.url), "utf8");
  const mount = "const scene = new ArchiveScene(host, options);";
  assert.ok(source.includes(mount), "instrument the production scene mount");
  const instrumentation = `
    window.postVisibilityTest = { scene, glErrors: [], fallback: null, introCalls: 0,
      applied: false, events: [], draw: 0, drawSerial: 0, beforeApply: null };
    const intro = scene.playIntro;
    scene.playIntro = function () {
      window.postVisibilityTest.introCalls++;
      return intro.call(this);
    };
    const pause = scene.pause;
    scene.pause = function () {
      const result = pause.call(this);
      const test = window.postVisibilityTest;
      if (test.fallback && !test.applied) {
        // The policy already decided in settled archive. Delay only the test's
        // render application to exercise the paused replacement boundary; detail
        // and pause themselves are no longer eligible quality-policy inputs.
        test.beforeApply = { width: this.renderer.domElement.width,
          height: this.renderer.domElement.height, scale: this.qualityScale };
        test.applied = true;
        this.applyGovernorQuality();
      }
      return result;
    };
    const drawFrame = scene.drawFrame;
    scene.drawFrame = function (...args) {
      const test = window.postVisibilityTest;
      const previous = test.draw;
      test.draw = ++test.drawSerial;
      try { return drawFrame.apply(this, args); }
      finally { test.draw = previous; }
    };
    const resize = scene.resize;
    scene.resize = function () {
      const test = window.postVisibilityTest;
      if (test.applied) test.events.push({ kind: 'resize', draw: test.draw,
        paused: this.paused, scale: this.qualityScale });
      return resize.call(this);
    };
    const update = scene.update;
    scene.update = function (...args) {
      const result = update.apply(this, args);
      const test = window.postVisibilityTest;
      if (test.applied) test.events.push({ kind: 'draw', draw: test.draw,
        paused: this.paused, scale: this.qualityScale, width: this.renderer.domElement.width,
        height: this.renderer.domElement.height });
      const error = this.renderer.getContext().getError();
      if (error) window.postVisibilityTest.glErrors.push(error);
      return result;
    };`;
  bundle = await build({
    stdin: { contents: source.replace(mount, mount + instrumentation),
      resolveDir: fileURLToPath(new URL("../src/scene/", import.meta.url)), loader: "ts" },
    bundle: true, write: false, format: "esm", target: "es2022",
  });
  fixture = await startFixture({ cassette: true });
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

// Keep the desktop two-column composition and full, unskipped animation on GPU;
// the software-renderer suite is not a timing substitute for this regression.
describe("post canvas remains visible after its reveal and pause", { skip: hardwareSkip }, () => {
  for (const quality of ["high", "medium"]) {
    test(`${quality}: settled severe fallback preserves atomic paused replacement`, { timeout }, async t => {
      const { context, page, errors } = await openPage(browser, {
        boot: true, quality, viewport: { width: 1280, height: 720 },
      });
      page.setDefaultTimeout(timeout);
      const warnings = [];
      page.on("console", message => {
        if (message.type() === "warning" && /WebGL|copyTextureToTexture|GL_INVALID|framebuffer/i.test(message.text()))
          warnings.push(message.text());
      });
      try {
        await page.route("https://player.bilibili.com/**", route => route.fulfill({ contentType: "text/html", body: "" }));
        await page.route(/\/scene\.[^/]*js$/, route => route.fulfill({
          contentType: "text/javascript", body: bundle.outputFiles[0].text,
        }));
        await page.goto(server.origin + "/?rl-debug=perf");
        await waitLive(page);
        // Do not skip or seek the boot or scene intro: reproduce the user's entry.
        await page.waitForFunction(() => window.postVisibilityTest.introCalls === 1 &&
          window.postVisibilityTest.scene.introStart === null &&
          !document.documentElement.classList.contains("rl-booting"));
        await page.addStyleTag({ content: "#rl-perf { display: none !important; }" });
        await page.waitForFunction(() => window.postVisibilityTest.scene.cameraSettled);
        const fallback = await page.evaluate(() => {
          const { scene } = window.postVisibilityTest;
          const governor = scene.governor;
          const original = scene.getQuality();
          // Drive the last lever in isolation. Keep the actual high/medium
          // shader path and 4x AA intact for the paused resize regression.
          governor.setPreference("auto");
          governor.setTransmission("full");
          governor.setAntialias("4x");
          governor.lockQuality({ level: "medium", scale: 1, capture: 1,
            effects: { depthOfField: 0, aoSamples: 0, shadows: 0, msaa: 4 } });
          governor.input();
          const start = performance.now();
          const budget = governor.state().budget;
          const changes = [];
          for (let elapsed = 0; elapsed <= 2000; elapsed += 50) {
            const now = start + elapsed;
            governor.setSamplingEligible(true);
            governor.sample(budget * 2, now);
            if (governor.update(now, true)) changes.push(elapsed);
          }
          governor.lockQuality({ ...original, scale: governor.state().scale });
          const { level, scale, capture } = scene.governor.state();
          window.postVisibilityTest.fallback = { level, scale, capture };
          scene.governor.setSamplingEligible(false);
          return { changes, quality: { level, scale, capture }, appliedScale: scene.qualityScale };
        });
        assert.deepEqual(fallback.changes, [2000], "two full active overload windows are required");
        assert.deepEqual(fallback.quality, { level: quality, scale: .92, capture: 1 });
        assert.equal(fallback.appliedScale, 1, "test holds render application until the paused boundary");
        const canvas = await page.locator("#rl-scene canvas").elementHandle();
        const point = await page.evaluate(() => {
          const { scene } = window.postVisibilityTest;
          const rect = scene.selectedCardRect();
          for (let y = rect.top + 5; y < rect.bottom; y += 10) {
            for (let x = rect.left + 5; x < rect.right; x += 10) {
              const cell = scene.pickCell(x, y);
              if (cell?.lane === scene.selectedCell.lane && cell?.row === scene.selectedCell.row &&
                  document.elementFromPoint(x, y) === scene.renderer.domElement) return { x, y };
            }
          }
          throw new Error("selected card has no exposed hit point");
        });
        await page.mouse.click(point.x, point.y);
        await page.locator("article.rl-reader").waitFor();
        assert.deepEqual(await page.evaluate(() => window.postVisibilityTest.fallback),
          { level: quality, scale: .92, capture: 1 }, "settled fallback retains tier and capture");
        await page.waitForFunction(() => window.postVisibilityTest.scene.paused);
        const state = await page.evaluate(() => window.__rlPerf().state);
        assert.equal(state.quality, quality);
        assert.equal(state.governor.scale, .92, "the settled fallback is retained after pause");
        assert.equal(state.msaa, 4);
        assert.equal(await page.evaluate(() => window.postVisibilityTest.scene.bokeh.enabled), true,
          "inspection retains Bokeh even with archive depth of field off");
        await page.waitForFunction(() => {
          const test = window.postVisibilityTest;
          return test.events.some(event => event.kind === "draw" && event.paused && event.scale === .92);
        });
        const replacement = await page.evaluate(() => {
          const { events, beforeApply } = window.postVisibilityTest;
          return { events, beforeApply };
        });
        const resizes = replacement.events.filter(event => event.kind === "resize");
        assert.ok(resizes.length > 0, "the fallback actually resizes the drawing buffer");
        for (const resize of resizes) {
          assert.ok(resize.draw > 0, "resize occurs inside an admitted drawFrame");
          assert.equal(resize.paused, true);
          const draw = replacement.events.find(event => event.kind === "draw" && event.draw === resize.draw);
          assert.ok(draw, "the same drawFrame immediately paints the resized buffer");
          assert.equal(draw.paused, true);
          assert.equal(draw.scale, .92);
          assert.ok(draw.width < replacement.beforeApply.width || draw.height < replacement.beforeApply.height,
            "the replacement uses the smaller drawing buffer");
        }
        const cdp = await context.newCDPSession(page);
        const frames = [];
        // Read compositor images: a non-preserved WebGL backbuffer can legally
        // be empty after presentation even while the displayed canvas is fine.
        for (const delay of [0, 250, 750, 1000]) {
          if (delay) await page.waitForTimeout(delay);
          frames.push(await cdp.send("Page.captureScreenshot", { format: "png" }));
        }
        await cdp.detach();
        const samples = await page.evaluate(async frames => {
          const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
          const result = [];
          for (const frame of frames) {
            const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${frame.data}`)).blob());
            canvas.width = image.width; canvas.height = image.height;
            ctx.drawImage(image, 0, 0);
            const regions = {};
            for (const [name, region] of Object.entries({
              model: [.08, .28, .30, .34], array: [.04, .72, .34, .15],
            })) {
              const [x, y, w, h] = region;
              const pixels = ctx.getImageData(Math.floor(x * image.width), Math.floor(y * image.height),
                Math.floor(w * image.width), Math.floor(h * image.height)).data;
              let sum = 0, square = 0;
              for (let i = 0; i < pixels.length; i += 4) {
                const value = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
                sum += value; square += value * value;
              }
              const mean = sum / (pixels.length / 4);
              regions[name] = { mean, deviation: Math.sqrt(Math.max(0, square / (pixels.length / 4) - mean * mean)) };
            }
            result.push(regions);
            image.close();
          }
          return result;
        }, frames);
        t.diagnostic(`${quality} compositor samples after pause: ${JSON.stringify(samples)}`);
        for (const sample of samples) for (const [name, region] of Object.entries(sample)) {
          assert.ok(region.mean > 2 && region.deviation > 1,
            `${name} remains painted after reveal and resolution change: ${JSON.stringify(region)}`);
        }
        assert.ok(await canvas.evaluate(element => element.isConnected), "PJAX retains the same canvas");
        assert.deepEqual(await page.evaluate(() => window.postVisibilityTest.glErrors), []);
        assert.deepEqual(warnings, []);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
});
