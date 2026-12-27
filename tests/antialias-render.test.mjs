import { getCapabilities } from "./capabilities.mjs";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage, waitLive } from "./harness.mjs";

const timeout = 300000;
const viewport = { width: 320, height: 180 };
const preferences = ["auto", "4x", "2x", "smaa", "off"];
const defaults = { high: 4, medium: 4, low: 0 };
let fixture, browser, server, loggedTimerSkip = false;

before(async () => {
  fixture = await startFixture({ cassette: true });
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

function assertTiming(frame, quality) {
  assert.ok(frame?.gpu?.scene > 0, "beauty timing is available");
  if (quality !== "low") assert.ok(frame?.gpu?.output > 0, "high and medium use the composer");
}

async function capture(page, quality, requested, smaa = false) {
  const maxSamples = getCapabilities()?.maxSamples ?? await page.evaluate(() => {
    const gl = document.querySelector("#rl-scene canvas").getContext("webgl2");
    return gl.getParameter(gl.MAX_SAMPLES);
  });
  const samples = Math.min(requested, maxSamples);
  const antialias = quality === "low" ? "native" : smaa ? "smaa" : samples ? `${samples}x` : "off";
  await page.waitForFunction(({ quality, samples, antialias }) => {
    const state = window.__rlPerf().state;
    const render = JSON.parse(state.renderQuality);
    return state.quality === quality && state.msaa === samples && render.sceneSamples === samples &&
      state.antialias === antialias && render.antialias === antialias;
  }, { quality, samples, antialias }, { timeout });
  const result = await page.evaluate(async () => {
    const capture = await window.__rlScene.capture({ dark: true, time: 60 });
    const canvas = document.querySelector("#rl-scene canvas");
    const gl = canvas.getContext("webgl2");
    return {
      capture, state: window.__rlPerf().state,
      contextAA: gl.getContextAttributes().antialias,
      maxSamples: gl.getParameter(gl.MAX_SAMPLES), error: gl.getError(),
    };
  });
  assert.equal(result.error, 0);
  assert.equal(result.capture.antialias, antialias);
  assert.equal(result.state.quality, quality);
  assert.equal(result.state.msaa, samples);
  assert.equal(result.state.fast, quality === "low", "only low uses the direct renderer");
  assert.equal(result.capture.renderQuality.msaa, samples);
  assert.equal(result.capture.renderQuality.sceneSamples, samples);
  assert.deepEqual(result.capture.renderQuality.composerSamples, [0, 0]);
  assert.equal(result.contextAA, true, "all preferences retain native canvas AA");
  assert.ok(samples <= result.maxSamples, "scene samples respect renderer capability");
  if (getCapabilities()?.timer.verified) assertTiming(result.capture.frame, quality);
  else if (!loggedTimerSkip) {
    loggedTimerSkip = true;
    console.log("Skipping GPU timer assertions: GPU timer not verified");
  }
  assert.equal(Object.hasOwn(result.capture.frame.cpuStages ?? {}, "smaa"), smaa, "SMAA only runs when requested on composer tiers");
  if (quality === "low") {
    assert.equal(result.capture.frame?.gpu?.output, undefined, "low never runs the composer output");
  }
  assert.equal(result.capture.programsAfter, result.capture.programsBefore, "capture uses prepared shaders");
  await page.waitForFunction(samples =>
    new RegExp(`msaa\\s+${samples}\\b`, "i").test(document.querySelector("#rl-perf")?.textContent ?? ""),
  samples, { timeout });
  return result.capture;
}

describe("setting-based scene MSAA", () => {
  for (const quality of ["high", "medium"]) {
    test(`${quality} defaults to 4x and AA overrides reuse prepared programs`, { timeout }, async () => {
      const { context, page, errors } = await openPage(browser, { quality, viewport });
      page.setDefaultTimeout(timeout);
      try {
        await page.goto(`${server.origin}/?rl-debug=perf`);
        await waitLive(page);
        const initial = await capture(page, quality, defaults[quality]);
        const programs = initial.programsAfter;
        const canvas = await page.locator("#rl-scene canvas").elementHandle();
        await page.locator('[data-rl-action="settings"]').click();
        const select = page.locator('select[name="antialias"]');
        assert.equal(await select.inputValue(), "auto");
        assert.deepEqual(await select.locator("option").evaluateAll(options => options.map(option => option.value)), preferences);
        for (const preference of ["off", "2x", "4x", "off", "4x", "2x", "auto"]) {
          await select.selectOption(preference);
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).antialias), preference);
          const samples = preference === "auto" ? defaults[quality] : preference === "off" ? 0 : Number(preference[0]);
          const current = await capture(page, quality, samples);
          assert.equal(current.programsBefore, programs, `${preference}: changing AA does not add programs`);
          assert.equal(current.programsAfter, programs, `${preference}: rendering does not add programs`);
          assert.ok(await canvas.evaluate(element => element.isConnected), "AA switches keep the same canvas/context");
        }
        for (let i = 0; i < 2; i++) {
          await select.selectOption("smaa");
          const active = await capture(page, quality, 0, true);
          assert.equal(active.programsAfter, programs + 3, "three exclusive SMAA passes");
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).antialias), "smaa");
          await select.selectOption(i ? "off" : "4x");
          const restored = await capture(page, quality, i ? 0 : 4);
          assert.equal(restored.programsAfter, programs, "switching back releases all SMAA programs");
        }
        if (quality === "medium") {
          await select.selectOption("smaa");
          await page.reload();
          await waitLive(page);
          await capture(page, quality, 0, true);
          await page.locator('[data-rl-action="settings"]').click();
          assert.equal(await select.inputValue(), "smaa");
          // Verify that the persisted override reaches scene construction, not
          // merely the restored select (low intentionally ignores overrides).
          await select.selectOption("2x");
          await capture(page, quality, 2);
          await page.reload();
          await waitLive(page);
          const restored = await capture(page, quality, 2);
          assert.equal(restored.programsBefore, restored.programsAfter);
          await page.locator('[data-rl-action="settings"]').click();
          assert.equal(await select.inputValue(), "2x", "medium restores the active 2x override");
        }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }

  test("all AA preferences persist, but low always keeps native-AA direct canvas rendering", { timeout }, async () => {
    const { context, page, errors } = await openPage(browser, { quality: "low", viewport });
    page.setDefaultTimeout(timeout);
    try {
      await page.goto(`${server.origin}/?rl-debug=perf`);
      await waitLive(page);
      let programs = (await capture(page, "low", 0)).programsAfter;
      await page.locator('[data-rl-action="settings"]').click();
      const select = page.locator('select[name="antialias"]');
      assert.equal(await select.inputValue(), "auto");
      for (const preference of ["4x", "2x", "smaa", "off", "auto"]) {
        await select.selectOption(preference);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).antialias), preference);
        const current = await capture(page, "low", 0);
        assert.equal(current.programsBefore, programs, `${preference}: low ignores overrides without new programs`);
        assert.equal(current.programsAfter, programs);
        if (preference === "smaa") {
          await page.reload();
          await waitLive(page);
          await page.locator('[data-rl-action="settings"]').click();
          assert.equal(await select.inputValue(), preference, `${preference}: restored after reload`);
          const restored = await capture(page, "low", 0);
          programs = restored.programsAfter;
        }
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});

test("paused detail and ambient replace AA inside the draw that paints the new pipeline", { timeout }, async () => {
  const { context, page, errors } = await openPage(browser, { quality: "medium", viewport: { width: 480, height: 300 } });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/\/scene\.[^/?]+\.js$/, route => route.fulfill({
      contentType: "text/javascript",
      body: `import mount from ${JSON.stringify(route.request().url() + "?original")};
        export default async (...args) => window.scene = await mount(...args);`,
    }));
    await page.goto(server.origin + "/?rl-debug=perf");
    await waitLive(page);
    const { records } = await (await fetch(server.origin + "/archive.json")).json();
    for (const [mode, url] of [["detail", records[0].url], ["ambient", "/about/"]]) {
      await page.evaluate(url => window.Rhine.navigate(url), url);
      await page.waitForFunction(mode => scene.mode === mode && scene.paused, mode, { timeout });
      const result = await page.evaluate(async () => {
        const { composer, scenePass, bokeh, renderer, drawFrame, resize } = scene;
        const { render } = composer;
        const draws = [], sizes = [];
        let active = 0, serial = 0;
        scene.drawFrame = function (...args) {
          active = ++serial;
          try { return drawFrame.apply(this, args); }
          finally { active = 0; }
        };
        scene.resize = function () {
          sizes.push(active);
          return resize.call(this);
        };
        composer.render = function (...args) {
          render.apply(this, args);
          const aa = scene.antialias;
          const passes = this.passes;
          draws.push({ draw: active, aa, paused: scene.paused, samples: scenePass.samples,
            ordered: passes.at(-3) === bokeh && passes.at(-2) === scene.smaa,
            error: renderer.getContext().getError(), textures: renderer.info.memory.textures });
        };
        try {
          for (const aa of ["smaa", "2x", "smaa", "off"]) {
            const start = draws.length;
            scene.setAntialias(aa);
            for (let i = 0; i < 300 && !draws.slice(start).some(d => d.aa === aa); i++)
              await new Promise(requestAnimationFrame);
          }
          return { draws, sizes };
        } finally {
          scene.drawFrame = drawFrame;
          scene.resize = resize;
          composer.render = render;
        }
      });
      const { draws, sizes } = result;
      assert.ok(sizes.length >= 4);
      for (const size of sizes) assert.ok(size && draws.some(draw => draw.draw === size), "resize immediately repainted");
      for (const draw of draws) {
        assert.ok(draw.draw && draw.paused);
        assert.equal(draw.error, 0);
        assert.equal(draw.ordered, draw.aa === "smaa", "SMAA follows Bokeh and precedes Output");
        if (draw.aa === "smaa") assert.equal(draw.samples, 0);
      }
      const replacements = draws.filter(draw => sizes.includes(draw.draw));
      assert.deepEqual(replacements.map(d => d.aa), ["smaa", "2x", "smaa", "off"]);
      assert.equal(replacements[0].textures, replacements[2].textures, "repeated SMAA does not grow texture memory");
      assert.equal(replacements[0].textures - replacements[3].textures, 4, "both targets and both LUTs released");
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
