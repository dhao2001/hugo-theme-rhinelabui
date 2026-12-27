import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { launch } from "./harness.mjs";
import { bootFixture, pauseBootClock, BOOT_TIMING, BOOT_FRAMES } from "./boot-harness.mjs";

const milliseconds = frame => frame * 1000 / BOOT_TIMING.fps;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function fixture(options) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await bootFixture(page, options);
  return page;
}

const AUTH_PHRASES = [
  "ID CONFIRMED : JOYCE MOORE",
  "REQUEST RECEIVED",
  "START PROCESSING...",
];

const isProcessingGlitch = text => /^\s+SING\.\.\.$/.test(text);

function assertAuthProgression(samples) {
  const seen = [0, 0, 0];
  let phrase = -1;
  for (const { frame, auth, step } of samples) {
    if (step !== "auth") {
      assert.equal(auth, "", `F${frame} outside auth`);
      continue;
    }
    if (!auth) continue;
    const match = AUTH_PHRASES.findIndex((target, index) =>
      target.startsWith(auth) || (index === 2 && isProcessingGlitch(auth)));
    assert.notEqual(match, -1, `F${frame}: unexpected auth text ${JSON.stringify(auth)}`);
    assert.ok(match >= phrase, `F${frame}: auth phrase moved backward (${phrase} -> ${match})`);
    if (match > phrase) phrase = match;
    if (!(match === 2 && isProcessingGlitch(auth))) {
      assert.ok(auth.length >= seen[match], `F${frame}: phrase ${match} shrank from ${seen[match]} to ${auth.length}`);
      seen[match] = auth.length;
    }
  }
  for (const [index, target] of AUTH_PHRASES.entries()) {
    assert.equal(seen[index], target.length, `auth phrase ${index} did not complete`);
  }
}

test("boot progresses logo -> auth -> scan -> welcome with monotonic auth typing and scan shrink", async () => {
  assert.equal(BOOT_TIMING.fps, 25);
  assert.equal(BOOT_FRAMES.arrayEntry, 415.5);
  assert.equal(BOOT_FRAMES.welcomeEnd, 416);
  const page = await fixture();
  const samples = await page.evaluate(() => {
    const results = [];
    for (let frame = 0; frame <= 416; frame++) {
      for (const fraction of [0, .9999]) {
        const state = window.bootTest.bootMotion((frame + fraction) / 25, "JOYCE MOORE", "RHINE·LAB");
        results.push({ frame, fraction, auth: state.auth, visible: state.authVisible,
          step: state.step, radius: state.scan.radius, database: state.databaseOpacity, welcome: state.welcomeVisible });
      }
    }
    return results;
  });
  const stageOrder = ["logo", "auth", "scan", "welcome"];
  const visited = [];
  for (const { frame, fraction, auth, visible, step } of samples) {
    const at = `F${frame + fraction}`;
    const stageIndex = stageOrder.indexOf(step);
    assert.notEqual(stageIndex, -1, `${at}: unknown stage ${step}`);
    if (visited.at(-1) !== step) {
      assert.ok(!visited.includes(step), `${at}: stage ${step} repeated after leaving`);
      visited.push(step);
    }
    assert.equal(visible, Boolean(auth), at);
  }
  assert.deepEqual(visited, stageOrder);

  const frames = samples.filter(sample => !sample.fraction);
  assertAuthProgression(frames);

  const scanFrames = frames.filter(sample => sample.step === "scan");
  assert.ok(scanFrames.length > 1);
  assert.ok(scanFrames[0].radius > scanFrames.at(-1).radius && scanFrames.at(-1).radius > 0);
  for (let i = 1; i < scanFrames.length; i++) {
    assert.ok(scanFrames[i].radius <= scanFrames[i - 1].radius, `scan radius grew at F${scanFrames[i].frame}`);
  }

  assert.ok(frames.filter(sample => sample.step !== "welcome").every(sample => sample.database === 0));
  const welcomeOpacities = new Set(frames.filter(sample => sample.step === "welcome").map(sample => sample.database));
  assert.ok(welcomeOpacities.has(0) && welcomeOpacities.has(1), "welcome database label blinks");
  assert.equal(frames[416].welcome, false);
  await page.close();
});

test("split follows the brand decay and the full contour cut runs from F163 through F229", async () => {
  const page = await fixture();
  const { split, contour } = await page.evaluate(() => {
    const { bootMotion, BOOT_LAYOUT } = window.bootTest;
    const at = frame => bootMotion(frame / 25, "JOYCE MOORE", "RHINE·LAB");
    const split = [];
    for (let frame = 50; frame <= 73; frame += .25) {
      const { logo, brand } = at(frame);
      split.push({ logo: (logo.offsetX + 2) / BOOT_LAYOUT.logoTravel, brand: brand[0].x / 234 });
    }
    return { split, contour: Array.from({ length: 67 }, (_, i) => at(163 + i).logo.start) };
  });
  for (const sample of split) assert.ok(Math.abs(sample.logo - sample.brand) < 1e-10);
  assert.equal(split.at(-1).logo, 0);
  assert.ok(contour.every((start, i) => !i || start > contour[i - 1]));
  assert.ok(Math.abs(contour[0] - .211) < 1e-10);
  assert.ok(Math.abs(contour.at(-1) - .964) < 1e-10);
  await page.close();
});

async function sampleLines(page, frames) {
  return page.evaluate(frames => {
    const line = document.querySelector(".rl-boot-auth-line");
    const message = line.querySelector(".rl-boot-auth-message");
    const label = message.querySelector(".rl-boot-phrase-label");
    const bullet = line.querySelector(".rl-boot-auth-bullet");
    const stage = document.querySelector(".rl-boot-stage").getBoundingClientRect();
    const scale = stage.width / 1920;
    return frames.map(frame => {
      window.bootState.seek(frame / 25);
      const box = line.getBoundingClientRect();
      const logo = document.querySelector(".rl-boot-boot-logo").getBoundingClientRect();
      return { frame, text: label.textContent, art: message.querySelector("[data-phrase]:not([hidden])")?.dataset.phrase,
        visible: bullet.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        x: (box.left - stage.left) / scale, y: (box.top + box.height / 2 - stage.top) / scale,
        right: (box.right - stage.left) / scale, height: box.height, overlaps: box.left < logo.right,
        fallback: message.classList.contains("rl-boot-lettering-fallback"), whiteSpace: getComputedStyle(label).whiteSpace };
    });
  }, frames);
}

test("one centered bullet and line clear the logo on both themes, with artwork or custom branding", async () => {
  for (const artwork of [true, false]) {
    const page = await fixture({ artwork, theme: artwork ? "dark" : "light" });
    const line = page.locator(".rl-boot-auth-line");
    assert.equal(await line.count(), 1);
    assert.equal(await line.locator(".rl-boot-auth-bullet").textContent(), "▪");
    assert.deepEqual(await line.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.color, style.getPropertyValue("--rl-paper").trim(), style.fontSize, style.gap,
        getComputedStyle(el.querySelector(".rl-boot-auth-bullet")).fontSize];
    }), ["rgb(8, 10, 8)", "#eeede8", "21.35px", "10px", "14px"]);
    const samples = await sampleLines(page, Array.from({ length: 181 }, (_, i) => 50 + i));
    const seen = [0, 0, 0];
    let phrase = -1;
    for (const sample of samples) {
      const { frame, visible, text, art, fallback, whiteSpace } = sample;
      const at = `F${frame}`;
      assert.equal(visible, Boolean(text), at);
      if (!visible) continue;
      const match = AUTH_PHRASES.findIndex((target, index) =>
        target.startsWith(text) || (index === 2 && isProcessingGlitch(text)));
      assert.notEqual(match, -1, `${at}: unexpected auth text ${JSON.stringify(text)}`);
      assert.ok(match >= phrase, `${at}: phrase regressed (${phrase} -> ${match})`);
      if (match > phrase) phrase = match;
      if (!(match === 2 && isProcessingGlitch(text))) {
        assert.ok(text.length >= seen[match], at);
        seen[match] = text.length;
      }
      assert.equal(sample.overlaps, false, at);
      assert.ok(Math.abs(sample.x - 931) < .02 && Math.abs(sample.y - 531.3) < .02, at);
      assert.equal(fallback, !artwork, at);
      if (artwork) assert.equal(art, match === 0 ? "identity" : match === 1 ? "request"
        : isProcessingGlitch(text) ? "processingGlitch" : "processing", at);
      else assert.equal(whiteSpace, "pre");
    }
    for (const [index, target] of AUTH_PHRASES.entries()) {
      assert.equal(seen[index], target.length, `artwork=${artwork}: phrase ${index} did not complete`);
    }
    await page.close();
  }
});

test("custom identity stays live through whole graphemes while later phrases retain art", async () => {
  const page = await fixture({ operator: "👩🏽‍🔬李é" });
  const identity = await sampleLines(page, [58, 81, 82, 90, 91, 99, 100, 119]);
  assert.ok(identity.every(sample => sample.fallback && !sample.art));
  assert.deepEqual(identity.map(sample => sample.text), ["I", "ID CONFIRMED : ",
    ...["👩🏽‍🔬", "👩🏽‍🔬", "👩🏽‍🔬李", "👩🏽‍🔬李", "👩🏽‍🔬李é", "👩🏽‍🔬李é"].map(name => "ID CONFIRMED : " + name)]);
  const next = await sampleLines(page, [120, 166, 222]);
  assert.deepEqual(next.map(sample => sample.art), ["request", "processing", "processingGlitch"]);
  await page.close();
});

test("portrait auth remains legible and long names fit at a fixed scale from the first glyph", async () => {
  for (const operator of ["JOYCE MOORE", "林", "林W".repeat(80)]) {
    const page = await fixture({ operator });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const samples = await sampleLines(page, [58, 81, 82, 91, 100, 120, 141, 183, 200, 222]);
      for (const sample of samples) {
        assert.ok(!sample.overlaps && Math.abs(sample.x - 931) < .05 && sample.right <= 1860.1, JSON.stringify(sample));
        if (sample.frame < 120) assert.ok(Math.abs(sample.height - samples[0].height) < .05);
        if (operator.length < 80 || sample.frame >= 120) assert.ok(sample.height >= 11, JSON.stringify(sample));
      }
      assert.equal(samples[4].text, "ID CONFIRMED : " + operator);
    }
    await page.close();
  }
});

test("normal entry holds the final frame until ready, then fades; cancel never reveals", async () => {
  const page = await browser.newPage();
  await pauseBootClock(page);
  await bootFixture(page, { manual: false });
  await page.clock.runFor(milliseconds(BOOT_FRAMES.arrayEntry) - 20);
  assert.equal(await page.evaluate(() => window.bootState.entries), 0);
  await page.clock.runFor(80);
  assert.equal(await page.evaluate(() => window.bootState.entries), 1);
  const held = await page.locator("#rl-boot").getAttribute("data-boot-frame");
  await page.clock.runFor(2000);
  assert.equal(await page.locator("#rl-boot").getAttribute("data-boot-frame"), held);
  assert.ok(await page.locator("#rl-boot > *").count());
  await page.evaluate(() => window.bootState.release());
  await page.clock.runFor(BOOT_TIMING.fadeSeconds * 1000 + 50);
  assert.equal(await page.locator("#rl-boot > *").count(), 0);
  await bootFixture(page, { manual: false });
  await page.evaluate(async () => { window.bootState.handle.cancel(); await window.bootState.handle.done; });
  await page.clock.runFor(milliseconds(BOOT_FRAMES.welcomeEnd) + 1000);
  assert.equal(await page.evaluate(() => window.bootState.entries), 0);
  assert.equal(await page.locator("#rl-boot > *").count(), 0);
  await page.close();
});

test("skip and reduced motion preserve the readiness gate and cancellation", async () => {
  for (const reducedMotion of [false, true]) {
    const page = await browser.newPage();
    await page.clock.install();
    await bootFixture(page, { reducedMotion, manual: false });
    if (reducedMotion) await page.clock.runFor(BOOT_TIMING.reducedHoldSeconds * 1000 + 100);
    else { await page.keyboard.press("Enter"); await page.keyboard.press("Escape"); }
    assert.equal(await page.evaluate(() => window.bootState.skips), reducedMotion ? 0 : 1);
    assert.equal(await page.evaluate(() => window.bootState.entries), 1);
    assert.ok(await page.locator("#rl-boot > *").count());
    const frame = await page.locator("#rl-boot").getAttribute("data-boot-frame");
    await page.clock.runFor(2100);
    assert.equal(await page.locator("#rl-boot").getAttribute("data-boot-frame"), frame);
    await page.evaluate(() => window.bootState.release());
    await page.clock.runFor(BOOT_TIMING.fadeSeconds * 1000 + 50);
    assert.equal(await page.locator("#rl-boot > *").count(), 0);
    await page.close();
  }
});
