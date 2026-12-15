import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture } from "./harness.mjs";

let fixture, browser, server;
before(async () => {
  fixture = await startFixture();
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

const devices = [
  { name: "desktop", viewport: { width: 1366, height: 768 } },
  { name: "phone", viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];

async function open(device, { settings = {}, reducedMotion = "no-preference", config = {} } = {}) {
  const { name: _name, ...options } = device;
  const context = await browser.newContext({ ...options, reducedMotion });
  await context.addInitScript(settings => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({
      quality: "low", fullEffects: "off", motion: "full", listView: false, ...settings,
    }));
    window.viewChanges = [];
    new MutationObserver(records => {
      for (const record of records) {
        if (record.target !== document.documentElement) continue;
        const value = record.target.getAttribute("data-rl-view-change");
        if (record.oldValue !== null || value !== null) window.viewChanges.push({ before: record.oldValue, after: value });
      }
    }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["data-rl-view-change"] });
  }, settings);
  if (Object.keys(config).length) await context.route("**/*", async route => {
    if (!route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch();
    const original = await response.text();
    const body = original.replace(/(<script\b[^>]*\bid="rl-config"[^>]*>)([\s\S]*?)(<\/script>)/,
      (_match, start, json, end) => start + JSON.stringify({ ...JSON.parse(json), ...config }) + end);
    assert.notEqual(body, original, "fixture changes the real page configuration");
    await route.fulfill({ response, body });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { context, page, errors };
}

async function settled(page, kind = "home") {
  await page.locator(`html.js[data-rl-kind="${kind}"]:not(.rl-swapping):not(.rl-booting)`).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function home(page, fallback = false) {
  await page.goto(server.origin);
  await settled(page);
  if (!fallback) {
    await page.locator("html.rl-lite").waitFor();
    await page.locator(".rl-file-ticks button.selected").waitFor({ state: "attached" });
  }
}

async function finished(page, listView) {
  await page.waitForFunction(listView => {
    const html = document.documentElement;
    return !html.hasAttribute("data-rl-view-change") && html.classList.contains("rl-listview") === listView;
  }, listView, { timeout: 2000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

// Read state in the click's own task, before any animation frame or polling can hide a late update.
async function clickState(page) {
  return page.evaluate(() => {
    const toggle = document.querySelector(".rl-list-toggle");
    toggle.click();
    const listView = document.documentElement.classList.contains("rl-listview");
    const incoming = document.querySelector(listView ? ".rl-fallback" : ".rl-archive-hud");
    const outgoing = document.querySelector(listView ? ".rl-archive-hud" : ".rl-fallback");
    const controls = [...outgoing.querySelectorAll("a,button")];
    const blocked = controls.every(control => getComputedStyle(control).pointerEvents === "none");
    const target = incoming.querySelector("a,button");
    target.focus({ preventScroll: true });
    const targetFocused = document.activeElement === target;
    for (const control of controls) control.focus({ preventScroll: true });
    return {
      listView, changing: document.documentElement.getAttribute("data-rl-view-change"),
      label: toggle.querySelector(".rl-view-label").textContent,
      pressed: toggle.getAttribute("aria-pressed"), ariaLabel: toggle.getAttribute("aria-label"),
      blocked, targetFocused, outgoingFocused: outgoing.contains(document.activeElement),
      targetPointer: getComputedStyle(target).pointerEvents,
      incomingRendered: getComputedStyle(incoming).display !== "none",
      outgoingRendered: getComputedStyle(outgoing).display !== "none",
    };
  });
}

async function exposedViews(page, listView) {
  const session = await page.context().newCDPSession(page);
  try {
    const { root } = await session.send("DOM.getDocument");
    for (const [selector, exposed] of [[".rl-read-file", !listView], [".rl-fallback a.rl-record", listView]]) {
      const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      assert.ok(nodeId, `${selector}: real view control exists`);
      const { nodes } = await session.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
      assert.equal(nodes[0].ignored, !exposed, `${selector}: only the target view is exposed to assistive technology`);
    }
  } finally { await session.detach(); }
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const selectors = [".rl-home", ".rl-archive-hud", ".rl-file-title", ".rl-read-file", ".rl-list-toggle",
      ".rl-fallback", ".rl-record-groups", ".rl-group-head", ".rl-fallback a.rl-record", "#rl-hud-top", "#rl-hud-bottom"];
    return Object.fromEntries(selectors.map(selector => {
      const element = document.querySelector(selector);
      const style = getComputedStyle(element);
      return [selector, { ...box(element), display: style.display, opacity: style.opacity, transform: style.transform }];
    }));
  });
}

function sameGeometry(actual, expected, label) {
  for (const selector of Object.keys(expected)) {
    for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(actual[selector][key] - expected[selector][key]) <= .5,
      `${label} ${selector}.${key}: animated ${actual[selector][key]}, reduced ${expected[selector][key]}`);
    for (const key of ["display", "opacity", "transform"]) assert.equal(actual[selector][key], expected[selector][key], `${label} ${selector}.${key}`);
  }
}

for (const device of devices) {
  test(`${device.name}: click immediately changes button, interaction, focus and accessibility to only the target view`, async () => {
    const { context, page, errors } = await open(device);
    try {
      await home(page);
      for (const listView of [true, false]) {
        const state = await clickState(page);
        assert.equal(state.listView, listView);
        assert.equal(state.changing, listView ? "list" : "card");
        assert.equal(state.pressed, String(listView));
        assert.equal(state.label, listView ? "CARD VIEW" : "LIST VIEW");
        assert.ok(state.ariaLabel, "toggle keeps an accessible name");
        assert.ok(state.blocked, "every outgoing control rejects pointer input immediately");
        assert.ok(state.targetFocused, "target controls accept focus immediately");
        assert.equal(state.outgoingFocused, false, "outgoing controls cannot steal focus");
        assert.notEqual(state.targetPointer, "none", "target controls accept pointer input immediately");
        assert.ok(state.incomingRendered && state.outgoingRendered, "both views render only for the visual handoff");
        await exposedViews(page, listView);
        await finished(page, listView);
        assert.equal(await page.locator(listView ? ".rl-archive-hud" : ".rl-fallback").isVisible(), false,
          "outgoing view stops rendering after the transition");
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`${device.name}: animation cleanup produces the same static geometry as reduced-motion switching`, async () => {
    const animated = await open(device);
    const reduced = await open(device, { settings: { motion: "reduced" } });
    try {
      await home(animated.page);
      await home(reduced.page);
      for (const listView of [true, false]) {
        await clickState(animated.page);
        const instant = await clickState(reduced.page);
        assert.equal(instant.changing, null, "reduced-motion switch never starts a transition");
        await finished(animated.page, listView);
        await finished(reduced.page, listView);
        sameGeometry(await geometry(animated.page), await geometry(reduced.page), listView ? "list" : "card");
      }
      assert.deepEqual(animated.errors, []);
      assert.deepEqual(reduced.errors, []);
    } finally { await animated.context.close(); await reduced.context.close(); }
  });

  for (const initialList of [false, true]) test(`${device.name}: ${initialList ? "card-to-list" : "list-to-card"} interruption reverses the current curtain without endpoint resets`, async () => {
    const { context, page, errors } = await open(device, { settings: { listView: initialList } });
    try {
      await home(page);
      const samples = await page.evaluate(async initialList => {
        const home = document.querySelector(".rl-home");
        const toggle = document.querySelector(".rl-list-toggle");
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const read = () => ({ reveal: Number.parseFloat(getComputedStyle(home).getPropertyValue("--rl-view-reveal")),
          clip: getComputedStyle(home, "::before").clipPath });
        toggle.click();
        const deadline = performance.now() + 1200;
        let before;
        do {
          await frame();
          before = read();
        } while (!(before.reveal > .25 && before.reveal < .75) && performance.now() < deadline);
        // Exercise both interruption inputs: pointer first, then the L shortcut on return.
        if (initialList) toggle.click();
        else {
          document.activeElement?.blur();
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true, cancelable: true }));
        }
        const immediate = read();
        const direction = document.documentElement.getAttribute("data-rl-view-change");
        await frame();
        const first = read();
        await frame();
        const second = read();
        return { before, immediate, first, second, direction };
      }, initialList);
      assert.ok(samples.before.reveal > .25 && samples.before.reveal < .75, `interrupt a genuinely partial curtain: ${JSON.stringify(samples)}`);
      assert.equal(samples.direction, initialList ? "list" : "card", "direction changes in the interruption task");
      assert.ok(Math.abs(samples.immediate.reveal - samples.before.reveal) < .02, "reversal starts at the current reveal");
      for (const frame of [samples.first, samples.second]) {
        assert.ok(frame.reveal > 0 && frame.reveal < 1, `intermediate frame does not reset to either endpoint: ${JSON.stringify(samples)}`);
        assert.notEqual(frame.clip, "none", "the visible curtain remains clipped during reversal");
      }
      const bottom = sample => Number.parseFloat(sample.clip.match(/^inset\(\S+\s+\S+\s+([\d.]+)/)?.[1]);
      for (const sample of [samples.before, samples.immediate, samples.first, samples.second]) {
        assert.ok(Number.isFinite(bottom(sample)), `computed clip exposes its partial curtain edge: ${sample.clip}`);
        assert.ok(Math.abs(bottom(sample) - 100 * (1 - sample.reveal)) < .2,
          `clip follows the same reveal without an independent restart: ${JSON.stringify(sample)}`);
      }
      const sign = initialList ? 1 : -1;
      assert.ok((samples.second.reveal - samples.first.reveal) * sign >= -.01, "the next two frames move in the reversed direction");
      await finished(page, initialList);
      assert.equal(await page.locator(".rl-list-toggle").getAttribute("aria-pressed"), String(initialList));
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`${device.name}: every transition frame keeps the viewport width and list scroll-region bounds stable`, async () => {
    const { context, page, errors } = await open(device);
    try {
      await home(page);
      for (const listView of [true, false]) {
        const frames = await page.evaluate(async () => {
          document.querySelector(".rl-list-toggle").click();
          const frames = [];
          const start = performance.now();
          do {
            const rect = document.querySelector(".rl-fallback").getBoundingClientRect();
            frames.push({ width: innerWidth, client: document.documentElement.clientWidth,
              left: rect.left, top: rect.top + scrollY, widthList: rect.width, height: rect.height,
              changing: document.documentElement.getAttribute("data-rl-view-change") });
            await new Promise(resolve => requestAnimationFrame(resolve));
          } while (document.documentElement.hasAttribute("data-rl-view-change") && performance.now() - start < 1500);
          return frames;
        });
        assert.ok(frames.length >= 3, "observe multiple real transition frames");
        for (const frame of frames) {
          assert.equal(frame.width, frame.client, `no native scrollbar steals width: ${JSON.stringify(frame)}`);
          for (const key of ["left", "top", "widthList", "height"]) assert.ok(Math.abs(frame[key] - frames[0][key]) <= .75,
            `list scroll region ${key} stays stable during ${listView ? "list" : "card"} handoff: ${JSON.stringify(frame)}`);
        }
        await finished(page, listView);
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  for (const [name, settings, reducedMotion] of [
    ["saved reduced preference", { motion: "reduced" }, "no-preference"],
    ["system reduced motion", { motion: "auto" }, "reduce"],
  ]) test(`${device.name}: ${name} bypasses all view-change attributes`, async () => {
    const { context, page, errors } = await open(device, { settings, reducedMotion });
    try {
      await home(page);
      assert.equal(await page.locator("html").getAttribute("data-rl-motion"), "reduced");
      for (const listView of [true, false]) {
        const state = await clickState(page);
        assert.equal(state.listView, listView);
        assert.equal(state.changing, null);
        assert.equal(state.pressed, String(listView));
        await finished(page, listView);
      }
      assert.deepEqual(await page.evaluate(() => window.viewChanges), [], "even a transient animation attribute is forbidden");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  for (const listView of [false, true]) test(`${device.name}: first load and PJAX back restore ${listView ? "list" : "card"} without a view transition`, async () => {
    const { context, page, errors } = await open(device, { settings: { listView } });
    try {
      await home(page);
      assert.deepEqual(await page.evaluate(() => window.viewChanges), [], "initial rendering never animates the view");
      const marker = await page.evaluate(() => window.viewSwitchDocument = Math.random());
      const link = page.locator(listView ? ".rl-fallback a.rl-record" : ".rl-read-file").first();
      await link.click();
      await settled(page, "post");
      await page.goBack();
      await settled(page);
      assert.equal(await page.evaluate(() => window.viewSwitchDocument), marker, "back navigation keeps the PJAX document");
      assert.equal(await page.locator(".rl-list-toggle").getAttribute("aria-pressed"), String(listView));
      assert.equal(await page.locator("html").getAttribute("data-rl-view-change"), null);
      assert.deepEqual(await page.evaluate(() => window.viewChanges), [], "PJAX departure and return never add a transition attribute");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`${device.name}: boot blocks click and L without starting a view handoff`, async () => {
    const { context, page, errors } = await open(device);
    try {
      await home(page);
      await page.locator('[data-rl-action="settings"]').click();
      await page.locator('[data-rl-action="replay"]').click();
      await page.locator('html.rl-booting #rl-boot[data-running="true"]').waitFor();
      const before = await page.locator(".rl-list-toggle").getAttribute("aria-pressed");
      await page.locator(".rl-list-toggle").evaluate(button => button.click());
      await page.keyboard.press("l");
      assert.equal(await page.locator(".rl-list-toggle").getAttribute("aria-pressed"), before);
      assert.equal(await page.locator("html").getAttribute("data-rl-view-change"), null);
      assert.deepEqual(await page.evaluate(() => window.viewChanges), []);
      await page.keyboard.press("Escape");
      await settled(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`${device.name}: background-off fallback never animates a nonexistent card view`, async () => {
    const { context, page, errors } = await open(device, { settings: { fullEffects: "on" }, config: { liveBackground: "off" } });
    try {
      await home(page, true);
      assert.equal(await page.locator("html.rl-live,html.rl-lite").count(), 0);
      assert.ok(await page.locator(".rl-fallback").isVisible());
      assert.equal(await page.locator(".rl-archive-hud").isVisible(), false);
      const readingPosition = await page.evaluate(() => {
        const list = document.querySelector(".rl-fallback");
        if (getComputedStyle(list).position === "fixed") list.scrollTop = 400;
        else scrollTo({ top: 400, behavior: "instant" });
        return { page: scrollY, list: list.scrollTop };
      });
      for (let i = 0; i < 2; i++) {
        if (await page.locator(".rl-list-toggle").isVisible()) await page.locator(".rl-list-toggle").click();
        else await page.keyboard.press("l");
        assert.equal(await page.locator("html").getAttribute("data-rl-view-change"), null);
        assert.ok(await page.locator(".rl-fallback").isVisible(), "the real fallback list stays available");
        assert.equal(await page.locator(".rl-archive-hud").isVisible(), false);
        assert.deepEqual(await page.evaluate(() => ({ page: scrollY, list: document.querySelector(".rl-fallback").scrollTop })),
          readingPosition, "a preference change without actual cards preserves the fallback reading position");
      }
      assert.deepEqual(await page.evaluate(() => window.viewChanges), [], "no transient handoff exists without actual cards");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("desktop: reading keys route to the target immediately and animated switches preserve list reading position", async () => {
  const { context, page, errors } = await open(devices[0]);
  try {
    await home(page);
    const immediate = await page.evaluate(() => {
      document.querySelector(".rl-list-toggle").click();
      document.activeElement?.blur();
      const selected = document.querySelector(".rl-file-ticks .selected").dataset.rlRow;
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      return { selected, after: document.querySelector(".rl-file-ticks .selected").dataset.rlRow,
        top: document.querySelector(".rl-fallback").scrollTop, documentTop: scrollY };
    });
    assert.equal(immediate.selected, immediate.after, "list reading keys do not change the archive even in the click frame");
    assert.ok(immediate.top > 0, "the target list receives reading input before animation completion");
    assert.equal(immediate.documentTop, 0);
    await finished(page, true);
    const before = await page.locator(".rl-fallback").evaluate(list => {
      list.scrollTop = (list.scrollHeight - list.clientHeight) * .5;
      return list.scrollTop;
    });
    assert.ok(before > 100, "fixture exercises a remembered middle-of-list position");
    const card = await page.evaluate(() => {
      document.querySelector(".rl-list-toggle").click();
      document.activeElement?.blur();
      const selected = document.querySelector(".rl-file-ticks .selected").dataset.rlRow;
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      return { selected, after: document.querySelector(".rl-file-ticks .selected").dataset.rlRow };
    });
    assert.notEqual(card.selected, card.after, "card keys select archives immediately while the old list is still rendered");
    await finished(page, false);
    await page.locator(".rl-list-toggle").click();
    assert.ok(Math.abs(await page.locator(".rl-fallback").evaluate(list => list.scrollTop) - before) <= 2,
      "list reading position is restored in the click frame");
    await finished(page, true);
    assert.ok(Math.abs(await page.locator(".rl-fallback").evaluate(list => list.scrollTop) - before) <= 2,
      "completed animation preserves the same list reading position");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
