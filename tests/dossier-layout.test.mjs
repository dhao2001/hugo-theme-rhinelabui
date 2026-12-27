import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { featurePage, featureSite } from "./feature-site.mjs";
import { exposeScene } from "./film-harness.mjs";
import { execFileSync } from "node:child_process";
import { buildSite, serve, waitLive } from "./harness.mjs";

async function populateDossierSite(site) {
  await site.put("hugo.toml", site.config + '\n[params.rhine.article]\nlayout = "dossier"\n');
  const text = "Enough text to exercise the document scroll range.\n\n".repeat(16);
  for (const [path, front] of [
    ["posts/example", "fileNumber: ABC-023"],
    ["posts/nested/second", "rhineBadge: LAB"],
    ["posts/classic", "rhineLayout: cassette"],
    ["posts/invalid", "rhineLayout: unexpected"],
    ["notes/default", ""],
    ["notes/custom", "rhineLayout: dossier"],
    ["about", "rhineLayout: dossier"],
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

async function dossierSite(t) {
  return populateDossierSite(await featureSite(t));
}

let defaultCleanups = [], defaultSite;
before(async () => {
  const scope = { after: fn => defaultCleanups.push(fn) };
  defaultSite = await dossierSite(scope);
  await mkdir(defaultSite.dest, { recursive: true });
  const server = await serve(defaultSite.dest, "/blog/");
  scope.after(() => server.close());
  defaultSite.origin = server.origin;
  defaultSite.build(server.origin + "/blog/");
});
after(async () => {
  for (const fn of defaultCleanups.reverse()) await fn();
  defaultCleanups = [];
});

test("dossier applies across archive sections, allows per-record overrides and excludes standalone pages", async () => {
  const html = path => defaultSite.read(path + "/index.html");
  for (const path of ["posts/example", "posts/nested/second", "notes/default", "notes/custom"]) {
    const page = await html(path);
    assert.match(page, /<html [^>]*data-rl-dossier\b/, path);
    assert.match(page, /data-rl-layout="dossier"/, path);
    assert.match(page, /class="rl-dossier-stage"[^>]*aria-hidden="true"/, path);
    assert.doesNotMatch(page, /class="rl-stage-slot"/, path);
  }
  for (const path of ["posts/classic", "posts/invalid", "about"]) {
    const page = await html(path);
    assert.match(page, /data-rl-layout="cassette"/, path);
    assert.doesNotMatch(page, /<html [^>]*data-rl-dossier\b|class="rl-dossier-stage"/, path);
  }
});

test("exampleSite builds and passes offline checks in cassette and dossier layouts", async t => {
  const { dest, read } = await featureSite(t);
  const base = "https://example.org/blog/";
  buildSite(base, dest);
  assert.match(await read("notes/explain-buffers/index.html"), /data-rl-layout="cassette"/);
  execFileSync("python3", ["scripts/ci/check-site.py", dest, base]);

  const override = join(dirname(dest), "dossier.toml");
  await writeFile(override, '[params.rhine.article]\nlayout = "dossier"\n');
  buildSite(base, dest, { config: "hugo.toml," + override });
  assert.match(await read("notes/explain-buffers/index.html"), /data-rl-layout="dossier"/);
  execFileSync("python3", ["scripts/ci/check-site.py", dest, base]);
});

async function checkComposition(page, width, height) {
  await page.setViewportSize({ width, height });
  const state = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
      locator: box(".rl-dossier-rail i"),
      progress: box("[data-dossier-progress]"),
      logs: [...document.querySelectorAll(".rl-dossier-log span")].map(el => el.scrollWidth - el.clientWidth),
      statuses: [...document.querySelectorAll(".rl-dossier-status")].map(el => el.scrollWidth - el.clientWidth),
      upper: box(".rl-dossier-terminal"), lower: box(".rl-dossier-terminal + .rl-dossier-terminal"),
      label: box(".rl-dossier-label"), section: box("[data-dossier-section]"),
      layers: ["terminal", "rack", "badge"].map(name => getComputedStyle(document.querySelector(".rl-dossier-" + name)).zIndex),
      overflow: document.documentElement.scrollWidth > innerWidth,
      stage: box(".rl-dossier-stage"), badge: box(".rl-dossier-badge"), title: box("h1"),
      rack: box(".rl-dossier-rack"), header: box("#rl-hud-top"), reader: box(".rl-reader"),
    };
  });
  const { stage, badge, title, rack, header, reader } = state;
  const label = width + "×" + height + " " + JSON.stringify(state);
  assert.ok(!state.overflow && reader.right <= width + 1 && reader.left >= 0, label);
  assert.ok(rack.width > 0 && rack.height > 0 && badge.width > 0 && badge.top >= header.bottom - 1, label);
  assert.ok(badge.left >= stage.left && badge.right <= stage.right && badge.bottom <= stage.bottom, label);
  const z = state.layers.map(Number);
  assert.ok(z.every(Number.isFinite) && z[0] < z[1] && z[1] < z[2], label);
  assert.ok(state.section.right <= state.upper.right + 1, label);
  if (width > height) {
    assert.ok(state.statuses.every(overflow => overflow <= 1) && state.progress.right <= stage.width * (width < 1280 ? .45 : .28), label);
    if (width >= 1280) assert.ok(state.logs.every(overflow => overflow <= 1), label);
    assert.ok(state.upper.right < badge.left && state.lower.bottom < state.label.top, label);
    assert.ok(stage.right <= reader.left && reader.width >= Math.min(780, width * .45), label);
  } else {
    assert.ok(state.locator.top >= stage.top && state.locator.bottom <= badge.top, label);
    assert.ok(stage.bottom <= reader.top && title.bottom < height && reader.width > width * .8, label);
  }
}

test("the server-rendered dossier fits narrow and wide screens without JS and prints only the article", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite, {}, { js: false });
  await page.goto(base + "posts/example/");
  assert.equal(await page.locator(".rl-dossier-badge strong").textContent(), "ABC-023");
  assert.ok(await page.locator('.rl-toc a[href="#middle"]').isVisible());
  for (const size of [[920, 800], [1280, 800], [1440, 900], [1920, 1080], [2560, 1440], [3440, 1440],
    [1920, 600], [1280, 660], [768, 1024], [390, 844], [320, 568]]) await checkComposition(page, ...size);
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".rl-dossier-stage").isVisible(), false);
  assert.ok(await page.locator(".rl-prose").isVisible());
  assert.deepEqual(errors, []);
});

test("dossier deep links, reading progress and PJAX history work without downloading a scene", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  const downloads = [];
  page.on("request", r => { if (/\/scene\.[^/]+\.js|\.glb$|\/poster-[^/]+\.webp$/.test(r.url())) downloads.push(r.url()); });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/#middle");
  await page.locator('.rl-toc a[href="#middle"][aria-current="location"]').waitFor();
  const stage = page.locator(".rl-dossier-stage");
  const cursor = page.locator(".rl-dossier-rail i");
  const durations = await cursor.evaluate(el => el.getAnimations().map(a => Number(a.effect.getTiming().duration)));
  assert.ok(durations.length === 1 && durations[0] > 0, String(durations));
  const initial = await page.evaluate(() => ({
    viewport: { width: innerWidth, height: innerHeight }, scroll: scrollY, progress: document.querySelector("[data-dossier-progress]").textContent,
    visible: document.querySelector("#middle").getBoundingClientRect().top >=
      document.querySelector("#rl-hud-top").getBoundingClientRect().bottom - 1,
  }));
  assert.ok(initial.scroll > 0 && initial.visible);
  assert.match(initial.progress, /[1-9]\d?%/);
  const shell = await page.locator("#rl-main").elementHandle();
  await page.evaluate(url => Rhine.navigate(url), base + "posts/nested/second/");
  assert.equal(await page.locator(".rl-dossier-badge strong").textContent(), "LAB");
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.evaluate(() => scrollTo({ top: document.scrollingElement.scrollHeight, behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector("[data-dossier-progress]").textContent.includes("100%"));
  await finishEntrance(page);
  for (const height of [800, 660]) {
    await page.setViewportSize({ width: 1280, height });
    const positions = await stage.evaluate(el => {
      const marker = el.querySelector(".rl-dossier-rail i");
      const [animation] = marker.getAnimations();
      const duration = Number(animation.effect.getTiming().duration);
      animation.pause();
      const rail = marker.parentElement.getBoundingClientRect();
      const start = parseFloat(getComputedStyle(marker).top) / rail.height;
      const samples = [0, duration / 2, duration].map(time => {
        animation.currentTime = time;
        const rect = marker.getBoundingClientRect();
        return (rect.top + rect.height / 2 - rail.top) / rail.height;
      });
      const badge = el.querySelector(".rl-dossier-badge").getBoundingClientRect();
      return { start, samples, bottom: (badge.bottom - rail.top) / rail.height };
    });
    const { start, samples, bottom } = positions;
    assert.ok(samples[1] > bottom && samples[1] > start, String(samples));
    assert.ok(Math.abs(samples[0] - start) < .01 && Math.abs(samples[2] - start) < .01, String(samples));
  }
  await page.setViewportSize(initial.viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.querySelector(".rl-dossier-rail i").getAnimations().length);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goBack();
  await page.locator('html:not(.rl-swapping) article[data-rl-id="ABC-023"]').waitFor();
  await page.waitForFunction(value => document.querySelector("[data-dossier-progress]").textContent === value, initial.progress);
  assert.equal(await page.evaluate(() => scrollY), initial.scroll);
  assert.ok(await shell.evaluate(el => el.isConnected));
  await page.evaluate(() => localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off" })));
  await page.reload();
  await page.locator("html.rl-lite").waitFor();
  assert.equal(await cursor.evaluate(el => el.getAnimations().length), 0);
  assert.deepEqual(downloads, []);
  assert.deepEqual(errors, []);
});

test("switching from the live archive to dossier parks the canvas and restores it for cassette and home", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite, {}, { viewport: { width: 480, height: 300 } });
  await exposeScene(page);
  page.setDefaultTimeout(90000);
  const downloads = [];
  page.on("request", r => { if (/\/scene\.[^/]+\.js|\.glb$/.test(r.url())) downloads.push(r.url()); });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "notes/short/");
  await page.waitForFunction(() => document.querySelector("[data-dossier-section]").textContent === "SECTION 01 / 01");
  assert.deepEqual(downloads, []);
  await page.evaluate(url => Rhine.navigate(url), base);
  await waitLive(page);
  await page.locator("html.rl-live #rl-scene canvas").waitFor();
  await page.evaluate(() => {
    window.restY = scene.model.position.y;
    Rhine.navigate(document.querySelector('[data-rl-action="open"]').href);
  });
  await page.waitForFunction(() => scene.dossierStart !== undefined && scene.model.position.y > restY + .1);
  await page.evaluate(url => Rhine.navigate(url), base);
  await page.waitForFunction(() => scene.mode === "archive" && !scene.paused &&
    scene.dossierStart === undefined && Math.abs(scene.model.position.y - restY) < .1);
  const canvas = await page.locator("#rl-scene canvas").elementHandle();
  const navigate = path => page.evaluate(url => Rhine.navigate(url), base + path);
  await navigate("posts/example/");
  await page.locator("html[data-rl-dossier] .rl-dossier-badge").waitFor();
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

async function finishEntrance(page) {
  await page.locator(".rl-post--dossier").evaluate(el => {
    for (const a of el.getAnimations({ subtree: true })) if (a.effect.getTiming().iterations !== Infinity) a.finish();
  });
  await page.waitForFunction(() => !document.querySelector(".rl-dossier-building"));
  assert.equal(await page.locator(".rl-dossier-sleeve").count(), 12);
}

async function nextGesture(page) {
  await page.clock.fastForward("00:16");
  return page.locator(".rl-dossier-rack").evaluate(el => {
    const lights = [...el.querySelectorAll(".rl-dossier-reflection")];
    const delays = lights.map(light => light.getAnimations()[0]?.effect.getTiming().delay);
    const flips = [...el.querySelectorAll(".rl-dossier-disk")].flatMap(d => d.getAnimations());
    if (lights.length !== 12 || lights.some(l => l.getAnimations().length !== 1)) throw Error("overlap or missing light");
    if (flips.length && flips.length !== 12) throw Error("partial flip");
    if (!delays.every((d, i) => !i || d < delays[i - 1])) throw Error("wrong direction");
    return flips.length ? "flip" : "read";
  });
}

async function startFlip(page, url) {
  await page.clock.install();
  await page.goto(url);
  await finishEntrance(page);
  for (let i = 0; i < 3; i++) {
    if (await nextGesture(page) === "flip") return;
    await page.locator(".rl-dossier-rack").evaluate(el => el.getAnimations({ subtree: true }).forEach(a => a.finish()));
  }
  assert.fail("missing flip");
}

test("dossier settles an active flip and rolls the conveyor continuously across article switches", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startFlip(page, base + "posts/example/");
  const rack = await page.locator(".rl-dossier-rack").elementHandle();
  const state = await rack.evaluate(async (el, url) => {
    const disk = el.querySelector(".rl-dossier-disk");
    const swing = disk.getAnimations()[0];
    swing.pause();
    const { delay, duration } = swing.effect.getTiming();
    swing.currentTime = delay + duration / 2;
    const pose = () => new DOMMatrix(getComputedStyle(disk).transform).toFloat32Array();
    const tilt = pose();
    let smooth, clock;
    el.closest("#rl-swap").addEventListener("dossier-exit", () => queueMicrotask(() => {
      smooth = swing.playState === "idle" && pose().every((value, i) => Math.abs(value - tilt[i]) < .01);
      clock = el.getAnimations()[0];
    }), { once: true });
    await Rhine.navigate(url);
    const remaining = clock.effect.getTiming().duration - clock.currentTime;
    const start = selector => document.querySelector(selector).getAnimations()[0].effect.getTiming().delay;
    const reads = [...el.querySelectorAll(".rl-dossier-sleeve:not([data-rack-clone]) .rl-dossier-reflection")]
      .map(light => light.getAnimations()[0].effect.getTiming().delay);
    return {
      smooth, carried: el === document.querySelector(".rl-dossier-rack") && el.getAnimations()[0] === clock,
      delayed: [start(".rl-dossier-badge strong"), start(".rl-reader-eyebrow b"), ...reads].every(d => d > remaining),
      reverse: reads.every((d, i) => !i || d < reads[i - 1]),
      building: !!document.querySelector(".rl-dossier-building"), reading: el.classList.contains("rl-dossier-reading"),
    };
  }, base + "notes/default/");
  assert.deepEqual(state, { smooth: true, carried: true, delayed: true, reverse: true, building: false, reading: false });
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".rl-reader")).opacity === "1");
  assert.equal(await page.locator(".rl-dossier-sleeve").count(), 15);
  await page.locator(".rl-dossier-rack.rl-dossier-reading").waitFor();
  assert.equal(await page.locator(".rl-dossier-sleeve").count(), 12);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.querySelector(".rl-dossier-stage").getAnimations({ subtree: true }).length);
  assert.match(await page.locator(".rl-dossier-label span").textContent(), /notes/i);
  assert.deepEqual(errors, []);
});

test("switch console tracks optical travel and reverse reads, then restores both archive buffers", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  const logs = page.locator(".rl-dossier-log span");
  for (const [width, height] of [[1280, 800], [1280, 640], [390, 840]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(base + "posts/example/");
    await finishEntrance(page);
    const source = await logs.allTextContents();
    const { destination, firstFrame } = await page.evaluate(async url => {
      const doc = new DOMParser().parseFromString(await (await fetch(url)).text(), "text/html");
      let firstFrame;
      document.addEventListener("rl:beforeswap", () => requestAnimationFrame(() => {
        firstFrame = document.querySelector(".rl-dossier-log span").textContent;
      }), { once: true });
      await Rhine.navigate(url);
      return { firstFrame, destination: [...doc.querySelectorAll(".rl-dossier-log span")].map(el => el.textContent) };
    }, base + "notes/default/");
    assert.match(firstFrame, /^ARCHIVE BUS \/\/ OPTICAL SEEK\n/);
    const { frames, handoff } = await page.locator(".rl-dossier-stage").evaluate(async stage => {
      const tracks = [...stage.querySelectorAll(".rl-dossier-log span")].filter(el => el.getClientRects().length);
      const pulses = [...stage.querySelectorAll(".rl-dossier-sleeve:not([data-rack-clone]) .rl-dossier-reflection")]
        .reverse().map(el => el.getAnimations()[0].effect.getTiming());
      const animations = stage.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity);
      animations.forEach(a => a.pause());
      const sample = async time => {
        animations.forEach(a => { a.currentTime = time; });
        await new Promise(requestAnimationFrame);
        for (const track of tracks) {
          const style = getComputedStyle(track.closest(".rl-dossier-log"));
          if (+style.opacity <= 0 || style.clipPath !== "none" || track.scrollWidth > track.clientWidth ||
            track.textContent.split("\n").some(line => !/^[ -~]{1,28}$/.test(line))) throw Error(track.textContent);
        }
        return tracks[0].textContent.split("\n").slice(-2).join("\n");
      };
      const times = [250, pulses[0].delay - 20, ...pulses.map(p => p.delay + 1), pulses[11].delay + pulses[11].duration + 100];
      const result = [];
      for (const time of times) result.push(await sample(time));
      const outgoing = tracks.map(track => track.textContent.split("\n"));
      animations.forEach(a => { a.currentTime = pulses[11].delay + pulses[11].duration + 266; });
      await new Promise(requestAnimationFrame);
      const handoff = tracks.map((track, i) => ({
        outgoing: outgoing[i], lines: track.textContent.split("\n"),
        tail: track.querySelector("code.rl-dossier-telemetry")?.textContent,
        overflow: track.scrollWidth - track.clientWidth,
        height: track.getBoundingClientRect().height / parseFloat(getComputedStyle(track).lineHeight),
        transform: getComputedStyle(track).transform,
      }));
      return { frames: result, handoff };
    });
    assert.equal(handoff.length, width === 1280 ? 2 : 1);
    handoff.forEach(({ outgoing, lines, tail, overflow, height, transform }, i) => {
      const rows = i ? 4 : 7;
      const remaining = outgoing.slice(2);
      assert.equal(tail, remaining.join("\n"));
      assert.deepEqual(lines, remaining.concat(destination[i].split("\n").slice(0, 2)));
      assert.equal(lines.length, rows);
      assert.ok(Math.abs(height - rows) < .05, String(height));
      assert.equal(transform, "none");
      assert.ok(overflow <= 0, `width ${width}, overflow ${overflow}`);
    });
    assert.match(frames[0], /^[.:|!]{28}\nSEEK .*SCAN$/);
    assert.match(frames[1], /=+ LOCK\nSEEK .*LOCK$/);
    for (let k = 1; k <= 12; k++) {
      const bar = "#".repeat(k).padEnd(12, ".").match(/.{4}/g).join(" ");
      assert.equal(frames[k + 1].split("\n")[0], `SLEEVE  ${bar} ${String(k).padStart(2, "0")}/12`);
    }
    assert.match(frames.at(-1), /12\/12\nCRC <[A-F0-9]{4}:[A-F0-9]{4}> \/\/ PASS \[OK\]$/);
    await finishEntrance(page);
    assert.deepEqual(await logs.allTextContents(), destination);
    await page.evaluate(url => Rhine.navigate(url), base + "posts/example/");
    assert.match(await logs.first().textContent(), /SEEK  \[/);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => !document.querySelector(".rl-dossier-telemetry"));
    assert.deepEqual(await logs.allTextContents(), source);
  }
  assert.deepEqual(errors, []);
});

test("interrupting a dossier conveyor transfer before reader mount disposes the unclaimed roll", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/");
  const rack = await page.locator(".rl-dossier-rack").elementHandle();
  await page.evaluate(base => new Promise(resolve => {
    document.addEventListener("rl:beforeswap", () => {
      window.roll = document.querySelector(".rl-dossier-rack").getAnimations()[0];
      requestAnimationFrame(() => {
        window.unclaimed = document.querySelector(".rl-dossier-log span");
        resolve(Rhine.navigate(base + "about/"));
      });
    }, { once: true });
    Rhine.navigate(base + "notes/default/");
  }), base);
  assert.equal(await page.evaluate(() => roll.playState), "idle");
  assert.match(await page.evaluate(() => unclaimed.textContent), /^COLUMBIA DIGITAL ARCHIVE/);
  assert.equal(await page.evaluate(() => unclaimed.classList.contains("rl-dossier-telemetry")), false);
  assert.equal(await rack.evaluate(el => el.querySelectorAll(".rl-dossier-sleeve").length), 12);
  assert.equal(await page.locator(".rl-swapping,.rl-dossier-switch,.rl-dossier-leaving").count(), 0);
  assert.deepEqual(errors, []);
});

test("dossier carries both locator directions but skips the conveyor for history and fragments", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/");
  await finishEntrance(page);
  await page.evaluate(() => document.querySelector("#middle").scrollIntoView({ behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector(".rl-dossier-log span").textContent.includes(
    "CHAPTER REGISTER UPDATED\nACTIVE SECTION 02 / 03 // OFFSET SYNCHRONIZED"));
  await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector("[data-dossier-progress]").textContent.includes("100%"));
  for (const [phase, path] of [[3000, "notes/default/"], [11000, "posts/nested/second/"]]) {
    const delta = await page.evaluate(async ([phase, url]) => {
      const animations = () => document.querySelector(".rl-dossier-rail i").getAnimations();
      animations()[0].currentTime = phase;
      const start = performance.now();
      await Rhine.navigate(url);
      return animations().map(a => Number(a.currentTime) - phase - (performance.now() - start));
    }, [phase, base + path]);
    assert.equal(delta.length, 1);
    assert.ok(Math.abs(delta[0]) < 100, String(delta));
    await finishEntrance(page);
  }
  for (const navigate of [() => page.goBack(), () => page.goForward(),
    () => page.evaluate(url => Rhine.navigate(url), base + "posts/example/#middle")]) {
    await page.evaluate(() => { window.arrived = new Promise(resolve =>
      document.addEventListener("rl:navigate", () => resolve(), { once: true })); });
    await navigate();
    await page.evaluate(() => window.arrived);
    assert.equal(await page.locator("[data-rack-clone]").count(), 0);
  }
  assert.ok(await page.evaluate(() => scrollY > 0));
  assert.deepEqual(errors, []);
});

test("a scrolled-away banner rolls after swap and releases its sleeves on interruption", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.setViewportSize({ width: 390, height: 840 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/#middle");
  const old = await page.locator(".rl-dossier-rack").elementHandle();
  assert.ok(await old.evaluate(el => el.getBoundingClientRect().bottom < 0));
  await page.evaluate(url => Rhine.navigate(url), base + "notes/default/");
  assert.equal(await old.evaluate(el => el.isConnected), false);
  const rack = await page.locator(".rl-dossier-rack").elementHandle();
  assert.equal(await page.locator(".rl-dossier-sleeve").count(), 15);
  await page.evaluate(url => Rhine.navigate(url), base + "about/");
  assert.equal(await rack.evaluate(el => el.querySelectorAll(".rl-dossier-sleeve").length), 12);
  assert.deepEqual(errors, []);
});

test("dossier orders the disk feed, shortens banner entry and skips entry on history traversal", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    document.addEventListener("rl:navigate", () => queueMicrotask(() => {
      const post = document.querySelector(".rl-post--dossier");
      if (!post) return;
      window.sequence = post.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity);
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
        const effect = sequence.find(a => a.effect.target === el && (!property || property in a.effect.getKeyframes()[0])).effect;
        const { delay, endTime } = effect.getComputedTiming();
        return { start: delay, end: endTime };
      };
      return {
        text: range(".rl-reader", "opacity"),
        count: document.querySelectorAll(".rl-dossier-sleeve").length,
        feed: range(".rl-dossier-rack", undefined),
        scan: range(".rl-dossier-badge strong"),
        plaque: range(".rl-reader-eyebrow b", "transform"),
        firstRead: range(".rl-dossier-sleeve:nth-child(12) .rl-dossier-reflection", "opacity"),
        lastRead: range(".rl-dossier-reflection", "opacity"),
        plate: range(".rl-dossier-plate", "transform"),
        log: range(".rl-dossier-log span", "transform"),
        hidden: sequence.some(a => !a.effect.target.getClientRects().length),
      };
    });
    const { text, count, feed, scan, plaque, firstRead, lastRead, plate, log, hidden } = timeline;
    assert.equal(count, 20);
    assert.equal(hidden, false);
    assert.ok(text.end < feed.end && feed.end < scan.start);
    assert.equal(plaque.start, scan.start);
    assert.ok(feed.end < firstRead.start && firstRead.start < lastRead.start);
    assert.ok(plate.end < log.start && lastRead.end < log.start);
    totals.push(log.end);
    await finishEntrance(page);
    assert.equal(await page.locator(".rl-dossier-rail i").evaluate(el => el.getAnimations().length), width === 390 ? 0 : 1);
    await page.evaluate(url => { window.departure = Rhine.navigate(url); }, base + "about/");
    await page.locator(".rl-dossier-leaving .rl-dossier-sleeve:nth-last-child(20)").waitFor({ state: "attached" });
    assert.ok(await page.locator(".rl-dossier-stage").evaluate(stage =>
      getComputedStyle(stage).opacity === "1" && !stage.classList.contains("rl-dossier-arriving") &&
      [...stage.querySelectorAll(".rl-dossier-sleeve")].every(el => Number(getComputedStyle(el).opacity) > 0)));
    await page.evaluate(() => window.departure);
    await page.goBack();
    await page.locator("html[data-rl-dossier]:not(.rl-swapping)").waitFor();
    assert.equal(await page.evaluate(() => window.sequence.length), 0);
    await page.goBack();
    await page.locator('html[data-rl-kind="page"]:not(.rl-swapping)').waitFor({ state: "attached" });
    await page.goForward();
    await page.locator("html[data-rl-dossier]:not(.rl-swapping)").waitFor();
    assert.equal(await page.evaluate(() => window.sequence.length), 0);
    await page.goForward();
    await page.locator('html[data-rl-kind="page"]:not(.rl-swapping)').waitFor({ state: "attached" });
  }
  assert.ok(totals[1] < totals[0]);
  assert.deepEqual(errors, []);
});

test("dossier repeats the staggered swing even with the 3D background off", async t => {
  const site = await dossierSite(t);
  await site.put("hugo.toml", site.config + '\n[params.rhine]\nliveBackground = "off"\n[params.rhine.article]\nlayout = "dossier"\n');
  const { page, base, errors } = await featurePage(t, site);
  // Explicit full motion overrides the fixture's reduced OS preference.
  await page.addInitScript(() => localStorage.setItem("rl-settings", '{"motion":"full"}'));
  await startFlip(page, base + "posts/example/");
  const rack = page.locator(".rl-dossier-rack");
  const disks = await rack.evaluate(el => [...el.querySelectorAll(".rl-dossier-disk")].map(disk => {
    const swing = disk.getAnimations().find(a => a.effect.getKeyframes()[0].transform);
    const { delay, duration } = swing.effect.getTiming();
    const frames = swing.effect.getKeyframes();
    const stops = frames.map(f => f.computedOffset);
    const light = disk.querySelector(".rl-dossier-reflection");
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
    assert.deepEqual(light, { delay, duration, stops, opacity: [0, 1, 1, 0] });
    assert.ok(samples.every(s => s.transform === "none"));
    const [start, rising, tilted, held, end] = samples.map(s => s.opacity);
    assert.deepEqual([start, tilted, held, end], [0, 1, 1, 0]);
    assert.ok(rising > 0 && rising < 1);
  }
  await rack.evaluate(el => el.getAnimations({ subtree: true }).forEach(a => a.finish()));
  assert.deepEqual(errors, []);
});

test("idle rack deals balanced serial waves while diagnostics scroll above pinned readouts", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/example/");
  assert.equal(await page.locator(".rl-reader").evaluate(el => getComputedStyle(el).opacity), "1");
  await finishEntrance(page);
  const tracks = page.locator(".rl-dossier-log span");
  const pinned = page.locator(".rl-dossier-log i");
  const initial = await tracks.allTextContents();
  const readings = await pinned.allTextContents();
  assert.deepEqual(initial.map(text => text.split("\n").length), [7, 4]);
  assert.ok(await tracks.evaluateAll(els => els.every(el => Math.abs(el.offsetHeight - el.parentElement.offsetHeight) <= 1)));
  const actions = [];
  for (let i = 0; i < 8; i++) {
    actions.push(await nextGesture(page));
    await page.locator(".rl-dossier-rack").evaluate(el => {
      const animations = el.getAnimations({ subtree: true });
      animations.slice(1).forEach(a => a.finish());
      animations[0].pause();
    });
    await page.clock.fastForward("00:16");
    assert.equal(await page.locator(".rl-dossier-rack").evaluate(el => {
      const animations = el.getAnimations({ subtree: true });
      animations.forEach(a => a.finish());
      return animations.length;
    }), 1);
  }
  for (const start of [0, 4]) assert.equal(actions.slice(start, start + 4).filter(a => a === "flip").length, 2);
  assert.doesNotMatch(actions.join(""), /(flip|read)\1\1/);
  assert.ok((await tracks.allTextContents()).every((value, i) => value !== initial[i]));
  assert.deepEqual(await pinned.allTextContents(), readings);
  await page.locator('.rl-toc a[href="#middle"]').evaluate(el => el.click());
  assert.equal(await page.locator(".rl-dossier-reading .rl-dossier-reflection").count(), 12);
  assert.deepEqual(errors, []);
});

test("disabling motion restores the label, removes transport sleeves and releases a paused exit", async t => {
  const { page, base, errors } = await featurePage(t, defaultSite);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 960, height: 480 });
  await page.goto(base + "posts/example/");
  const label = page.locator(".rl-dossier-label span");
  assert.equal(await label.textContent(), "SELECTING FILES");
  assert.equal(await page.locator(".rl-dossier-sleeve").count(), 20);
  assert.ok(await page.locator(".rl-dossier-log").evaluateAll(logs =>
    logs.every(log => !log.getAnimations({ subtree: true }).length)));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.querySelector(".rl-dossier-building"));
  assert.notEqual(await label.textContent(), "SELECTING FILES");
  assert.equal(await page.locator(".rl-dossier-sleeve").count(), 12);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForSelector('html[data-rl-motion="full"]');
  await page.evaluate(url => {
    window.departure = Rhine.navigate(url);
  }, base + "about/");
  await page.waitForFunction(() => {
    if (!document.querySelector(".rl-dossier-leaving")) return false;
    const wait = document.documentElement.getAnimations().find(a => !a.effect.getKeyframes().length);
    wait?.pause();
    return !!wait;
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator('html[data-rl-kind="page"]:not(.rl-swapping)').waitFor({ state: "attached" });
  assert.deepEqual(errors, []);
});
