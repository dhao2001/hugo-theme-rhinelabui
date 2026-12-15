import { getCapabilities } from "./capabilities.mjs";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage, waitLive } from "./harness.mjs";

const timeout = 300000;
const viewport = { width: 320, height: 180 };
const preferences = ["auto", "4x", "2x", "off"];
const defaults = { high: 4, medium: 4, low: 0 };
let fixture, browser, server;

before(async () => {
  fixture = await startFixture();
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

function assertTiming(frame, quality) {
  assert.ok(frame?.gpu?.scene > 0, "beauty timing is available");
  if (quality !== "low") assert.ok(frame?.gpu?.output > 0, "high and medium use the composer");
}

async function capture(page, quality, requested) {
  const maxSamples = getCapabilities()?.maxSamples ?? await page.evaluate(() => {
    const gl = document.querySelector("#rl-scene canvas").getContext("webgl2");
    return gl.getParameter(gl.MAX_SAMPLES);
  });
  const samples = Math.min(requested, maxSamples);
  await page.waitForFunction(({ quality, samples }) => {
    const state = window.__rlPerf().state;
    const render = JSON.parse(state.renderQuality);
    return state.quality === quality && state.msaa === samples && render.sceneSamples === samples;
  }, { quality, samples }, { timeout });
  const result = await page.evaluate(async () => {
    const capture = await window.__rlScene.capture({ dark: true, time: 60 });
    const canvas = document.querySelector("#rl-scene canvas");
    const gl = canvas.getContext("webgl2");
    return {
      capture, state: window.__rlPerf().state,
      contextAA: gl.getContextAttributes().antialias,
      maxSamples: gl.getParameter(gl.MAX_SAMPLES),
    };
  });
  assert.equal(result.state.quality, quality);
  assert.equal(result.state.msaa, samples);
  assert.equal(result.state.fast, quality === "low", "only low uses the direct renderer");
  assert.equal(result.capture.renderQuality.msaa, samples);
  assert.equal(result.capture.renderQuality.sceneSamples, samples);
  assert.deepEqual(result.capture.renderQuality.composerSamples, [0, 0]);
  assert.equal(result.contextAA, true, "all preferences retain native canvas AA");
  assert.ok(samples <= result.maxSamples, "scene samples respect renderer capability");
  if (getCapabilities()?.timer.verified) assertTiming(result.capture.frame, quality);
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
        if (quality === "medium") {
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
      for (const preference of ["4x", "2x", "off", "auto"]) {
        await select.selectOption(preference);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).antialias), preference);
        const current = await capture(page, "low", 0);
        assert.equal(current.programsBefore, programs, `${preference}: low ignores overrides without new programs`);
        assert.equal(current.programsAfter, programs);
        await page.reload();
        await waitLive(page);
        await page.locator('[data-rl-action="settings"]').click();
        assert.equal(await select.inputValue(), preference, `${preference}: restored after reload`);
        const restored = await capture(page, "low", 0);
        programs = restored.programsAfter;
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});
