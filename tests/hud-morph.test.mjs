import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage } from "./harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

async function home(t) {
  const { context, page, errors } = await openPage(fixture.browser);
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await context.addInitScript(() => localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off" })));
  await page.goto(fixture.server.origin);
  await page.waitForFunction(() => !!window.Rhine);
  return page;
}

test("HUD moves from the visible Home positions to the post, reversing from the current frame", async t => {
  const page = await home(t);
  const frames = await page.evaluate(async () => {
    const header = document.querySelector("#rl-hud-top");
    const sample = () => [...header.querySelectorAll(".rl-brand-text,.rl-nav,.rl-tools")].map(node => {
      const { left, top, height } = node.getBoundingClientRect();
      return { left, top, height };
    });
    const home = sample();
    await window.Rhine.navigate("/posts/docker-rootless/");
    const effects = header.getAnimations({ subtree: true }).filter(effect => effect.id.startsWith("rl-hud-"));
    function seek(time) {
      for (const effect of effects) { effect.pause(); effect.currentTime = time; }
      return sample();
    }
    const start = seek(0), end = seek(380), middle = seek(190);
    const duration = effects.map(effect => effect.effect.getTiming().duration);
    await window.Rhine.navigate("/");
    const back = header.getAnimations({ subtree: true }).filter(effect => effect.id.startsWith("rl-hud-"));
    back.forEach(effect => { effect.pause(); effect.currentTime = 0; });
    const reversed = sample();
    back.forEach(effect => effect.play());
    await Promise.all(back.map(effect => effect.finished));
    return { home, start, middle, end, reversed, duration, final: sample(), header: getComputedStyle(header).transform };
  });
  assert.equal(frames.header, "none");
  assert.deepEqual(frames.duration, [380,380,380,380]);
  for (const [i, initial] of frames.home.entries()) {
    for (const key of ["left","top","height"]) {
      assert.ok(Math.abs(initial[key] - frames.start[i][key]) < .6);
      assert.ok(Math.abs(frames.reversed[i][key] - frames.middle[i][key]) < .6);
      assert.ok(Math.abs(initial[key] - frames.final[i][key]) < .6);
    }
    assert.ok(initial.top > frames.middle[i].top && frames.middle[i].top > frames.end[i].top);
  }
  assert.ok(frames.start[0].height > frames.middle[0].height && frames.middle[0].height > frames.end[0].height);
  assert.ok(frames.start[0].left < frames.end[0].left);
});

test("resize and reduced motion clear active HUD transforms and reduced navigation stays instant", async t => {
  const page = await home(t);
  const pause = url => page.evaluate(async url => {
    await window.Rhine.navigate(url);
    const effects = document.querySelector("#rl-hud-top").getAnimations({ subtree: true }).filter(effect => effect.id.startsWith("rl-hud-"));
    for (const effect of effects) effect.pause();
    return effects.length;
  }, url);
  const cleared = () => page.waitForFunction(() => [...document.querySelectorAll(".rl-brand-text,.rl-nav,.rl-tools")]
    .every(node => getComputedStyle(node).transform === "none"));
  assert.ok(await pause("/about/"));
  await page.setViewportSize({ width: 1100, height: 700 });
  await cleared();
  assert.ok(await pause("/"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await cleared();
  assert.equal(await pause("/about/"), 0);
});
