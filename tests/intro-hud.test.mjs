import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage, waitLive, sceneViewport } from "./harness.mjs";
import { exposeScene } from "./film-harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

async function home(t, { preferences, reduced, off } = {}) {
  const { context, page, errors } = await openPage(fixture.browser, { boot: true, viewport: sceneViewport });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await exposeScene(page);
  if (preferences) await page.addInitScript(values => localStorage.setItem("rl-settings",
    JSON.stringify({ quality: "low", ...values })), preferences);
  if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
  if (off) await page.route(fixture.server.origin + "/", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/"boot"\s*:\s*"session"/, '"boot":"off"');
    await route.fulfill({ response, body });
  });
  await page.goto(fixture.server.origin);
  return page;
}

async function hud(page, hidden = false) {
  const state = await page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    return {
      seeking: document.documentElement.classList.contains("rl-intro-seeking"),
      opacity: [style(".rl-archive-hud").opacity, style(".rl-list-toggle").opacity],
      input: [style(".rl-read-file").pointerEvents, style(".rl-list-toggle").pointerEvents],
      hover: style(".rl-hover-label").display,
    };
  });
  assert.equal(state.seeking, hidden);
  assert.deepEqual(state.opacity, hidden ? ["0", "0"] : ["1", "1"]);
  assert.deepEqual(state.input, hidden ? ["none", "none"] : ["auto", "auto"]);
  if (hidden) assert.equal(state.hover, "none");
}

async function seek(page) {
  await waitLive(page);
  await page.waitForFunction(() => window.scene?.introStart != null);
  await page.evaluate(async () => {
    scene.pause();
    await scene.drainGPU();
  });
  return frame => page.evaluate(async frame => {
    scene.drawFrame(scene.introStart + (frame - 673) / 25);
    await scene.drainGPU();
  }, frame);
}

test("full boot holds the HUD through F758 and fades it in before the F792 handoff", async t => {
  const page = await home(t);
  const draw = await seek(page);
  for (const frame of [685, 758]) {
    await draw(frame);
    await hud(page, true);
  }
  await draw(764);
  assert.equal(await page.locator("html.rl-intro-seeking").count(), 0);
  const fades = await page.evaluate(async () => {
    const animations = [...document.querySelectorAll(".rl-archive-hud,.rl-list-toggle")].flatMap(el => el.getAnimations());
    await Promise.all(animations.map(animation => animation.finished));
    return animations.map(animation => animation.effect.getTiming().duration);
  });
  assert.deepEqual(fades, [700, 700]);
  await draw(792);
  await hud(page);
  assert.equal(await page.evaluate(() => scene.introStart), null);
});

test("breathing eases in immediately after F792 and quiets for selection input", async t => {
  const page = await home(t);
  const draw = await seek(page);
  await draw(792);
  const gains = await page.evaluate(async () => {
    const end = scene.clock;
    const sample = async offset => {
      scene.drawFrame(end + offset);
      await scene.drainGPU();
      return scene.idleGain;
    };
    const endpoint = scene.idleGain;
    const first = await sample(.04);
    const rising = await sample(.5);
    scene.selectIndex((scene.selectedSlot + 1) % scene.options.index.records.length);
    return { endpoint, first, rising, quiet: await sample(2.99), resumed: await sample(3.1) };
  });
  assert.equal(gains.endpoint, 0);
  assert.ok(gains.first > 0 && gains.first < .05);
  assert.ok(gains.rising > gains.first && gains.rising < .4);
  assert.ok(gains.quiet < .001 && gains.resumed > gains.quiet);
});

test("first arrow key during early seek restores the HUD and advances the file", async t => {
  const page = await home(t);
  const draw = await seek(page);
  await draw(685);
  await hud(page, true);
  const id = page.locator('[data-rl-field="id"]');
  const before = await id.textContent();
  await page.keyboard.press("ArrowDown");
  await hud(page);
  assert.notEqual(await id.textContent(), before);
  assert.equal(await page.evaluate(() => scene.introStart), null);
});

test("skipped boot, live post edges, PJAX home and repeat session", async t => {
  const page = await home(t);
  await page.locator(".rl-boot-skip").click();
  await waitLive(page);
  await page.waitForSelector("html:not(.rl-booting)");
  await hud(page);
  await page.keyboard.press("Enter");
  await page.waitForSelector('html.rl-live[data-rl-kind="post"]:not(.rl-swapping)');
  const gradient = await page.locator("#rl-scene").evaluate(el => getComputedStyle(el, "::after").backgroundImage);
  assert.match(gradient, /^linear-gradient\(rgba\([^)]+, 0\.32\), rgba\(0, 0, 0, 0\) 14%, rgba\(0, 0, 0, 0\) 88%, rgba\([^)]+, 0\.42\)\)$/);
  await page.goBack();
  await page.waitForSelector('html.rl-live[data-rl-kind="home"]:not(.rl-swapping)');
  await hud(page);
  await page.reload();
  await waitLive(page);
  await hud(page);
});

for (const [name, options] of [["boot off", { off: true }], ["reduced motion", { reduced: true }],
  ["lite", { preferences: { fullEffects: "off" } }]]) {
  test(name + " bypasses HUD suppression", async t => {
    const page = await home(t, options);
    if (options.preferences) await page.waitForSelector("html.rl-lite:not(.rl-booting)");
    else await waitLive(page);
    if (options.off) assert.equal(await page.locator("#rl-config").evaluate(el => JSON.parse(el.textContent).boot), "off");
    await hud(page);
  });
}
