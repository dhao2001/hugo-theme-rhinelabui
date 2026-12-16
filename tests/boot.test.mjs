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

test("compact auth timeline retains whole lines, name cadence, dots and every glitch", async () => {
  const page = await fixture();
  const result = await page.evaluate(() => {
    const { bootMotion: motion, BOOT_FRAMES: f, BOOT_TIMING: timing } = window.bootTest;
    const at = frame => motion(frame / timing.fps, "JOYCE MOORE", "RHINE·LAB");
    return {
      cadence: { fps: timing.fps, nameFrames: timing.nameFrames,
        processingGapFrames: timing.processingGapFrames, dotsDelayFrames: timing.dotsDelayFrames,
        dotFrames: timing.dotFrames, glitchOffsets: timing.glitchOffsets,
        scanFrames: timing.scanFrames, welcomeFrames: timing.welcomeFrames,
        entryLeadFrames: timing.entryLeadFrames },
      frames: f,
      logo: at(0).step,
      identity: at(f.splitStart).auth[0].text,
      identityHidden: at(f.splitStart).auth[0].opacity,
      identityFull: at(f.splitStart + timing.splitFrames * .4).auth[0].opacity,
      halfName: at(f.nameStart + timing.nameFrames / 2).auth[0].text,
      fullName: at(f.nameEnd).auth[0].text,
      request: at(f.requestStart).auth[1].text,
      requestBefore: at(f.requestStart - 1).auth[1].opacity,
      processing: at(f.processingStart).auth[2].text,
      dots: [0, 4, 8].map(offset => at(f.dotsStart + offset).auth[2].text),
      glitches: timing.glitchOffsets.map(offset => at(f.dotsStart + offset).auth[2].text),
      recovered: at(f.dotsStart + 31).auth[2].text,
      scan: at(f.scanStart).step,
      scanRadius: at(f.scanStart).scan.radius,
      scanLastRadius: at(f.welcomeStart - 1).scan.radius,
      welcome: at(f.welcomeStart).step,
      welcomeEnd: at(f.welcomeEnd).welcomeVisible,
    };
  });
  const requestStart = 92 + BOOT_TIMING.requestGapFrames;
  assert.deepEqual(result.frames, { splitStart: 50, splitEnd: 73, nameStart: 74, nameEnd: 92,
    requestStart, processingStart: requestStart + 25, dotsStart: requestStart + 34,
    scanStart: requestStart + 72, welcomeStart: requestStart + 154,
    welcomeEnd: requestStart + 258, arrayEntry: requestStart + 257.5 });
  assert.deepEqual(result.cadence, { fps: 25, nameFrames: 18, processingGapFrames: 25,
    dotsDelayFrames: 9, dotFrames: 4, glitchOffsets: [30, 36, 37],
    scanFrames: 82, welcomeFrames: 104, entryLeadFrames: .5 });
  assert.equal(result.logo, "logo");
  assert.equal(result.identity, "ID CONFIRMED");
  assert.equal(result.identityHidden, 0);
  assert.equal(result.identityFull, 1);
  assert.equal(result.halfName, "ID CONFIRMED : JOYCE ");
  assert.equal(result.fullName, "ID CONFIRMED : JOYCE MOORE");
  assert.equal(result.request, "REQUEST RECEIVED");
  assert.equal(result.requestBefore, 0);
  assert.equal(result.processing, "START PROCESSING");
  assert.deepEqual(result.dots, ["START PROCESSING.", "START PROCESSING..", "START PROCESSING..."]);
  assert.deepEqual(result.glitches, Array(3).fill("              SING..."));
  assert.equal(result.recovered, "START PROCESSING...");
  assert.equal(result.scan, "scan");
  assert.equal(result.scanRadius, 2000);
  assert.equal(result.scanLastRadius, 246);
  assert.equal(result.welcome, "welcome");
  assert.equal(result.welcomeEnd, false);
  await page.close();
});

test("split shares the brand decay while every auth row keeps its final y", async () => {
  const page = await fixture();
  const samples = await page.evaluate(() => {
    const { bootMotion, BOOT_LAYOUT: layout, BOOT_FRAMES: f, BOOT_TIMING: timing } = window.bootTest;
    const samples = [];
    for (let frame = f.splitStart; frame <= f.welcomeEnd; frame += .25) {
      const state = bootMotion(frame / timing.fps, "JOYCE MOORE", "RHINE·LAB");
      samples.push({ logo: (state.logo.offsetX + 2) / layout.logoTravel,
        identity: -state.auth[0].x / layout.identityTravel,
        brand: state.brand[0].x / 234, y: state.auth.map(line => line.y),
        x: state.auth.slice(1).map(line => line.x), splitting: frame <= f.splitEnd });
    }
    return samples;
  });
  for (const sample of samples) {
    if (sample.splitting) {
      assert.ok(Math.abs(sample.logo - sample.identity) < 1e-10);
      assert.ok(Math.abs(sample.logo - sample.brand) < 1e-10);
    }
    assert.deepEqual(sample.y, [-36, 0, 36]);
    assert.deepEqual(sample.x, [0, 0]);
  }
  await page.close();
});

test("REQUEST and START reuse every INTERNAL DATABASE blink frame and settle at frame 9", async () => {
  const page = await fixture();
  const result = await page.evaluate(() => {
    const { bootMotion, BOOT_FRAMES: f, BOOT_TIMING: timing } = window.bootTest;
    const at = frame => bootMotion(frame / timing.fps, "JOYCE MOORE", "RHINE·LAB");
    const databaseStart = f.scanStart + 626 - timing.referenceScanStart;
    const samples = [];
    for (let local = -1; local <= 24; local += .25) {
      samples.push({
        local, database: at(databaseStart + local).databaseOpacity,
        request: at(f.requestStart + local).auth[1].opacity,
        processing: at(f.processingStart + local).auth[2].opacity,
      });
    }
    return { samples, settled: [f.requestStart, f.processingStart].map((start, i) => {
      const values = [];
      for (let frame = start + 9; frame <= f.welcomeEnd; frame += .25)
        values.push(at(frame).auth[i + 1].opacity);
      return values;
    }) };
  });
  for (const sample of result.samples) {
    assert.equal(sample.request, sample.database, `REQUEST at local frame ${sample.local}`);
    assert.equal(sample.processing, sample.database, `START at local frame ${sample.local}`);
  }
  assert.deepEqual(result.samples.filter(({ local }) => Number.isInteger(local) && local <= 9)
    .map(({ database }) => database), [0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  assert.ok(result.settled.every(values => values.every(value => value === 1)));
  await page.close();
});

test("artwork and custom text retain three bullets in fixed slots and a centered final stack", async () => {
  for (const artwork of [true, false]) {
    const page = await fixture({ artwork });
    const split = await page.evaluate(() => {
      const samples = [];
      const { BOOT_FRAMES: f, BOOT_TIMING: timing } = window.bootTest;
      for (let frame = f.splitStart; frame <= f.splitEnd; frame += .25) {
        const state = window.bootState.seek(frame / timing.fps);
        const logo = document.querySelector(".rl-boot-boot-logo").getBoundingClientRect();
        const identity = document.querySelector(".rl-boot-auth-line").getBoundingClientRect();
        samples.push({ opacity: state.auth[0].opacity, overlap: identity.left < logo.right });
      }
      return samples;
    });
    assert.ok(split.every(sample => !sample.opacity || !sample.overlap), "identity ink never intersects the splitting logo");
    const rowSamples = [
      [BOOT_FRAMES.splitEnd, 1],
      [BOOT_FRAMES.requestStart + 9, 2],
      [BOOT_FRAMES.dotsStart + 2 * BOOT_TIMING.dotFrames, 3],
    ];
    for (const [frame, count] of rowSamples) {
      const geometry = await page.evaluate(time => {
        window.bootState.seek(time);
        const lines = [...document.querySelectorAll(".rl-boot-auth-line")].filter(line => Number(line.style.opacity) > .99);
        const boxes = lines.map(line => line.getBoundingClientRect());
        return { count: lines.length, center: (boxes[0].top + boxes.at(-1).bottom) / 2,
          centers: [...document.querySelectorAll(".rl-boot-auth-line")].map(line => {
            const box = line.getBoundingClientRect();
            return (box.top + box.bottom) / 2;
          }), left: boxes[0].left, bullets: lines.map(line => line.querySelector(".rl-boot-auth-bullet").textContent),
          separated: boxes.every((box, i) => !i || box.top > boxes[i - 1].bottom) };
      }, frame / BOOT_TIMING.fps);
      assert.equal(geometry.count, count);
      assert.ok(Math.abs(geometry.center - (531.3 - (3 - count) * 18)) < .02);
      assert.ok(geometry.centers.every((center, i) => Math.abs(center - (495.3 + i * 36)) < .02));
      assert.equal(geometry.left, 931);
      assert.deepEqual(geometry.bullets, Array(count).fill("▪"));
      assert.ok(geometry.separated);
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
    else await page.keyboard.press("Enter");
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
