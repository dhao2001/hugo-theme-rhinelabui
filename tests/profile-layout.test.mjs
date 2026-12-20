import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";
import { exposeScene } from "./film-harness.mjs";
import { waitLive } from "./harness.mjs";

async function profileSite(t) {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine.article]\nlayout = "profile"\n');
  const text = "Enough text to exercise the document scroll range.\n\n".repeat(16);
  for (const [path, front] of [
    ["posts/example", "fileNumber: ABC-023"],
    ["posts/nested/second", "rhineBadge: LAB"],
    ["posts/classic", "rhineLayout: reading"],
    ["posts/invalid", "rhineLayout: unexpected"],
    ["notes/default", ""],
    ["notes/custom", "rhineLayout: profile"],
    ["about", "rhineLayout: profile"],
  ]) {
    await site.put("content/" + path + ".md", `---
title: ${path}
date: 2024-01-01
${front}
---
## Start

${text}
## Middle

${text}
## End

${text}`);
  }
  return site;
}

test("profile defaults to posts only, allows per-record overrides and excludes standalone pages", async t => {
  const site = await profileSite(t);
  site.build();
  const html = path => site.read(path + "/index.html");
  for (const path of ["posts/example", "posts/nested/second", "notes/custom"]) {
    const page = await html(path);
    assert.match(page, /<html [^>]*data-rl-profile\b/, path);
    assert.match(page, /data-reading-layout="profile"/, path);
    assert.match(page, /class="rl-profile-stage"[^>]*aria-hidden="true"/, path);
    assert.doesNotMatch(page, /class="rl-stage-slot"/, path);
  }
  for (const path of ["posts/classic", "posts/invalid", "notes/default", "about"]) {
    const page = await html(path);
    assert.match(page, /data-reading-layout="reading"/, path);
    assert.doesNotMatch(page, /<html [^>]*data-rl-profile\b|class="rl-profile-stage"/, path);
  }
});

async function checkComposition(page, width, height) {
  await page.setViewportSize({ width, height });
  const state = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      stage: box(".rl-profile-stage"), badge: box(".rl-profile-badge"), title: box("h1"),
      rack: box(".rl-profile-rack"), header: box("#rl-hud-top"), reader: box(".rl-reader"),
    };
  });
  const { stage, badge, title, rack, header, reader } = state;
  const label = width + "×" + height + " " + JSON.stringify(state);
  assert.ok(!state.overflow && reader.right <= width + 1 && reader.left >= 0, label);
  assert.ok(rack.width > 0 && rack.height > 0 && badge.width > 0 && badge.top >= header.bottom - 1, label);
  assert.ok(badge.left >= stage.left && badge.right <= stage.right && badge.bottom <= stage.bottom, label);
  if (width > height) {
    assert.ok(stage.right <= reader.left && reader.width >= width * .45, label);
  } else {
    assert.ok(stage.bottom <= reader.top && title.bottom < height && reader.width > width * .8, label);
  }
}

test("the server-rendered profile fits narrow and wide screens without JS and prints only the article", async t => {
  const { page, base, errors } = await featurePage(t, await profileSite(t), {}, { js: false });
  await page.goto(base + "posts/example/");
  assert.equal(await page.locator(".rl-profile-badge strong").textContent(), "ABC-023");
  assert.ok(await page.locator('.rl-toc a[href="#middle"]').isVisible());
  for (const size of [[1440, 900], [390, 844], [320, 568]]) await checkComposition(page, ...size);
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".rl-profile-stage").isVisible(), false);
  assert.ok(await page.locator(".rl-prose").isVisible());
  assert.deepEqual(errors, []);
});

test("profile deep links, reading progress and PJAX history work without downloading a scene", async t => {
  const { page, base, errors } = await featurePage(t, await profileSite(t));
  const downloads = [];
  page.on("request", r => { if (/\/scene\.[^/]+\.js|\.glb$|\/poster-[^/]+\.webp$/.test(r.url())) downloads.push(r.url()); });
  await page.goto(base + "posts/example/#middle");
  await page.locator('.rl-toc a[href="#middle"][aria-current="location"]').waitFor();
  const stage = page.locator(".rl-profile-stage");
  assert.equal(await stage.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  const initial = await page.evaluate(() => ({
    scroll: scrollY, progress: document.querySelector("[data-profile-progress]").textContent,
    visible: document.querySelector("#middle").getBoundingClientRect().top >=
      document.querySelector("#rl-hud-top").getBoundingClientRect().bottom - 1,
  }));
  assert.ok(initial.scroll > 0 && initial.visible);
  assert.match(initial.progress, /[1-9]\d?%/);
  const shell = await page.locator("#rl-main").elementHandle();
  await page.evaluate(url => Rhine.navigate(url), base + "posts/nested/second/");
  assert.equal(await page.locator(".rl-profile-badge strong").textContent(), "LAB");
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.evaluate(() => scrollTo({ top: document.scrollingElement.scrollHeight, behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector("[data-profile-progress]").textContent.includes("100%"));
  assert.ok(await stage.evaluate(el =>
    el.querySelector(".rl-profile-rail i").getBoundingClientRect().bottom <=
      el.querySelector(".rl-profile-badge").getBoundingClientRect().top));
  await page.goBack();
  await page.locator('html:not(.rl-swapping) article[data-rl-id="ABC-023"]').waitFor();
  await page.waitForFunction(value => document.querySelector("[data-profile-progress]").textContent === value, initial.progress);
  assert.equal(await page.evaluate(() => scrollY), initial.scroll);
  assert.ok(await shell.evaluate(el => el.isConnected));
  assert.deepEqual(downloads, []);
  assert.deepEqual(errors, []);
});

test("switching from the live archive to profile parks the canvas and restores it for reading and home", async t => {
  const { page, base, errors } = await featurePage(t, await profileSite(t), {}, { viewport: { width: 480, height: 300 } });
  await exposeScene(page);
  page.setDefaultTimeout(90000);
  await page.goto(base);
  await waitLive(page);
  const canvas = await page.locator("#rl-scene canvas").elementHandle();
  const navigate = path => page.evaluate(url => Rhine.navigate(url), base + path);
  await navigate("posts/example/");
  await page.locator("html[data-rl-profile] .rl-profile-badge").waitFor();
  assert.ok(await page.evaluate(() => scene.paused && !scene.raf));
  assert.equal(await canvas.isVisible(), false);
  await navigate("posts/classic/");
  await page.waitForFunction(() => scene.mode === "detail" && scene.paused);
  assert.ok(await canvas.isVisible());
  for (let trip = 0; trip < 3; trip++) {
    await navigate("posts/example/");
    await navigate("");
    await page.waitForFunction(() => scene.mode === "archive" && !scene.paused);
    assert.ok(await canvas.evaluate(el => el === document.querySelector("#rl-scene canvas")));
    assert.ok(await canvas.isVisible());
  }
  assert.deepEqual(errors, []);
});

test("profile preserves a moving rack between articles and stops it when motion is reduced", async t => {
  const { page, base, errors } = await featurePage(t, await profileSite(t));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/");
  const rack = await page.locator(".rl-profile-rack").elementHandle();
  const turn = await rack.evaluateHandle(el => {
    const swing = el.querySelector(".rl-profile-disk").getAnimations().find(a => a.effect.getKeyframes()[0].transform);
    swing.pause();
    swing.currentTime = 4200;
    return swing;
  });
  await page.evaluate(url => Rhine.navigate(url), base + "posts/nested/second/");
  assert.ok(await rack.evaluate(el => el === document.querySelector(".rl-profile-rack")));
  assert.ok(await turn.evaluate(a => a.currentTime === 4200 && a.effect.target.getAnimations().includes(a)));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.querySelector(".rl-profile-stage").getAnimations({ subtree: true }).length);
  assert.deepEqual(errors, []);
});

test("profile settles text before feeding disks, then opens the command log and starts the wave", async t => {
  const { page, base, errors } = await featurePage(t, await profileSite(t));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    document.addEventListener("rl:navigate", () => queueMicrotask(() => {
      const post = document.querySelector(".rl-post--profile");
      if (!post) return;
      window.sequence = post.getAnimations({ subtree: true });
      sequence.forEach(a => a.pause());
    }));
  });
  await page.goto(base + "about/");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await page.evaluate(url => Rhine.navigate(url), base + "posts/example/");
    const timeline = await page.evaluate(() => {
      const range = (selector, property) => {
        const el = document.querySelector(selector);
        const effect = sequence.find(a => a.effect.target === el && property in a.effect.getKeyframes()[0]).effect;
        const { delay, endTime } = effect.getComputedTiming();
        return { start: delay, end: endTime };
      };
      return {
        text: range(".rl-reader", "opacity"),
        first: range(".rl-profile-disk", "scale"),
        last: range(".rl-profile-sleeve:last-child .rl-profile-disk", "scale"),
        log: range(".rl-profile-terminal + .rl-profile-terminal span", "translate"),
        wave: range(".rl-profile-sleeve:last-child .rl-profile-disk", "transform"),
      };
    });
    const { text, first, last, log, wave } = timeline;
    assert.ok(text.end <= 700 && first.start > text.end && first.end < last.end);
    assert.ok(log.start > first.end && log.end > last.end && log.end < wave.start);
    assert.ok(width === 390 ? log.end < 1350 : log.end === 2400);
    await page.evaluate(url => Rhine.navigate(url), base + "about/");
    await page.goBack();
    await page.locator("html[data-rl-profile]:not(.rl-swapping)").waitFor();
    assert.equal(await page.evaluate(() => window.sequence.length), 0);
    await page.evaluate(url => Rhine.navigate(url), base + "about/");
  }
  assert.deepEqual(errors, []);
});

test("profile repeats the staggered swing even with the 3D background off", async t => {
  const site = await profileSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n[params.rhine.article]\nlayout = "profile"\n');
  const { page, base, errors } = await featurePage(t, site);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/");
  const rack = page.locator(".rl-profile-rack");
  const timing = () => rack.evaluate(el => [...el.querySelectorAll(".rl-profile-disk")].map(disk => {
    const swing = disk.getAnimations().find(a => a.effect.getKeyframes()[0].transform);
    if (!swing) return null;
    const light = disk.querySelector(".rl-profile-reflection");
    const reflection = light?.getAnimations()[0];
    const profile = (animation, property) => {
      const { duration, delay } = animation.effect.getTiming();
      const frames = animation.effect.getKeyframes();
      return { duration, delay, stops: frames.map(frame => Math.round(frame.computedOffset * duration)),
        moves: frames.some(frame => frame.transform !== undefined && frame.transform !== frames[0].transform),
        steady: frames.at(frames.length / 2 - 1)[property] === frames.at(frames.length / 2)[property] };
    };
    return [profile(swing, "transform"), disk.parentElement.dataset.rackDepth, light ? {
      ...profile(reflection, "opacity"), count: light.getAnimations().length,
      opacity: reflection.effect.getKeyframes().map(frame => frame.opacity),
    } : null];
  }));
  await page.waitForFunction(() => document.querySelector(".rl-profile-disk").getAnimations().length);
  const turns = start => Array.from({ length: 12 }, (_, i) => {
    const motion = { duration: 2600, delay: start + (11 - i) * 80, stops: [0, 900, 1700, 2600], moves: true, steady: true };
    return [motion, i < 5 ? "far" : "near", i < 5 ? null : {
      ...motion, moves: false, count: 1, opacity: ["0", "1", "1", "0"],
    }];
  });
  assert.deepEqual(await timing(), turns(2800));
  await page.waitForFunction(() => !document.querySelector(".rl-profile-rack").getAnimations({ subtree: true }).length, null, { timeout: 9000 });
  await page.waitForFunction(() => document.querySelector(".rl-profile-disk").getAnimations().length);
  assert.deepEqual(await timing(), turns(0));
  const samples = await rack.evaluate(el => {
    const light = el.querySelector('[data-rack-depth="near"] .rl-profile-reflection');
    const animation = light.getAnimations()[0];
    animation.pause();
    return [0, 450, 900, 1700, 2600].map(time => {
      animation.currentTime = animation.effect.getTiming().delay + time;
      const style = getComputedStyle(light);
      return { opacity: Number(style.opacity), transform: style.transform, visible: light.checkVisibility() };
    });
  });
  assert.ok(samples.every(sample => sample.visible));
  assert.equal(samples[0].opacity, 0);
  assert.ok(samples[1].opacity > 0 && samples[1].opacity < 1);
  assert.equal(samples[2].opacity, 1);
  assert.equal(samples[3].opacity, 1);
  assert.equal(samples[4].opacity, 0);
  assert.ok(samples.every(sample => sample.transform === "none"));
  assert.deepEqual(samples[2], samples[3]);
  assert.deepEqual(samples[0], samples[4]);
  assert.deepEqual(errors, []);
});
