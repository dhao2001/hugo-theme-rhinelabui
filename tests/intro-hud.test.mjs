import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage, waitLive, sceneViewport } from "./harness.mjs";
import { exposeScene } from "./film-harness.mjs";

let fixture;
before(async () => { fixture = await startFixture({ cassette: true }); });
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
  if (!hidden) assert.equal(await page.locator(".rl-intro-overlay").count(), 0);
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
  assert.equal(await page.locator(".rl-intro-overlay").count(), 1);
  await draw(764);
  assert.equal(await page.locator(".rl-intro-overlay").count(), 0);
  assert.equal(await page.locator("html.rl-intro-seeking").count(), 0);
  const fades = await page.evaluate(async () => {
    const animations = [...document.querySelectorAll(".rl-archive-hud,.rl-list-toggle")].flatMap(el => el.getAnimations());
    await Promise.all(animations.map(animation => animation.finished));
    return animations.map(animation => animation.effect.getTiming().duration);
  });
  assert.ok(fades.length > 0 && fades.every(duration => duration > 0));
  await draw(792);
  await hud(page);
  assert.equal(await page.evaluate(() => scene.introStart), null);
});

test("breathing eases in immediately after F792 and quiets for selection input", async t => {
  const page = await home(t, { off: true });
  const draw = await restart(page);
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
  assert.equal(await page.locator(".rl-intro-overlay").count(), 1);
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
  assert.match(gradient, /linear-gradient\(.*rgba\([^)]+,\s*0?\.\d+\)/);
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

// Drive an admitted seek without waiting through another boot. Record the DOM
// synchronously at callback entry so cleanup after the callback would fail.
async function restart(page, diagnostic = false) {
  await waitLive(page);
  await page.evaluate(async diagnostic => {
    scene.pause();
    await scene.drainGPU();
    window.releases = [];
    if (!diagnostic) scene.holdIntro(animate => releases.push({
      animate, remaining: document.querySelectorAll(".rl-intro-overlay").length,
    }));
    scene.playIntro();
    scene.pause();
  }, diagnostic);
  return seek(page);
}

test("admitted frames drive the film graphic until synchronous HUD release", async t => {
  const page = await home(t, { off: true });
  const root = page.locator("#rl-scene > .rl-intro-overlay");
  const draw = await restart(page);
  await draw(673);
  assert.equal(await root.count(), 0);
  const snapshot = async frame => {
    await draw(frame);
    return root.evaluate(el => {
      const label = el.querySelector("span");
      const rule = el.querySelector("line").getBoundingClientRect();
      return {
        text: label.textContent, x: label.getBoundingClientRect().left,
        opacity: Number(getComputedStyle(label).opacity), right: rule.right, width: rule.width,
        dots: Array.from(el.querySelectorAll("rect"), dot => Number(getComputedStyle(dot).opacity)),
      };
    });
  };
  const first = await snapshot(674);
  assert.equal(first.text, "S");
  assert.equal(first.dots.filter(Boolean).length, 1);
  assert.equal(await root.getAttribute("aria-hidden"), "true");
  const all = await snapshot(680);
  assert.equal(all.dots.length, 7);
  assert.ok(all.dots.every(Boolean));
  for (const [f, suffix] of [[698, ""], [703, "."], [708, ".."], [713, "..."], [725, "..."], [726, ""], [741, "."]]) {
    const s = await snapshot(f);
    assert.equal(s.text, "SELECTING FILES" + suffix);
    assert.equal(s.x, first.x);
    if (f === 725) assert.ok(s.width > 0);
  }
  let previous = Infinity;
  for (let f = 746; f <= 761; f++) {
    const s = await snapshot(f);
    assert.equal(s.text, f < 751 ? "SELECTING FILES.." : "SELECTING FILES...");
    assert.ok(s.dots.every(value => f < 750 ? value > 0 : value === 0));
    assert.ok(f <= 753 ? s.opacity === 1 : s.opacity > 0 && s.opacity < 1);
    assert.ok(s.width < previous);
    assert.ok(Math.abs(s.right - sceneViewport.width) < .01);
    previous = s.width;
  }
  assert.equal(previous, 0);
  await draw(762);
  assert.deepEqual(await page.evaluate(() => releases), [{ animate: true, remaining: 0 }]);
  await draw(792);
  assert.equal(await root.count(), 0);

  for (const end of [764, 792]) {
    const jump = await restart(page);
    await jump(710);
    assert.equal(await root.count(), 1);
    await jump(end);
    assert.deepEqual(await page.evaluate(() => releases), [{ animate: end === 764, remaining: 0 }]);
  }
});

test("diagnostics and empty archives stay clean, interruption and disposal remove the graphic", async t => {
  const page = await home(t, { off: true });
  const root = page.locator(".rl-intro-overlay");
  const direct = await restart(page, true);
  await direct(710);
  assert.equal(await root.count(), 0);
  await direct(792);
  await page.evaluate(() => {
    window.records = scene.options.index.records;
    scene.options.index.records = [];
  });
  const empty = await restart(page);
  await empty(710);
  assert.equal(await root.count(), 0);
  await page.evaluate(() => { scene.options.index.records = records; scene.cancelIntro(); });

  for (const interrupt of [
    () => { const pop = Rhine.pushOverlay(() => {}); pop(); },
    () => scene.setReducedMotion(true),
    () => scene.dispose(),
  ]) {
    const draw = await restart(page);
    await draw(710);
    assert.equal(await root.count(), 1);
    await page.evaluate(interrupt);
    assert.deepEqual(await page.evaluate(() => releases), [{ animate: false, remaining: 0 }]);
    await page.evaluate(() => { if (!scene.disposed) scene.setReducedMotion(false); });
  }
});

test("REINITIALIZE starts a fresh seek and programmatic PJAX cancels it", async t => {
  const page = await home(t, { off: true });
  const root = page.locator(".rl-intro-overlay");
  const first = await restart(page);
  await first(710);
  assert.equal(await root.count(), 1);
  await page.evaluate(() => document.querySelector('[data-rl-action="reinit"]').click());
  assert.equal(await root.count(), 0);
  const replay = await seek(page);
  await replay(710);
  assert.equal(await root.count(), 1);
  await page.evaluate(() => Rhine.navigate(document.querySelector(".rl-read-file").href));
  await page.waitForSelector('html[data-rl-kind="post"]:not(.rl-swapping)');
  assert.equal(await root.count(), 0);
});

for (const theme of ["light", "dark"]) {
  test(`${theme} seek fits between the HUD bars across desktop, tablet and phone resizes`, async t => {
    const page = await home(t, { off: true, preferences: { theme, fullEffects: "on" } });
    await restart(page);
    // Resize observers also submit paused frames. Keep those on the same film sample.
    await page.evaluate(() => {
      const draw = scene.drawFrame.bind(scene);
      scene.drawFrame = () => draw(scene.introStart + (715 - 673) / 25);
      scene.drawFrame();
    });
    for (const [width, height] of [[1920, 1080], [1280, 720], [768, 1024], [844, 390], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => scene.viewportWidth === innerWidth && scene.viewportHeight === innerHeight &&
        !scene.resizePending && document.querySelector(".rl-intro-overlay line")?.x2.baseVal.value === innerWidth);
      const state = await page.locator(".rl-intro-overlay").evaluate(el => {
        const box = node => node.getBoundingClientRect();
        const top = box(document.querySelector("#rl-hud-top")).bottom;
        const bottom = Math.min(...Array.from(document.querySelectorAll("#rl-hud-bottom,.rl-powered"))
          .map(box).filter(r => r.height > 0).map(r => r.top));
        const label = el.querySelector("span");
        const marks = [...el.querySelectorAll("rect")];
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.fillStyle = getComputedStyle(el.querySelector("line")).stroke;
        ctx.fillRect(0, 0, 1, 1);
        return {
          visible: getComputedStyle(el).visibility, pointer: getComputedStyle(el).pointerEvents,
          text: label.textContent, font: parseFloat(getComputedStyle(label).fontSize),
          ink: getComputedStyle(label).color, fill: getComputedStyle(marks[0]).fill,
          rule: [...ctx.getImageData(0, 0, 1, 1).data],
          fits: [...marks, label, el.querySelector("line")].map(box).every(r =>
            r.width > 0 && r.left >= 0 && r.right <= innerWidth + .01 && r.top >= top && r.bottom <= bottom),
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      assert.equal(state.visible, "visible");
      assert.equal(state.pointer, "none");
      assert.equal(state.text, "SELECTING FILES...");
      assert.ok(state.font >= 14 && state.fits && !state.overflow, JSON.stringify({ width, height, state }));
      assert.equal(state.ink, theme === "dark" ? "rgb(224, 227, 220)" : "rgb(8, 10, 8)");
      assert.equal(state.fill, state.ink);
      assert.equal(state.rule[3], 255);
      const mean = (state.rule[0] + state.rule[1] + state.rule[2]) / 3;
      if (theme === "light") assert.ok(mean < 128, `light rule should be dark: ${state.rule}`);
      else assert.ok(mean >= 140, `dark rule should be light: ${state.rule}`);
    }
  });
}

test("explicit full playback respects the OS dip preference on the same draw", async t => {
  const page = await home(t, { off: true, preferences: { motion: "full" } });
  const draw = await restart(page);
  await draw(712.5);
  const opacity = () => page.locator(".rl-intro-overlay rect").nth(4).evaluate(dot => getComputedStyle(dot).opacity);
  const dimmed = Number(await opacity());
  assert.ok(dimmed > 0 && dimmed < 1, `expected dipped dot opacity, got ${dimmed}`);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const next = await page.evaluate(async () => {
    await scene.drainGPU();
    scene.drawFrame(scene.introStart + (712.5 - 673) / 25);
    return getComputedStyle(document.querySelectorAll(".rl-intro-overlay rect")[4]).opacity;
  });
  assert.equal(next, "1");
});
