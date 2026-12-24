import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture, waitLive } from "./harness.mjs";
import { capabilitySkip } from "./capabilities.mjs";
import { exposeScene } from "./film-harness.mjs";

const skip = capabilitySkip("hardware");
let fixture;
before(async () => { if (!skip) fixture = await startFixture({ cassette: true }); });
after(() => fixture?.close());

async function open(t, quality, height = 1000) {
  const { context, page, errors } = await openPage(fixture.browser, { quality, viewport: { width: 1920, height } });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await exposeScene(page);
  await page.addInitScript(quality => localStorage.setItem("rl-settings", JSON.stringify({ quality, theme: "light" })), quality);
  await page.goto(fixture.server.origin);
  await waitLive(page);
  // Preserve PJAX and layout while sampling just the composited scene.
  await page.addStyleTag({ content: "body > *:not(#rl-scene) {visibility:hidden!important}" });
  return page;
}

async function sample(page, frame = null) {
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(async ({ png, frame }) => {
    const image = await createImageBitmap(await (await fetch("data:image/png;base64," + png)).blob());
    const { width: w, height: h } = image;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    image.close();
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const green = (x, y) => pixels[4 * (y * w + x) + 1];

    if (frame) {
      // The wall edge stretches across the right side. A median across
      // columns rejects isolated vertical card edges and the moving shadow.
      let step = 0;
      // Look around the horizon, above the emerging foreground row.
      for (let y = h * .2; y < h * .4; y++) {
        const changes = [];
        for (let x = w * .75; x < w; x += 8) changes.push(green(x, y) - green(x, y - 1));
        step = Math.max(step, Math.abs(changes.sort((a, b) => a - b)[changes.length >> 1]));
      }
      return { step, corner: green(w - 1, 0) };
    }

    // RMS of the horizontal second difference isolates high frequencies.
    function sharpness(left, top, right, bottom) {
      let sum = 0, count = 0;
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        sum += (2 * green(x, y) - green(x - 1, y) - green(x + 1, y)) ** 2;
        count++;
      }
      return Math.sqrt(sum / count);
    }
    // X-010's label and rotor faces on the left, unobstructed rack on the right.
    const face = sharpness(155, 300, 720, 700);
    const rack = sharpness(960, 500, 1900, 975);
    // Sample clear sky at 15% height, just inside the transparent post band.
    const sky = Math.round(h * .15);
    // Follow the first 80px of the transition down from the clear sky.
    // Horizontal averaging suppresses texture and single-pixel aliasing.
    const bands = [];
    for (let y = 200; y < 990; y++) {
      let total = 0;
      for (let x = 950; x < 1900; x++) total += Math.abs(green(x, y) - green(x, sky));
      bands.push(total / 950);
    }
    const start = bands.findIndex(v => v > .1);
    const fade = bands.slice(start, start + 81);
    const step = Math.max(...fade.map((v, i) => Math.abs(v - (fade[i - 1] ?? 0))));
    return { face, rack, start, step, fade: fade.filter((_, i) => i % 20 === 0) };
  }, { png, frame });
}

for (const height of [1000, 1080]) {
  test(`1920×${height} Film opening has no horizontal wall seam`, { skip }, async t => {
    const page = await open(t, "medium", height);
    await page.evaluate(async () => {
      scene.playIntro();
      scene.pause();
      await scene.drainGPU();
    });
    for (const frame of [675, 680, 683, 685, 705, 720]) {
      await page.evaluate(async f => {
        scene.drawFrame(scene.introStart + (f - 673) / 25);
        await scene.drainGPU();
      }, frame);
      const { step, corner } = await sample(page, frame);
      assert.ok(corner > 210 && step <= 3, `F${frame} green channel step ${step}, corner ${corner}`);
    }
  });
}

for (const quality of ["low", "medium", "high"]) {
  test(`${quality} Film fades to the backdrop and keeps the paused cassette sharp`, { skip }, async t => {
    const page = await open(t, quality);
    const home = await sample(page);
    assert.equal(await page.evaluate(() => scene.bokeh.enabled), quality === "high");
    await page.evaluate(() => {
      const gl = scene.renderer.getContext(), compile = gl.compileShader;
      window.compiles = 0;
      gl.compileShader = function (...args) { compiles++; return compile.apply(this, args); };
      // Advance the real route springs by a fixed step per admitted frame.
      const update = scene.update;
      scene.update = function (time, ...args) {
        this.last = time - .16;
        return update.call(this, time, ...args);
      };
      return Rhine.navigate(scene.options.index.records.find(r => r.id === "X-010").url);
    });
    await page.waitForFunction(() => scene.paused && scene.detail > .99 && !scene.raf);
    for (const dark of [true, false]) {
      await page.evaluate(dark => scene.setTheme(dark), dark);
      await page.waitForFunction(dark => scene.themeAmount === Number(dark) && !scene.raf && !scene.pendingDrawTimer, dark);
      const post = await sample(page);
      const info = JSON.stringify({ dark, ...post });
      t.diagnostic(info);
      assert.ok(post.start > 0 && post.fade.length === 5 && post.step < 1.5, info);
      assert.ok(post.fade.at(-1) > .5 && post.fade.every((v, i) => !i || v >= post.fade[i - 1] - .3), info);
      assert.equal(await page.evaluate(() => scene.bokeh.enabled), quality !== "low");
      assert.ok(await page.evaluate(async () => {
        const last = scene.lastSubmittedFrame;
        for (let i = 0; i < 5; i++) {
          await new Promise(requestAnimationFrame);
          if (scene.raf || scene.lastSubmittedFrame !== last) return false;
        }
        return true;
      }), "paused post stays idle");
      if (quality !== "low") {
        // Render the identical camera, lights and geometry without Bokeh
        // to distinguish depth filtering from the change in framing or fog.
        await page.evaluate(() => {
          scene.bokeh.enabled = false;
          try { scene.composer.render(); }
          finally { scene.bokeh.enabled = true; }
        });
        const sharp = await sample(page);
        assert.ok(post.face > 2 && post.face > .95 * sharp.face, `cassette lost detail vs ${sharp.face}`);
        assert.ok(post.rack < .8 * Math.min(home.rack, sharp.rack),
          `rack ${post.rack}, Home ${home.rack}, unfiltered ${sharp.rack}`);
      }
    }
    await page.evaluate(() => Rhine.navigate("/"));
    await page.waitForFunction(() => !scene.paused && scene.mode === "archive" && scene.detail < .001);
    assert.equal(await page.evaluate(() => compiles), 0);
    assert.equal(await page.evaluate(() => scene.bokeh.enabled), quality === "high");
  });
}
