import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture } from "./harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

// The footer clock is the shell's only one-second interval. Track it independently
// of digit changes, including short-lived duplicate timers and silent callbacks.
function instrument() {
  const active = new Set();
  const start = window.setInterval, stop = window.clearInterval;
  const probe = window.clockProbe = { active, ticks: 0, peak: 0, coveredStarts: 0, coveredTicks: 0, resizes: 0 };
  window.addEventListener("resize", () => probe.resizes++);
  window.setInterval = (callback, delay, ...args) => {
    if (delay !== 1000) return start(callback, delay, ...args);
    if (document.documentElement.matches(".rl-boot-pending,.rl-booting")) probe.coveredStarts++;
    const id = start(() => {
      probe.ticks++;
      if (document.documentElement.matches(".rl-boot-pending,.rl-booting")) probe.coveredTicks++;
      callback(...args);
    }, delay);
    active.add(id);
    probe.peak = Math.max(probe.peak, active.size);
    return id;
  };
  window.clearInterval = id => { active.delete(id); stop(id); };
  document.addEventListener("DOMContentLoaded", () => {
    const clock = document.querySelector("#rl-hud-bottom .rl-clock");
    probe.read = (tolerance = 1000) => ({
      same: clock === document.querySelector("#rl-hud-bottom .rl-clock"),
      digits: [...clock.querySelectorAll("span")].map(part => part.textContent),
      text: clock.textContent, label: clock.getAttribute("aria-label"), time: clock.dateTime,
      local: [0, tolerance].map(ms => new Date(Date.now() - ms).toTimeString().slice(0, 8)),
      rolling: clock.getAnimations({ subtree: true }).length,
      active: active.size, peak: probe.peak, coveredStarts: probe.coveredStarts, coveredTicks: probe.coveredTicks, resizes: probe.resizes,
    });
  });
}

async function home(t, { boot = true, fail = false, clock = false } = {}) {
  const { context, page, errors } = await openPage(fixture.browser, { boot, viewport: { width: 1920, height: 1080 } });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  if (clock) await page.clock.install();
  await page.addInitScript(instrument);
  if (!boot) await page.addInitScript(() => localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", listView: false })));
  let release;
  if (boot) {
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(/\/rhine\/js\/boot[.][^/]+js$/, async route => {
      await gate;
      if (fail) await route.fulfill({ contentType: "text/javascript", body: 'throw Error("boot import failed")' });
      else await route.continue();
    });
  }
  await page.goto(fixture.server.origin, { waitUntil: "domcontentloaded" });
  if (boot) {
    await page.waitForSelector("html.rl-boot-pending.rl-booting .rl-clock[role=timer]", { state: "attached" });
    // A separate observer confirms layout has run with the shell already mounted.
    const pending = await page.evaluate(() => new Promise(resolve => {
      const observer = new ResizeObserver(([entry]) => {
        observer.disconnect();
        resolve([entry.contentRect.width > 0, getComputedStyle(entry.target).visibility, clockProbe.active.size]);
      });
      observer.observe(document.querySelector(".rl-clock"));
    }));
    assert.deepEqual(pending, [true, "hidden", 0]);
    release();
  }
  return page;
}

function check(sample, { fade = false, instant = false } = {}) {
  assert.ok(sample, fade ? "Missing clock sample during boot fade" : "Missing live clock sample");
  assert.equal(sample.same, true);
  assert.match(sample.text, /^\d\d:\d\d:\d\d$/);
  assert.deepEqual(sample.digits, sample.text.split(":"));
  assert.equal(sample.time, sample.text);
  assert.equal(sample.label, sample.text);
  // Compare in the page's local timezone, allowing the sampling boundary to cross a second.
  assert.ok(sample.local.includes(sample.text), JSON.stringify(sample));
  assert.equal(sample.active, fade ? 0 : 1);
  assert.ok(sample.peak <= 1);
  assert.equal(sample.coveredStarts, 0);
  assert.equal(sample.coveredTicks, 0);
  assert.equal(sample.resizes, 0);
  if (instant || fade) assert.equal(sample.rolling, 0);
}

async function advancing(page) {
  const before = await page.evaluate(() => clockProbe.read());
  check(before);
  await page.waitForFunction(time => clockProbe.read().time !== time, before.time, { timeout: 2500 });
  check(await page.evaluate(() => clockProbe.read()));
}

async function opening(page) {
  await page.locator("html.rl-booting:not(.rl-boot-pending) .rl-boot-skip:focus").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.matches(".rl-boot-skip")), true);
  assert.equal(await page.evaluate(() => {
    // Capture the first translucent frame even if the test runner is busy.
    const host = document.querySelector("#rl-boot");
    clockProbe.fade = undefined;
    function sample() {
      if (!host.dataset.running) return;
      const opacity = Number(host.style.opacity);
      if (opacity > 0 && opacity < 1) clockProbe.fade = clockProbe.read(100);
      else requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
    return clockProbe.active.size;
  }), 0);
}

async function finished(page, fade = true) {
  await page.waitForSelector("html:not(.rl-booting):not(.rl-boot-pending)", { timeout: 180000 });
  if (fade) check(await page.evaluate(() => clockProbe.fade), { fade: true });
  await advancing(page);
}

const post = page => page.evaluate(() => Rhine.navigate("/posts/docker-rootless/"));

test("fresh boot reveals the local clock and PJAX keeps it running without a resize", async t => {
  const page = await home(t);
  await opening(page);
  await finished(page);
  await post(page);
  await page.waitForSelector('html[data-rl-kind="post"]');
  await advancing(page);
  await page.evaluate(() => Rhine.navigate("/"));
  await page.waitForSelector('html[data-rl-kind="home"]');
  await advancing(page);
});

test("Escape, Home and post replay, and PJAX cancellation restore one clock", async t => {
  const page = await home(t, { clock: true });
  await opening(page);
  await page.keyboard.press("Escape");
  await finished(page);
  for (const from of ["home", "post"]) {
    if (from === "post") await post(page);
    await page.locator(`html[data-rl-kind="${from}"] .rl-reinit`).click();
    await opening(page);
    await page.clock.fastForward(1150);
    await page.keyboard.press("Enter");
    await finished(page);
    const restored = from === "home" ? ".rl-reinit" : "#rl-main";
    assert.equal(await page.evaluate(selector => document.activeElement.matches(selector), restored), true);
  }
  await page.locator(".rl-reinit").click();
  await opening(page);
  await post(page);
  await page.waitForSelector('html[data-rl-kind="post"]');
  await finished(page, false);
});

test("failed boot import uncovers a live clock", async t => {
  const page = await home(t, { fail: true });
  await finished(page, false);
});

test("HUD tier and tab visibility pause the clock and resume without rolling", async t => {
  const page = await home(t, { boot: false, clock: true });
  const tier = n => page.locator(`#rl-hud-bottom[data-rl-hud-tier="${n}"]`).waitFor();
  await tier(0);
  for (const mode of ["hud", "tab"]) {
    let style;
    const hidden = value => page.evaluate(value => {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
    if (mode === "hud") {
      style = await page.addStyleTag({ content: "#rl-hud-bottom { width: 95% } .rl-clock { min-width: 2000px }" });
      await tier(3);
    } else await hidden(true);
    await page.waitForFunction(() => !clockProbe.active.size, null, { timeout: 800 });
    const paused = () => page.evaluate(() => [clockProbe.ticks, clockProbe.read().time]);
    const before = await paused();
    await page.clock.fastForward(1150);
    assert.deepEqual(await paused(), before);
    if (style) {
      await style.evaluate(node => node.remove());
      await tier(0);
    } else await hidden(false);
    await page.waitForFunction(time => clockProbe.read().time !== time, before[1], { timeout: 800 });
    check(await page.evaluate(() => clockProbe.read()), { instant: true });
    await advancing(page);
  }
});
