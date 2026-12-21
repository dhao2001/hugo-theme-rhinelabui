import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";
import { exposeScene } from "./film-harness.mjs";
import { execFileSync } from "node:child_process";
import { buildSite, waitLive } from "./harness.mjs";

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
  await site.put("content/notes/short.md", "---\ntitle: Short\ndate: 2025-01-01\n---\nNo headings.");
  return site;
}

test("profile applies across archive sections, allows per-record overrides and excludes standalone pages", async t => {
  const site = await profileSite(t);
  site.build();
  const html = path => site.read(path + "/index.html");
  for (const path of ["posts/example", "posts/nested/second", "notes/default", "notes/custom"]) {
    const page = await html(path);
    assert.match(page, /<html [^>]*data-rl-profile\b/, path);
    assert.match(page, /data-reading-layout="profile"/, path);
    assert.match(page, /class="rl-profile-stage"[^>]*aria-hidden="true"/, path);
    assert.doesNotMatch(page, /class="rl-stage-slot"/, path);
  }
  for (const path of ["posts/classic", "posts/invalid", "about"]) {
    const page = await html(path);
    assert.match(page, /data-reading-layout="reading"/, path);
    assert.doesNotMatch(page, /<html [^>]*data-rl-profile\b|class="rl-profile-stage"/, path);
  }
});

test("exampleSite builds and passes offline checks with the profile default", async t => {
  const { dest, read } = await featureSite(t);
  const base = "https://example.org/blog/";
  buildSite(base, dest);
  assert.match(await read("notes/explain-buffers/index.html"), /data-reading-layout="profile"/);
  execFileSync("python3", ["scripts/ci/check-site.py", dest, base]);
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
  const downloads = [];
  page.on("request", r => { if (/\/scene\.[^/]+\.js|\.glb$/.test(r.url())) downloads.push(r.url()); });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "notes/short/");
  await page.waitForFunction(() => document.querySelector("[data-profile-section]").textContent === "SECTION 01 / 01");
  assert.deepEqual(downloads, []);
  await page.evaluate(url => Rhine.navigate(url), base);
  await waitLive(page);
  await page.locator("html.rl-live #rl-scene canvas").waitFor();
  await page.evaluate(() => {
    window.restY = scene.model.position.y;
    Rhine.navigate(document.querySelector('[data-rl-action="open"]').href);
  });
  await page.waitForFunction(() => scene.profileStart !== undefined && scene.model.position.y > restY + .1);
  await page.evaluate(url => Rhine.navigate(url), base);
  await page.waitForFunction(() => scene.mode === "archive" && !scene.paused &&
    scene.profileStart === undefined && Math.abs(scene.model.position.y - restY) < .1);
  const canvas = await page.locator("#rl-scene canvas").elementHandle();
  const navigate = path => page.evaluate(url => Rhine.navigate(url), base + path);
  await navigate("posts/example/");
  await page.locator("html[data-rl-profile] .rl-profile-badge").waitFor();
  assert.ok(await page.evaluate(() => scene.paused && !scene.raf));
  assert.equal(await canvas.isVisible(), false);
  await navigate("posts/classic/");
  await page.waitForFunction(() => scene.mode === "detail" && scene.paused);
  assert.ok(await canvas.isVisible());
  for (let trip = 0; trip < 2; trip++) {
    await navigate("posts/example/");
    await navigate("");
    await page.waitForFunction(() => scene.mode === "archive" && !scene.paused);
    assert.ok(await canvas.evaluate(el => el === document.querySelector("#rl-scene canvas")));
    assert.ok(await canvas.isVisible());
  }
  await navigate("posts/example/");
  await page.evaluate(() => {
    document.addEventListener("rl:beforeswap", () => requestAnimationFrame(() => {
      window.flashed = document.documentElement.classList.contains("rl-live");
    }), { once: true });
  });
  await navigate("about/");
  assert.equal(await page.evaluate(() => window.flashed), false);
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
    const { delay, duration } = swing.effect.getTiming();
    swing.currentTime = delay + duration / 2;
    return swing;
  });
  const seek = await turn.evaluate(a => a.currentTime);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/nested/second/");
  assert.ok(await rack.evaluate(el => el === document.querySelector(".rl-profile-rack")));
  assert.ok(await turn.evaluate((a, time) => a.currentTime === time && a.effect.target.getAnimations().includes(a), seek));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.querySelector(".rl-profile-stage").getAnimations({ subtree: true }).length);
  assert.deepEqual(errors, []);
});

test("interrupting a rack transfer before the reader mounts cancels the carried wave", async t => {
  const { page, base, errors } = await featurePage(t, await profileSite(t));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/");
  const swing = await page.locator(".rl-profile-disk").first().evaluateHandle(disk =>
    disk.getAnimations().find(a => a.effect.getKeyframes()[0].transform));
  await page.evaluate(base => new Promise(resolve => {
    document.addEventListener("rl:beforeswap", () => {
      requestAnimationFrame(() => resolve(Rhine.navigate(base + "about/")));
    }, { once: true });
    Rhine.navigate(base + "notes/default/");
  }), base);
  assert.equal(await swing.evaluate(a => a.playState), "idle");
  assert.deepEqual(errors, []);
});

test("profile orders the disk feed, shortens banner entry and skips entry on history traversal", async t => {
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
  const totals = [];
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
    assert.ok(text.start <= first.start && first.start < last.start);
    assert.ok(wave.start > first.start);
    totals.push(Math.max(text.end, last.end, log.end));
    await page.evaluate(url => Rhine.navigate(url), base + "about/");
    await page.goBack();
    await page.locator("html[data-rl-profile]:not(.rl-swapping)").waitFor();
    assert.equal(await page.evaluate(() => window.sequence.length), 0);
    await page.goBack();
    await page.locator('html[data-rl-kind="page"]:not(.rl-swapping)').waitFor({ state: "attached" });
    await page.goForward();
    await page.locator("html[data-rl-profile]:not(.rl-swapping)").waitFor();
    assert.equal(await page.evaluate(() => window.sequence.length), 0);
    await page.goForward();
    await page.locator('html[data-rl-kind="page"]:not(.rl-swapping)').waitFor({ state: "attached" });
  }
  assert.ok(totals[1] < totals[0]);
  assert.deepEqual(errors, []);
});

test("profile repeats the staggered swing even with the 3D background off", async t => {
  const site = await profileSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n[params.rhine.article]\nlayout = "profile"\n');
  const { page, base, errors } = await featurePage(t, site);
  await page.clock.install();
  // Explicit full motion overrides the fixture's reduced OS preference.
  await page.addInitScript(() => localStorage.setItem("rl-settings", '{"motion":"full"}'));
  await page.goto(base + "posts/example/");
  const rack = page.locator(".rl-profile-rack");
  await page.waitForFunction(() => document.querySelector(".rl-profile-disk").getAnimations().length);
  const disks = await rack.evaluate(el => [...el.querySelectorAll(".rl-profile-disk")].map(disk => {
    const swing = disk.getAnimations().find(a => a.effect.getKeyframes()[0].transform);
    const { delay, duration } = swing.effect.getTiming();
    const frames = swing.effect.getKeyframes();
    const stops = frames.map(f => f.computedOffset);
    const light = disk.querySelector(".rl-profile-reflection");
    const reflection = light?.getAnimations()[0];
    const samples = [];
    if (reflection) {
      reflection.pause();
      for (const offset of [0, stops[1] / 2, stops[1], stops[2], 1]) {
        reflection.currentTime = delay + offset * duration;
        const style = getComputedStyle(light);
        samples.push({ opacity: Number(style.opacity), transform: style.transform });
      }
    }
    return {
      depth: disk.parentElement.dataset.rackDepth, delay, duration, stops,
      poses: frames.map(f => f.transform), samples,
      light: light && {
        delay: reflection.effect.getTiming().delay, duration: reflection.effect.getTiming().duration,
        stops: reflection.effect.getKeyframes().map(f => f.computedOffset),
        opacity: reflection.effect.getKeyframes().map(f => Number(f.opacity)),
      },
    };
  }));
  assert.equal(disks.length, 12);
  for (const [i, { depth, delay, duration, stops, poses, light, samples }] of disks.entries()) {
    assert.equal(depth, i < 5 ? "far" : "near");
    if (i) assert.ok(delay < disks[i - 1].delay);
    assert.equal(stops.length, 4);
    assert.ok(stops[1] > 0 && stops[1] < stops[2] && Math.abs(stops[1] + stops[2] - 1) < 1e-6);
    assert.notEqual(poses[0], poses[1]);
    assert.deepEqual(poses, [poses[0], poses[1], poses[1], poses[0]]);
    if (depth === "far") assert.equal(light, null);
    else {
      assert.deepEqual(light, { delay, duration, stops, opacity: [0, 1, 1, 0] });
      assert.ok(samples.every(s => s.transform === "none"));
      const [start, rising, tilted, held, end] = samples.map(s => s.opacity);
      assert.deepEqual([start, tilted, held, end], [0, 1, 1, 0]);
      assert.ok(rising > 0 && rising < 1);
    }
  }
  await rack.evaluate(el => el.getAnimations({ subtree: true }).forEach(a => a.finish()));
  await page.clock.fastForward("01:00");
  assert.equal(await rack.evaluate(el => [...el.querySelectorAll(".rl-profile-disk")].filter(disk =>
    disk.getAnimations().some(a => a.playState === "running" && a.effect.getKeyframes()[0].transform)).length), 12);
  assert.deepEqual(errors, []);
});
