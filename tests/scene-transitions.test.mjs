import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openPage, startFixture, waitLive } from "./harness.mjs";

let fixture, urls;
before(async () => {
  fixture = await startFixture({ cassette: true });
  const { records } = await (await fetch(fixture.server.origin + "/archive.json")).json();
  urls = Object.fromEntries(records.map(record => [record.id, record.url]));
});
after(() => fixture?.close());

const sceneURL = /\/scene\.[^/?]+\.js$/;
async function open(t, reduced = false) {
  const { context, page, errors } = await openPage(fixture.browser, { viewport: { width: 480, height: 300 } });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
  page.setDefaultTimeout(90000);
  // Import the shipped module unmodified and expose its controller only in this page.
  await page.route(sceneURL, route => route.fulfill({
    contentType: "text/javascript",
    body: `import mount from ${JSON.stringify(route.request().url() + "?original")};
      export default async (...args) => window.scene = await mount(...args);`,
  }));
  return page;
}

test("cold X-006 → Home keeps the poster through warm-up and reveals only the archive preview", async t => {
  const page = await open(t);
  await page.goto(fixture.server.origin + urls["X-006"]);
  await page.evaluate(() => {
    window.samples = [];
    function sample() {
      const fallback = document.querySelector(".rl-fallback");
      if (fallback) {
        const live = document.documentElement.classList.contains("rl-live");
        samples.push({ live, fallback: fallback.checkVisibility(), poster: getComputedStyle(document.querySelector("#rl-poster")).opacity,
          lift: window.scene?.lift.value, detail: window.scene?.detail, clarity: window.scene?.modelClarity() });
      }
    }
    // Capture the exact reveal even if another RAF draws before the next sample.
    new MutationObserver(sample).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    requestAnimationFrame(function tick() { sample(); requestAnimationFrame(tick); });
  });
  await page.locator('.rl-nav a[href="/"]').evaluate(link => link.click());
  await waitLive(page);
  await page.waitForFunction(() => samples.filter(frame => frame.live).length >= 8);
  const frames = await page.evaluate(() => samples);
  assert.ok(frames.some(frame => !frame.live && frame.poster === "1"));
  assert.ok(frames.every(frame => !frame.fallback), "no list flash during PJAX swap or WebGL preparation");
  for (const frame of frames.filter(frame => frame.live)) {
    assert.ok(Math.abs(frame.lift - .4) < .01 && frame.detail < .01 && frame.clarity < .01, JSON.stringify(frame));
  }
});

for (const stage of ["mount", "readiness"]) test(`failed WebGL ${stage} restores the Home list and poster`, async t => {
  const page = await open(t);
  await page.route(sceneURL, route => route.fulfill({
    contentType: "text/javascript",
    body: stage === "mount" ? "export default () => { window.failed = true; throw Error('WebGL unavailable'); }" :
      `import mount from ${JSON.stringify(route.request().url() + "?original")};
        export default async (...args) => {
          const scene = await mount(...args);
          scene.waitUntilReady = async () => {
            await scene.ready;
            window.failed = true;
            throw Error('Readiness failed');
          };
          return scene;
        };`,
  }));
  await page.goto(fixture.server.origin + "/");
  await page.waitForFunction(() => window.failed);
  await page.locator(".rl-fallback a").first().waitFor();
  assert.equal(await page.locator("#rl-scene canvas").count(), 0);
  assert.equal(await page.locator("#rl-poster").evaluate(el => getComputedStyle(el).opacity), "1");
});

const navigate = (page, target) => page.evaluate(url => window.Rhine.navigate(url), urls[target] ?? target);
const settled = page => page.waitForFunction(() => scene.paused && !document.hidden);

async function detail(t, reduced = false) {
  const page = await open(t, reduced);
  await page.goto(fixture.server.origin + "/");
  await waitLive(page);
  await page.evaluate(() => {
    const probe = window.probe = { frames: [], label: scene.selectedSlot };
    const { update, drawLabel, drawFrame } = scene;
    scene.drawLabel = function (slot) {
      probe.label = slot;
      return drawLabel.call(this, slot);
    };
    const marks = document.querySelector("#rl-scene > svg.rl-inspection-marks");
    const squares = [...marks.querySelectorAll(".rl-inspection-corners rect")];
    probe.read = () => {
      const position = scene.cellPosition(scene.selectedCell);
      return {
        id: scene.options.index.records[scene.selectedSlot].id, label: scene.options.index.records[probe.label].id,
        mode: scene.mode, lift: scene.lift.value, detail: scene.detail, clarity: scene.modelClarity(),
        outgoing: scene.outgoing.length, visible: scene.model.visible, scan: scene.decryption.frame.phase,
        copies: scene.outgoing.map(o => ({
          id: scene.options.index.records[o.slot].id, lift: o.lift.value, clarity: o.clarity,
        })),
        camera: scene.camera.position.distanceTo(scene.cameraAim), pulse: scene.pulseGain,
        phase: scene.swap?.phase, age: scene.swap?.age, yaw: scene.rotation,
        swapping: !!scene.swap, scanTime: scene.decryption.frame.time, overlay: Number(marks.style.opacity),
        diagonal: marks.querySelector(".rl-inspection-lines").getAttribute("d"),
        corners: squares.filter(rect => marks.contains(rect) && rect.width.baseVal.value > 0).length,
        distance: Math.hypot(position.x - scene.columnCamera.value, position.z + 2.17 + scene.rail.value),
      };
    };
    // Simulate slow GPU admission. Swaps must cap even a 160 ms gap.
    // Hold a chosen pose during PJAX fetch/swap without changing the real paused flag.
    scene.update = function (time, ...args) {
      this.last = time - .16;
      update.call(this, time, ...args);
      const frame = probe.read();
      probe.frames.push(frame);
      if (probe.stop?.(frame)) probe.held = true;
    };
    scene.drawFrame = function (...args) {
      if (!probe.held) return drawFrame.apply(this, args);
    };
  });
  await navigate(page, "X-010");
  await settled(page);
  assertDetail(await page.evaluate(() => probe.read()), "X-010");
  await page.evaluate(() => { probe.frames = []; });
  return page;
}

function assertDetail(frame, id) {
  assert.equal(frame.mode, "detail");
  assert.equal(frame.id, id);
  assert.equal(frame.label, id);
  assert.equal(frame.visible, true);
  assert.equal(frame.outgoing, 0);
  assert.equal(frame.swapping, false);
  assert.equal(frame.overlay, 0);
  assert.equal(frame.scan, "clear");
  assert.ok(Math.abs(frame.camera - 66) < .01);
  assert.ok(Math.abs(frame.lift - 4.05) < .01 && frame.detail > .99 && frame.clarity > .99 && frame.distance < .01,
    JSON.stringify(frame));
}

test("detail swaps seal before cloning, then stagger return and extraction across and within columns", async t => {
  const page = await detail(t);
  for (const [from, to] of [["X-010", "X-016"], ["X-016", "X-011"]]) {
    await navigate(page, to);
    await settled(page);
    const frames = await page.evaluate(() => probe.frames.splice(0));
    assert.ok(frames.every(f => f.label === f.id && f.detail > .5));
    const seal = frames.filter(f => f.phase === "seal");
    assert.ok(seal.length >= 9);
    assert.ok(seal[0].age <= 1 / 60 && seal[0].clarity > .8);
    assert.ok(seal.every(f => f.id === from && !f.outgoing && f.lift > 4 && f.distance < .01));
    assert.ok(seal.at(-1).clarity < .05 && seal.at(-1).yaw < .005 && seal.at(-1).camera > 68);
    const after = frames.slice(frames.findIndex(f => f.id === to));
    assert.equal(after[0].phase, "handoff");
    assert.ok(after[0].copies[0].clarity < .05);
    const rising = after.find(f => f.lift > .001);
    assert.ok(rising.age >= .4 && rising.age < .46 && rising.copies[0].lift < 1);
    assert.ok(after.find(f => f.phase === "decrypt").age >= 1.38);
    assert.equal(after[0].copies[0].id, from);
    assert.ok(after[0].lift < .01 && after[0].distance > .1);
    assert.ok(after.some(f => f.lift > 0 && f.lift < 3.5 && f.distance > .06 && f.pulse > .1));
    assert.ok(after.some(f => f.lift > 0 && f.copies.some(o =>
      o.id === from && o.lift > 0 && o.lift < 3.5 && o.clarity < .1)));
    const peak = Math.max(...after.map(f => f.camera)) / 66 - 1;
    assert.ok(peak > .08 && peak < .21, String(peak));
    assert.deepEqual([...new Set(after.map(f => f.scan))],
      ["waiting", "joining", "connected", "retracting", "revealing", "clear"]);
    const joining = after.filter(f => f.scan === "joining");
    assert.ok(Math.abs(joining[1].scanTime - joining[0].scanTime - .05 * 2.5) < .001);
    assert.ok(after.some(f => f.scan === "connected" && f.clarity === 0 &&
      f.overlay === 1 && f.diagonal && f.corners === 4));
    assert.ok(after.at(-1).pulse < .001);
    assertDetail(after.at(-1), to);
  }
  await navigate(page, "X-011");
  await settled(page);
  const replay = await page.evaluate(() => [...probe.frames, probe.read()]);
  for (const frame of replay) assertDetail(frame, "X-011");
});

test("reduced motion replaces paused detail in one coherent pose", async t => {
  const page = await detail(t, true);
  await navigate(page, "X-016");
  await settled(page);
  const frames = await page.evaluate(() => probe.frames);
  assert.ok(frames.length);
  for (const frame of frames) assertDetail(frame, "X-016");
});

async function interrupt(page, id, target) {
  await page.evaluate(id => {
    probe.stop = frame => frame.id === id && frame.lift > 1 && frame.lift < 3.5;
  }, id);
  await navigate(page, target);
  await page.waitForFunction(() => probe.held);
  return page.evaluate(() => {
    probe.stop = null;
    probe.frames = [];
    return probe.read();
  });
}

async function interruptSeal(page) {
  await page.evaluate(() => { probe.stop = f => f.phase === "seal" && f.age > .18; });
  await navigate(page, "X-016");
  await page.waitForFunction(() => probe.held);
  return page.evaluate(() => {
    probe.stop = null;
    probe.frames = [];
    return probe.read();
  });
}

test("seal retargets A → B → C in place and reverses A → B → A without a clone", async t => {
  const page = await detail(t);
  for (const target of ["X-010", "X-008"]) {
    const held = await interruptSeal(page);
    await navigate(page, target);
    await page.evaluate(() => { probe.held = false; });
    await settled(page);
    const frames = await page.evaluate(() => probe.frames);
    assert.ok(frames.every(f => f.id !== "X-016" && f.label === f.id));
    if (target === "X-010") {
      assert.ok(frames.every(f => !f.swapping && !f.outgoing));
      assert.ok(frames[0].yaw > held.yaw && frames[0].clarity > 0);
    } else {
      assert.ok(frames[0].age > held.age);
      assert.equal(frames.find(f => f.outgoing).copies[0].id, "X-010");
    }
    assertDetail(frames.at(-1), target);
  }
});

test("immediate and reduced motion inherit the deferred post during seal", async t => {
  const page = await detail(t);
  for (const id of ["X-016", "X-008"]) {
    const frame = await page.evaluate(async id => {
      scene.resume();
      const previous = scene.setMode("detail", false, scene.options.index.records.find(r => r.id === id));
      if (scene.swap.phase !== "seal") throw Error("expected deferred selection");
      if (id === "X-016") {
        if (!await scene.setMode("detail", true) || await previous) throw Error("cut failed");
      } else {
        scene.setReducedMotion(true);
        if (!await previous) throw Error("motion change cancelled selection");
      }
      scene.pause();
      return probe.read();
    }, id);
    assertDetail(frame, id);
  }
});

test("Home during seal cancels the deferred post and restores the preview", async t => {
  const page = await detail(t);
  await interruptSeal(page);
  await navigate(page, "/");
  await page.evaluate(() => { probe.held = false; });
  await page.waitForFunction(() => scene.mode === "archive" && !scene.resolveMode);
  assert.ok(await page.evaluate(() => !scene.swap && scene.returnY === null && !scene.outgoing.length &&
    Math.abs(scene.lift.value - .4) < .01));
});

test("rapid A → B → C returns both disks, and Home during extraction returns to preview", async t => {
  const page = await detail(t);
  await interrupt(page, "X-016", "X-016");
  await navigate(page, "X-008");
  await page.evaluate(() => { probe.held = false; });
  await settled(page);
  const frames = await page.evaluate(() => probe.frames);
  assert.equal(frames[0].id, "X-008");
  assert.deepEqual(frames[0].copies.map(o => o.id), ["X-010", "X-016"]);
  assert.ok(frames.every(f => f.detail > .5 && f.camera < 81));
  assertDetail(frames.at(-1), "X-008");

  const extracting = await interrupt(page, "X-016", "X-016");
  await navigate(page, "/");
  await page.evaluate(() => { probe.held = false; });
  await page.waitForFunction(() => {
    const f = probe.read();
    return f.mode === "archive" && !scene.paused && Math.abs(f.lift - .4) < .01 && f.detail < .01 && !f.outgoing;
  });
  const first = await page.evaluate(() => probe.frames[0]);
  assert.equal(first.id, extracting.id);
  assert.equal(first.swapping, false);
  assert.equal(first.overlay, 0);
  assert.ok(Math.abs(first.lift - extracting.lift) < 1);
});

test("visibility interruption resumes the swap and re-pauses after cleanup", async t => {
  const page = await detail(t);
  await interrupt(page, "X-016", "X-016");
  const hidden = await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    probe.held = false;
    return scene.paused;
  });
  assert.equal(hidden, true);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => probe.frames.length && scene.paused);
  assertDetail(await page.evaluate(() => probe.read()), "X-016");
});

test("ambient navigation interrupts a swap and hands both disks back to the rack", async t => {
  const page = await detail(t);
  await interrupt(page, "X-016", "X-016");
  await navigate(page, "/about/");
  await page.evaluate(() => { probe.held = false; });
  await settled(page);
  const assertAmbient = frame => {
    assert.equal(frame.swapping, false);
    assert.equal(frame.overlay, 0);
    assert.equal(frame.mode, "ambient");
    assert.equal(frame.visible, false);
    assert.equal(frame.outgoing, 0);
    assert.ok(frame.lift < .001 && frame.detail < .001 && frame.distance < .01);
  };
  assertAmbient(await page.evaluate(() => probe.read()));
  await page.evaluate(() => { probe.frames = []; });
  await navigate(page, "/tags/");
  await settled(page);
  const replay = await page.evaluate(() => [...probe.frames, probe.read()]);
  for (const frame of replay) assertAmbient(frame);
});

test("aborting a pending Home open through same-document history leaves the array interactive", async t => {
  const page = await open(t);
  await page.goto(fixture.server.origin + "/");
  await waitLive(page);
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.fetch = (url, init) => {
      if (!init?.headers?.["X-Rhine-Navigation"]) return fetch(url, init);
      window.pendingOpen = init.signal;
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    };
  });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.pendingOpen);
  assert.equal(await page.evaluate(() => scene.mode), "archive");
  // A same-document pop cancels the pending fetch without sending rl:navigate.
  await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate", { state: history.state })));
  assert.ok(await page.evaluate(() => window.pendingOpen.aborted));
  await page.keyboard.press("ArrowDown");
  await page.locator('.rl-file-ticks [data-rl-row="1"][aria-pressed="true"]').waitFor();
  assert.equal(await page.evaluate(() => scene.mode), "archive");
});

test("navigation during the last warm-up fence changes the first revealed frame", async t => {
  const page = await open(t);
  await page.addInitScript(() => {
    Object.defineProperty(window, "scene", { configurable: true, set(controller) {
      Object.defineProperty(window, "scene", { value: controller });
      const drain = controller.drainGPU;
      controller.drainGPU = async function () {
        await drain.call(this);
        if (this.calibrating && this.lift.value > 4)
          await new Promise(resolve => { window.releaseWarm = resolve; });
      };
    } });
  });
  await page.goto(fixture.server.origin + "/");
  await page.waitForFunction(() => window.releaseWarm);
  await navigate(page, "/about/");
  assert.equal(await page.locator("html.rl-live").count(), 0);
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.documentElement.classList.contains("rl-live")) return;
      window.firstLive = { mode: scene.mode, visible: scene.model.visible, lift: scene.lift.value, detail: scene.detail };
      observer.disconnect();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    window.releaseWarm();
  });
  await waitLive(page);
  await settled(page);
  const frame = await page.evaluate(() => window.firstLive);
  assert.equal(frame.mode, "ambient");
  assert.equal(frame.visible, false);
  assert.ok(frame.lift < .001 && frame.detail < .001);
});

test("a paused retry cannot settle a newer route and an immediate cut clears a live swap", async t => {
  const page = await detail(t);
  const retry = await page.evaluate(() => {
    const poll = scene.gpu.poll;
    scene.gpu.poll = () => false;
    scene.setTheme(scene.options.dark);
    const queued = !!scene.pendingDrawTimer;
    scene.resume();
    probe.record = id => scene.options.index.records.find(record => record.id === id);
    probe.previous = scene.setMode("detail", false, probe.record("X-016"));
    scene.gpu.poll = poll;
    probe.stop = frame => frame.lift < 3.5;
    return { queued, cancelled: !scene.pendingDrawTimer };
  });
  assert.deepEqual(retry, { queued: true, cancelled: true });
  await page.waitForFunction(() => probe.held);
  const result = await page.evaluate(async () => {
    const swapping = probe.read();
    probe.held = false;
    probe.stop = null;
    const settled = await scene.setMode("detail", true, probe.record("X-008"));
    scene.pause();
    return { swapping, settled, previous: await probe.previous, frame: probe.read() };
  });
  assert.equal(result.swapping.id, "X-016");
  assert.equal(result.swapping.copies[0].id, "X-010");
  assert.equal(result.previous, false);
  assert.equal(result.settled, true);
  assertDetail(result.frame, "X-008");
});

async function watchTheme(page) {
  await page.evaluate(() => {
    const { drawFrame, update } = scene;
    const pose = () => JSON.stringify([
      scene.clock, scene.camera.matrixWorld.elements, scene.camera.projectionMatrix.elements,
      scene.rail.value, scene.columnCamera.value, scene.model.matrixWorld.elements, scrollY,
    ]);
    window.wave = {
      draws: 0, pausedFrames: 0, moved: false,
      complete: () => scene.drawnCells.length > 0 &&
        scene.themeAttribute.array.subarray(0, scene.drawnCells.length).every(v => v === scene.theme.target),
    };
    scene.drawFrame = function (...args) {
      wave.draws++;
      return drawFrame.apply(this, args);
    };
    scene.update = function (...args) {
      const before = this.paused && pose();
      // Accelerate active route springs so pause lands inside the real 1180 ms wave.
      if (!this.paused && this.resolveMode) this.last = args[0] - .8;
      update.apply(this, args);
      if (this.paused) {
        wave.pausedFrames++;
        wave.moved ||= pose() !== before;
      }
    };
  });
}

async function expectQuietEndpoint(page) {
  await page.waitForFunction(() => scene.paused && !scene.theme.isActive(performance.now() / 1000) &&
    wave.complete() && !scene.pendingDrawTimer && !scene.raf, null, { timeout: 10000 });
  const draws = await page.evaluate(() => wave.draws);
  await page.evaluate(async () => {
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
  });
  assert.equal(await page.evaluate(() => wave.draws), draws);
}

test("Home hands a running theme wave to each paused route and takes it back on resume", async t => {
  const page = await open(t);
  await page.goto(fixture.server.origin + "/");
  await waitLive(page);
  await watchTheme(page);
  for (const route of ["/tags/", "/archives/", "/about/", "X-010"]) {
    await page.evaluate(() => {
      wave.pausedFrames = 0;
      scene.setTheme(!scene.options.dark);
    });
    await navigate(page, route);
    await settled(page);
    await expectQuietEndpoint(page);
    assert.equal(await page.evaluate(() => wave.moved), false, route);
    assert.ok(await page.evaluate(() => wave.pausedFrames > 1), route);
    // Post extraction can outlast the wave. Exercise a fresh wave on settled detail too.
    if (route === "X-010") {
      await page.evaluate(() => scene.setTheme(!scene.options.dark));
      await expectQuietEndpoint(page);
      assert.equal(await page.evaluate(() => wave.moved), false);
    }
    await page.evaluate(() => scene.setTheme(!scene.options.dark));
    await navigate(page, "/");
    await page.waitForFunction(() => !scene.paused && scene.mode === "archive" && wave.complete());
  }
});

test("hidden and reduced-motion changes settle paused cards even through a blocked GPU", async t => {
  const page = await open(t);
  await page.goto(fixture.server.origin + "/");
  await waitLive(page);
  await navigate(page, "/tags/");
  await settled(page);
  await watchTheme(page);
  await page.evaluate(() => scene.setTheme(!scene.options.dark));
  await page.waitForFunction(() => wave.pausedFrames >= 3);
  const hidden = await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    return [scene.paused, scene.raf, scene.pendingDrawTimer, scene.theme.isActive(performance.now() / 1000)];
  });
  assert.deepEqual(hidden, [true, 0, 0, false]);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expectQuietEndpoint(page);
  await page.evaluate(() => {
    wave.pausedFrames = 0;
    scene.setTheme(!scene.options.dark);
  });
  await page.waitForFunction(() => wave.pausedFrames >= 3);
  const blocked = await page.evaluate(() => {
    const poll = scene.gpu.poll;
    scene.gpu.poll = () => false;
    scene.setReducedMotion(true);
    scene.gpu.poll = poll;
    return [scene.theme.isActive(performance.now() / 1000), !!scene.pendingDrawTimer];
  });
  assert.deepEqual(blocked, [false, true]);
  await expectQuietEndpoint(page);
});

test("cold post poster fades over a paused scene and restores immediately", async t => {
  const page = await open(t);
  await page.addInitScript(() => {
    window.reveal = new Promise(resolve => {
      document.addEventListener("transitionrun", async event => {
        if (event.target.id !== "rl-poster" || event.propertyName !== "opacity") return;
        const poster = event.target;
        const opacity = () => Number(getComputedStyle(poster).opacity);
        const clock = scene.clock;
        let intermediate = false, paused = true;
        do {
          paused &&= scene.paused && !scene.raf && scene.clock === clock;
          intermediate ||= opacity() > 0 && opacity() < 1;
          await new Promise(requestAnimationFrame);
        } while (opacity() > 0);
        resolve({ intermediate, paused, opacity: opacity() });
      });
    });
  });
  await page.goto(fixture.server.origin + urls["X-010"]);
  await waitLive(page);
  const result = await page.waitForFunction(() => window.reveal, null, { timeout: 5000 });
  assert.deepEqual(await result.jsonValue(), { intermediate: true, paused: true, opacity: 0 });
  assert.equal(await page.locator("#rl-poster").evaluate(poster => {
    document.documentElement.classList.remove("rl-live");
    return getComputedStyle(poster).opacity;
  }), "1");
});

test("reduced motion reveals the cold post immediately", async t => {
  const page = await open(t, true);
  await page.goto(fixture.server.origin + urls["X-010"]);
  await waitLive(page);
  assert.deepEqual(await page.locator("#rl-poster").evaluate(poster => {
    const style = getComputedStyle(poster);
    return [style.opacity, style.transitionDuration, poster.getAnimations().length];
  }), ["0", "0s", 0]);
});

test("cold tags defer WebGL, direct posts settle and pause unless liveBackground=all", async t => {
  const page = await open(t);
  await page.goto(fixture.server.origin + "/tags/");
  await page.waitForFunction(() => !!window.Rhine);
  assert.equal(await page.evaluate(() => !!window.scene), false);
  await page.goto(fixture.server.origin + urls["X-010"]);
  await waitLive(page);
  await page.waitForFunction(() => scene.mode === "detail" && scene.paused && !scene.raf);
  assert.equal(await page.evaluate(() => scene.options.index.records[scene.selectedSlot].id), "X-010");
  await page.route(fixture.server.origin + urls["X-010"], async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(<script[^>]*id="rl-config"[^>]*>)([\s\S]*?)(<\/script>)/,
      (_, start, json, end) => start + JSON.stringify({ ...JSON.parse(json), liveBackground: "all" }) + end);
    await route.fulfill({ response, body });
  });
  await page.goto(fixture.server.origin + urls["X-010"]);
  await waitLive(page);
  await watchTheme(page);
  await page.evaluate(() => scene.setTheme(!scene.options.dark));
  await page.waitForFunction(() => wave.complete() && !scene.theme.isActive(performance.now() / 1000));
  assert.equal(await page.evaluate(() => !scene.paused && !!scene.raf && !wave.pausedFrames), true);
  await page.evaluate(() => {
    scene.pause();
    scene.setTheme(!scene.options.dark);
  });
  await expectQuietEndpoint(page);
  assert.equal(await page.evaluate(() => wave.moved), false);
});
