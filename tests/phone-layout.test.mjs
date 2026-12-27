import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture } from "./harness.mjs";

let fixture, browser, server;
before(async () => {
  fixture = await startFixture();
  ({ browser, server } = fixture);
});
after(() => fixture?.close());

async function open(width, height, theme = "dark", js = true) {
  const context = await browser.newContext({ viewport: { width, height }, screen: { width, height },
    hasTouch: true, isMobile: true, javaScriptEnabled: js });
  await context.addInitScript(theme => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ theme, listView: false, fullEffects: "off", motion: "reduced" }));
  }, theme);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.origin);
  if (js) await page.locator("html.js.rl-lite").waitFor();
  return { context, page, errors };
}

async function cardGeometry(page) {
  return page.evaluate(() => {
    const rectangle = element => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!box.width || !box.height || style.display === "none" || style.visibility === "hidden") return null;
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
    };
    const describe = element => element.getAttribute("data-rl-action") || element.getAttribute("aria-label") || element.className;
    const controls = [...document.querySelectorAll(".rl-archive-controls > button,.rl-file-ticks button,.rl-list-toggle,.rl-read-file,.rl-file-title")]
      .flatMap(element => {
        const box = rectangle(element);
        if (!box) return [];
        const clip = element.closest(".rl-file-ticks");
        if (clip) {
          const bounds = clip.getBoundingClientRect();
          box.left = Math.max(box.left, bounds.left);
          box.right = Math.min(box.right, bounds.right);
          if (box.left >= box.right) return [];
        }
        return [{ name: describe(element), ...box }];
      });
    const text = [...document.querySelectorAll(".rl-callout-body .rl-eyebrow,.rl-file-summary h1,.rl-file-subtitle,.rl-file-abstract,.rl-clearance,.rl-file-meta time,.rl-file-meta > span")]
      .flatMap(element => { const box = rectangle(element); return box ? [{ name: element.className || element.tagName, ...box }] : []; });
    const footer = [...document.querySelectorAll("#rl-hud-bottom > * > *")]
      .flatMap(element => { const box = rectangle(element); return box ? [{ name: describe(element), ...box }] : []; });
    return { controls, text, footer, header: rectangle(document.querySelector("#rl-hud-top")),
      viewport: { width: innerWidth, height: innerHeight }, scrollbar: getComputedStyle(document.querySelector(".rl-file-ticks")).scrollbarWidth };
  });
}

function assertCardGeometry(geometry) {
  const intersects = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5;
  assert.ok(geometry.controls.length > 6, "archive controls are present");
  for (const control of geometry.controls) {
    assert.ok(control.height >= 44, `${control.name}: touch height ${control.height}`);
    assert.ok(control.left >= -.5 && control.right <= geometry.viewport.width + .5 && control.top >= geometry.header.bottom - .5 && control.bottom <= geometry.viewport.height + .5,
      `${control.name}: control stays in the usable viewport: ${JSON.stringify(control)}`);
    for (const other of [...geometry.text, ...geometry.footer]) assert.equal(intersects(control, other), false,
      `${control.name} overlaps ${other.name}: ${JSON.stringify({ control, other })}`);
  }
  for (let i = 0; i < geometry.controls.length; i++) for (let j = i + 1; j < geometry.controls.length; j++) {
    assert.equal(intersects(geometry.controls[i], geometry.controls[j]), false,
      `${geometry.controls[i].name} overlaps ${geometry.controls[j].name}`);
  }
  assert.equal(geometry.scrollbar, "none", "tick rail does not show a scrollbar");
}

async function assertListEnd(page, js = true) {
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  // A multi-row footer can fill the remaining viewport after the last record.
  await page.evaluate(() => {
    const record = [...document.querySelectorAll(".rl-fallback a.rl-record")].at(-1);
    const hud = document.querySelector("#rl-hud-bottom").getBoundingClientRect();
    scrollBy({ top: record.getBoundingClientRect().bottom - hud.top + 4, behavior: "instant" });
  });
  const bounds = await page.evaluate(() => {
    const box = element => {
      const rectangle = element.getBoundingClientRect();
      return { top: rectangle.top, bottom: rectangle.bottom, left: rectangle.left, right: rectangle.right };
    };
    const toggle = document.querySelector(".rl-list-toggle");
    return { record: box([...document.querySelectorAll(".rl-fallback a.rl-record")].at(-1)),
      footer: box(document.querySelector("#rl-hud-bottom")), header: box(document.querySelector("#rl-hud-top")),
      toggle: getComputedStyle(toggle).display === "none" ? null : box(toggle) };
  });
  const top = js ? Math.max(bounds.header.bottom, bounds.toggle.bottom) : bounds.header.bottom;
  assert.ok(bounds.record.top >= top - .5, `last record starts below the header/toolbar: ${JSON.stringify(bounds)}`);
  assert.ok(bounds.record.bottom <= bounds.footer.top + .5, `last record ends above the footer: ${JSON.stringify(bounds)}`);
}

const phoneSizes = [[390, 844], [375, 667], [393, 852], [360, 780], [430, 932], [844, 390]];
for (const theme of ["dark", "light"]) {
  test(`${theme}: phone card controls are separate touch targets and list end stays unobscured`, async () => {
    const { context, page, errors } = await open(phoneSizes[0][0], phoneSizes[0][1], theme);
    try {
      for (const [width, height] of phoneSizes) {
        await page.setViewportSize({ width, height });
        assertCardGeometry(await cardGeometry(page));
        await page.locator(".rl-list-toggle").click();
        assert.ok(await page.locator(".rl-fallback").isVisible(), `${width}×${height}`);
        await assertListEnd(page);
        await page.locator(".rl-list-toggle").click();
        await page.locator("html:not(.rl-listview)").waitFor();
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("overflowing tick rail reveals the selected archive without scrolling the page", async () => {
  const { context, page, errors } = await open(360, 780);
  try {
    await page.locator('.rl-file-ticks button[aria-label="Select archive 9"]').waitFor();
    const scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
    for (let i = 0; i < 8; i++) await page.locator('[data-rl-action="next"]').click();
    const rail = await page.locator(".rl-file-ticks").evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const selected = element.querySelector(".selected").getBoundingClientRect();
      return { overflow: element.scrollWidth > element.clientWidth, scrolled: element.scrollLeft > 0,
        visible: selected.left >= bounds.left - .5 && selected.right <= bounds.right + .5 };
    });
    assert.ok(rail.overflow && rail.scrolled && rail.visible, JSON.stringify(rail));
    assert.deepEqual(await page.evaluate(() => ({ x: scrollX, y: scrollY })), scroll);
    assertCardGeometry(await cardGeometry(page));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("phone fallback remains scrollable and its last record clears the footer without JavaScript", async () => {
  const { context, page } = await open(390, 844, "dark", false);
  try {
    assert.ok(await page.locator(".rl-fallback").isVisible());
    assert.equal(await page.locator(".rl-list-toggle").isVisible(), false);
    await assertListEnd(page, false);
  } finally { await context.close(); }
});

async function tapAndCheckRelease(control) {
  const colors = () => control.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.color, style.borderColor, style.backgroundColor];
  });
  const resting = await colors();
  await control.tap();
  // Chromium can retain the touch :active state for a few frames after tap().
  // Check for a sticky hover accent only after the native press has ended.
  await control.page().waitForFunction(node => !node.matches(":active"), await control.elementHandle(), { timeout: 500 });
  assert.deepEqual(await colors(), resting, "touch release clears the pressed accent");
}

for (const [width, height] of [[390, 844], [320, 568]]) {
  test(`${width}×${height}: full-width SAVE above TOP and SHARE, with room for manual copy`, async () => {
    const { context, page, errors } = await open(width, height);
    try {
      await page.goto(await page.locator(".rl-fallback a.rl-record").first().evaluate(link => link.href));
      assert.equal(await page.locator(".rl-caption").isVisible(), false);
      const actions = page.locator(".rl-reader-actions");
      await actions.evaluate(bar => {
        bar.scrollIntoView({ block: "center", behavior: "instant" });
        Object.defineProperty(navigator, "clipboard", { value: undefined });
        document.execCommand = () => false;
      });
      const share = actions.locator('[data-rl-action="share"]');
      const back = actions.locator('[data-rl-action="top"]');
      assert.ok(await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches));
      const fits = () => actions.locator("[data-rl-action]").evaluateAll(nodes => nodes.map(node => {
        const command = node.querySelector(".rl-action-command");
        const subtitle = node.querySelector(".rl-action-sub");
        const left = command.getBoundingClientRect();
        const right = subtitle.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        return node.scrollWidth <= node.clientWidth && getComputedStyle(command).whiteSpace === "nowrap" &&
          getComputedStyle(subtitle).whiteSpace === "nowrap" && left.left >= box.left && left.right < right.left &&
          right.right <= box.right && Math.abs((left.top + left.bottom) - (right.top + right.bottom)) < 2;
      }));
      assert.deepEqual(await fits(), [true, true, true], "commands and subtitles fit on one line without overlap");
      const bar = await actions.boundingBox();
      const save = await actions.locator('[data-rl-action="save"]').boundingBox();
      const top = await back.boundingBox();
      const button = await share.boundingBox();
      assert.deepEqual([save.height, top.height, button.height], [46, 46, 46]);
      assert.equal(save.width, bar.width);
      assert.equal(top.y - save.y - save.height, 10);
      assert.equal(top.y, button.y);
      assert.equal(top.width, button.width);
      assert.equal(button.x - top.x - top.width, 10);
      assert.equal(top.x, bar.x);
      assert.equal(button.x + button.width, bar.x + bar.width);
      await tapAndCheckRelease(share);
      assert.deepEqual(await fits(), [true, true, true], "COPY ERROR and its subtitle also fit");
      const manual = await actions.locator(".rl-share-manual").boundingBox();
      assert.ok(manual.x >= 0 && manual.x + manual.width <= width && manual.y + manual.height <= save.y);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await tapAndCheckRelease(back);
      assert.equal(await page.evaluate(() => scrollY), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("clock pauses when hidden and refreshes immediately on resize and tab return", async () => {
  const { context, page } = await open(375, 667);
  try {
    const clock = page.locator(".rl-clock");
    await clock.evaluate(node => {
      window.clockWrites = 0;
      new MutationObserver(() => window.clockWrites++).observe(node, { attributes: true, childList: true, subtree: true });
    });
    await page.waitForTimeout(1150);
    assert.equal(await page.evaluate(() => window.clockWrites), 0);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => window.clockWrites > 0, null, { timeout: 800 });
    await clock.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      window.clockWrites = 0;
    });
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => window.clockWrites), 0);
    const before = await clock.textContent();
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.notEqual(await clock.textContent(), before);
    assert.equal(await clock.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    await page.waitForFunction(() => window.clockWrites >= 2, null, { timeout: 2000 });
  } finally { await context.close(); }
});
