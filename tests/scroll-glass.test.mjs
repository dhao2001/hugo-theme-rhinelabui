import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startFixture, waitLive } from "./harness.mjs";

let fixture, browser, server, archive, longest;
before(async () => {
  fixture = await startFixture();
  ({ browser, server } = fixture);
  archive = JSON.parse(await readFile(join(server.directory, "archive.json"), "utf8"));
  longest = archive.records.reduce((a, b) => b.readingTime > a.readingTime ? b : a);
});
after(() => fixture?.close());

async function open({ viewport = { width: 1366, height: 768 }, settings = {}, ...options } = {}) {
  const context = await browser.newContext({ viewport, ...options });
  await context.addInitScript(settings => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({
      quality: "low", fullEffects: "off", motion: "reduced", listView: false, ...settings,
    }));
  }, settings);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { context, page, errors };
}

async function settled(page, kind = "home") {
  await page.locator(`html.js[data-rl-kind="${kind}"]:not(.rl-swapping)`).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function tickGeometry(page) {
  return page.locator(".rl-file-ticks").evaluate(rail => {
    const bounds = rail.getBoundingClientRect();
    const selected = rail.querySelector(".selected").getBoundingClientRect();
    const centers = [...rail.children].map(button => {
      const rect = button.getBoundingClientRect();
      return (rect.left + rect.right) / 2;
    });
    return { offsetHeight: rail.offsetHeight, clientHeight: rail.clientHeight,
      clientWidth: rail.clientWidth, scrollWidth: rail.scrollWidth, scrollLeft: rail.scrollLeft,
      hidden: getComputedStyle(rail).scrollbarWidth === "none" ||
        getComputedStyle(rail, "::-webkit-scrollbar").display === "none",
      selected: rail.querySelector(".selected").dataset.rlRow,
      visible: selected.left >= bounds.left - .75 && selected.right <= bounds.right + .75,
      spacing: centers.slice(1).map((center, i) => center - centers[i]) };
  });
}

function assertTicks(geometry, label) {
  assert.equal(geometry.offsetHeight, geometry.clientHeight, `${label}: no visible horizontal scrollbar`);
  assert.ok(geometry.scrollWidth <= geometry.clientWidth || geometry.hidden,
    `${label}: overflowing rail hides its native scrollbar: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.spacing.every(gap => gap >= 6 - .1), `${label}: tick lines remain separate`);
  assert.ok(geometry.visible, `${label}: selected archive is fully visible: ${JSON.stringify(geometry)}`);
}

test("desktop ticks remain usable without a horizontal scrollbar at screenshot and narrow widths", async () => {
  const { context, page, errors } = await open();
  try {
    const archiveLoaded = page.waitForResponse("**/archive.json");
    await page.goto(server.origin);
    await (await archiveLoaded).finished();
    await settled(page);
    await page.locator(".rl-file-ticks button.selected").waitFor();
    for (const [width, height] of [[1920,1080],[1640,1254],[1440,900],[1366,768],[1280,900],[1100,900],[1000,836],[900,700]]) {
      await page.setViewportSize({ width, height });
      for (let column = 0; column < archive.columns.length; column++) {
        assertTicks(await tickGeometry(page), `${width}×${height}, column ${column}`);
        await page.locator('[data-rl-action="column-next"]').click();
      }
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("forced tick overflow reveals selections after file changes, remembered columns and resizing", async () => {
  const { context, page, errors } = await open({ viewport: { width: 1280, height: 900 } });
  try {
    const counts = [96, 112];
    const fixture = { ...archive,
      columns: counts.map((count, column) => ({ ...archive.columns[column], count })),
      records: counts.flatMap((count, column) => Array.from({ length: count }, (_, row) => ({
        ...archive.records.find(record => record.column === column), column, row, id: `OVERFLOW-${column}-${row}`,
      }))),
    };
    await page.route("**/archive.json", route => route.fulfill({ json: fixture }));
    await page.goto(server.origin);
    await settled(page);
    await page.waitForFunction(() => document.querySelectorAll(".rl-file-ticks button").length === 96);
    assert.ok((await tickGeometry(page)).scrollWidth > (await tickGeometry(page)).clientWidth,
      "fixture really overflows the rail");
    await page.locator('[data-rl-action="prev"]').click();
    let geometry = await tickGeometry(page);
    assert.equal(geometry.selected, "95");
    assertTicks(geometry, "last file");
    assert.ok(geometry.scrollLeft > 0, "last file scrolls the rail, not the page");
    await page.locator('[data-rl-action="column-next"]').click();
    await page.locator('[data-rl-action="prev"]').click();
    geometry = await tickGeometry(page);
    assert.equal(geometry.selected, "111");
    assertTicks(geometry, "last file of second column");
    await page.locator('[data-rl-action="column-prev"]').click();
    assert.equal((await tickGeometry(page)).selected, "95", "column selection is remembered");
    assertTicks(await tickGeometry(page), "remembered column");
    for (const [width, height] of [[1920,1080],[1000,836],[900,700],[1640,1254]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => {
        const rail = document.querySelector(".rl-file-ticks").getBoundingClientRect();
        const selected = document.querySelector(".rl-file-ticks .selected").getBoundingClientRect();
        return selected.left >= rail.left - .75 && selected.right <= rail.right + .75;
      });
      assertTicks(await tickGeometry(page), `overflow resize ${width}×${height}`);
    }
    const penultimate = page.locator('.rl-file-ticks button[data-rl-row="94"]');
    await penultimate.hover();
    await penultimate.click();
    assert.equal((await tickGeometry(page)).selected, "94", "narrow ticks remain clickable");
    await page.locator('[data-rl-action="next"]').click();
    await page.locator('[data-rl-action="next"]').click();
    geometry = await tickGeometry(page);
    assert.equal(geometry.selected, "0");
    assertTicks(geometry, "wrapped first file");
    assert.equal(await page.evaluate(() => scrollY), 0, "tick scrolling does not move the document");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

async function listGeometry(page) {
  return page.evaluate(() => {
    const box = element => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        width: rect.width, height: rect.height };
    };
    const list = document.querySelector(".rl-fallback");
    const clip = box(list);
    const obstacles = [...document.querySelectorAll(".rl-brand,.rl-nav,.rl-tools,.rl-list-toggle,#rl-hud-bottom > * > *")]
      .map(element => ({ name: element.className, ...box(element) })).filter(rect => rect.width && rect.height);
    const visibleText = [...list.querySelectorAll(".rl-record-body,.rl-record-number,.rl-record-meta,.rl-group-head")]
      .map(element => box(element)).map(rect => ({
        left: Math.max(rect.left, clip.left), right: Math.min(rect.right, clip.right),
        top: Math.max(rect.top, clip.top), bottom: Math.min(rect.bottom, clip.bottom),
      })).filter(rect => rect.left < rect.right && rect.top < rect.bottom);
    const records = [...list.querySelectorAll("a.rl-record")];
    const column = box(list.querySelector(".rl-record-groups"));
    return { clip, column, obstacles, visibleText, last: box(records.at(-1)),
      top: list.scrollTop, max: list.scrollHeight - list.clientHeight,
      documentTop: scrollY, documentMax: document.scrollingElement.scrollHeight - innerHeight,
      header: box(document.querySelector("#rl-hud-top")),
      scrollbar: box(document.querySelector("#rl-scrollbar")) };
  });
}

function assertListGeometry(geometry, label) {
  const intersects = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > .75 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .75;
  assert.equal(geometry.documentTop, 0, `${label}: document stays at the top`);
  assert.ok(geometry.documentMax <= 1, `${label}: document has no vertical overflow`);
  assert.ok(geometry.max > geometry.clip.height, `${label}: fixture exercises a long scrolling list`);
  assert.ok(geometry.clip.top >= geometry.header.bottom - .75, `${label}: list starts below the full brand/header`);
  assert.ok(geometry.visibleText.length > 0, `${label}: list text is visible`);
  for (const obstacle of geometry.obstacles) {
    for (const text of geometry.visibleText) assert.equal(intersects(text, obstacle), false,
      `${label}: visible list text overlaps ${obstacle.name}: ${JSON.stringify({ text, obstacle })}`);
    if (obstacle.top >= geometry.clip.top && obstacle.left < geometry.column.right && obstacle.right > geometry.column.left) {
      assert.ok(geometry.clip.bottom <= obstacle.top + .75,
        `${label}: scrolling column ends above ${obstacle.name}: ${JSON.stringify(geometry)}`);
    }
  }
  assert.ok(Math.abs(geometry.scrollbar.top - geometry.clip.top) <= 1 &&
    Math.abs(geometry.scrollbar.bottom - geometry.clip.bottom) <= 1,
  `${label}: custom scrollbar follows the list's usable vertical bounds`);
}

for (const [width, height] of [[1920,1080],[1366,768],[1000,836]]) {
  test(`${width}×${height}: desktop list scrolls inside unobscured HUD bounds and reveals the entire last record`, async () => {
    const { context, page, errors } = await open({ viewport: { width, height }, settings: { listView: true } });
    try {
      await page.goto(server.origin);
      await settled(page);
      await page.locator("#rl-scrollbar").waitFor();
      for (const fraction of [0, .5, 1]) {
        await page.locator(".rl-fallback").evaluate((list, fraction) => {
          list.scrollTo({ top: (list.scrollHeight - list.clientHeight) * fraction, behavior: "instant" });
        }, fraction);
        const geometry = await listGeometry(page);
        assertListGeometry(geometry, `${width}×${height}, scroll ${fraction}`);
        if (fraction === 1) {
          assert.ok(Math.abs(geometry.top - geometry.max) <= 1, "list reaches its actual end");
          assert.ok(geometry.last.top >= geometry.clip.top + 32 - .75 &&
            geometry.last.bottom <= geometry.clip.bottom - 32 + .75,
          `entire last record clears both edge fades: ${JSON.stringify(geometry)}`);
        }
      }
      await page.evaluate(() => scrollTo({ top: 1000, behavior: "instant" }));
      assert.equal(await page.evaluate(() => scrollY), 0, "document cannot be scrolled behind the fixed list");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("desktop background-off fallback uses the list scroll region without live, lite or listview classes", async () => {
  const { context, page, errors } = await open({ settings: { fullEffects: "on", listView: false } });
  try {
    await page.route(server.origin + "/", async route => {
      const response = await route.fetch();
      const original = await response.text();
      const body = original.replace(/(<script\b[^>]*\bid="rl-config"[^>]*>)([\s\S]*?)(<\/script>)/,
        (_match, start, json, end) => {
          const config = JSON.parse(json);
          config.liveBackground = "off";
          return start + JSON.stringify(config) + end;
        });
      assert.notEqual(body, original, "fixture disables the live background in the page's real configuration");
      await route.fulfill({ response, body });
    });
    const sceneRequests = [];
    page.on("request", request => {
      if (/scene\.[^/]*js$|\.glb$/.test(request.url())) sceneRequests.push(request.url());
    });
    await page.goto(server.origin);
    await settled(page);
    await page.locator("html.js:not(.rl-live):not(.rl-lite):not(.rl-listview)").waitFor();
    await page.locator("#rl-scrollbar").waitFor();
    assert.ok(await page.locator(".rl-fallback").isVisible(), "background-off home displays its real fallback list");
    await page.locator(".rl-fallback").evaluate(list => { list.scrollTop = (list.scrollHeight - list.clientHeight) * .5; });
    assertListGeometry(await listGeometry(page), "background-off middle");
    await page.locator(".rl-fallback").evaluate(list => { list.scrollTop = 0; });
    const brand = await page.locator(".rl-brand").boundingBox();
    await page.mouse.move(brand.x + brand.width / 2, brand.y + brand.height / 2);
    await page.mouse.wheel(0, 360);
    await page.waitForFunction(() => document.querySelector(".rl-fallback").scrollTop > 100);
    assert.equal(await page.evaluate(() => scrollY), 0, "HUD wheel input reaches the implicit fallback list");
    await page.locator("#rl-main").focus();
    await page.keyboard.press("End");
    await page.waitForFunction(() => {
      const list = document.querySelector(".rl-fallback");
      return Math.abs(list.scrollTop - (list.scrollHeight - list.clientHeight)) <= 1;
    });
    const geometry = await listGeometry(page);
    assertListGeometry(geometry, "background-off end");
    assert.ok(geometry.last.top >= geometry.clip.top + 32 - .75 &&
      geometry.last.bottom <= geometry.clip.bottom - 32 + .75,
    "implicit fallback scrolls the entire last record clear of the edge fades");
    await page.keyboard.press("Home");
    await page.waitForFunction(() => document.querySelector(".rl-fallback").scrollTop === 0);
    assert.deepEqual(sceneRequests, [], "background-off fixture does not mount a scene");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("desktop list receives wheel input over HUD and side gutters and all native reading keys", async () => {
  const { context, page, errors } = await open({ settings: { listView: true } });
  try {
    await page.goto(server.origin);
    await settled(page);
    const selected = await page.locator(".rl-file-ticks .selected").getAttribute("data-rl-row");
    for (const target of [".rl-brand", ".rl-clock", ".rl-fallback"]) {
      await page.locator(".rl-fallback").evaluate(list => { list.scrollTop = 0; });
      const rect = await page.locator(target).boundingBox();
      await page.mouse.move(target === ".rl-fallback" ? 15 : rect.x + rect.width / 2, rect.y + rect.height / 2);
      await page.mouse.wheel(0, 360);
      await page.waitForFunction(() => document.querySelector(".rl-fallback").scrollTop > 100);
      assert.equal(await page.evaluate(() => scrollY), 0, `wheel over ${target} only moves the list`);
    }
    for (const [key, direction, focus] of [["PageDown",1,"body"],["PageUp",-1,"#rl-main"],
      ["Space",1,"body"],["Shift+Space",-1,"#rl-main"],["ArrowDown",1,"body"],["ArrowUp",-1,"#rl-main"]]) {
      const before = await page.locator(".rl-fallback").evaluate(list => {
        list.scrollTop = (list.scrollHeight - list.clientHeight) * .4;
        return list.scrollTop;
      });
      await page.locator(focus).evaluate(element => {
        if (element === document.body) {
          document.activeElement?.blur();
        } else element.focus({ preventScroll: true });
      });
      await page.keyboard.press(key);
      await page.waitForFunction(({ before, direction }) =>
        (document.querySelector(".rl-fallback").scrollTop - before) * direction > .5, { before, direction });
      assert.equal(await page.evaluate(() => scrollY), 0, `${key} does not move the document`);
    }
    await page.keyboard.press("End");
    await page.waitForFunction(() => {
      const list = document.querySelector(".rl-fallback");
      return Math.abs(list.scrollTop - (list.scrollHeight - list.clientHeight)) <= 1;
    });
    await page.keyboard.press("Home");
    await page.waitForFunction(() => document.querySelector(".rl-fallback").scrollTop === 0);
    assert.equal(await page.locator(".rl-file-ticks .selected").getAttribute("data-rl-row"), selected,
      "reading keys do not change the selected archive while the list is active");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("card/list toggles and PJAX home/post/page navigation preserve viewport and canvas dimensions", async () => {
  const { context, page, errors } = await open({ viewport: { width: 1920, height: 1080 }, settings: { fullEffects: "on" } });
  try {
    await page.goto(server.origin);
    await waitLive(page);
    await settled(page);
    await page.evaluate(() => { window.scrollGlassShell = document.querySelector("#rl-scrollbar"); });
    const measure = () => page.evaluate(() => {
      const canvas = document.querySelector("#rl-scene canvas");
      const bounds = canvas.getBoundingClientRect();
      return { innerWidth, clientWidth: document.documentElement.clientWidth,
        canvas: { width: canvas.width, height: canvas.height, cssWidth: bounds.width, cssHeight: bounds.height },
        sameShell: window.scrollGlassShell === document.querySelector("#rl-scrollbar") };
    });
    const initial = await measure();
    assert.equal(initial.innerWidth, initial.clientWidth);
    const unchanged = async label => {
      const current = await measure();
      assert.equal(current.innerWidth, current.clientWidth, `${label}: no native scrollbar steals viewport width`);
      assert.deepEqual(current.canvas, initial.canvas, `${label}: scene canvas does not resize`);
      assert.ok(current.sameShell, `${label}: scrollbar survives PJAX`);
    };
    await page.locator(".rl-list-toggle").click();
    await page.locator("html.rl-listview").waitFor();
    await unchanged("list view");
    await page.locator(".rl-list-toggle").click();
    await page.locator("html:not(.rl-listview)").waitFor();
    await unchanged("card view again");
    await page.locator(".rl-read-file").click();
    await settled(page, "post");
    await unchanged("article");
    await page.locator('.rl-nav a[href="/about/"]').click();
    await settled(page, "page");
    await unchanged("standalone page");
    await page.goBack();
    await settled(page, "post");
    await unchanged("back to article");
    await page.goBack();
    await settled(page);
    await unchanged("back to home");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

async function scrollbarGeometry(page) {
  return page.evaluate(() => {
    const track = document.querySelector(".rl-scrollbar-track").getBoundingClientRect();
    const thumb = document.querySelector(".rl-scrollbar-thumb").getBoundingClientRect();
    return { trackTop: track.top, trackHeight: track.height, thumbTop: thumb.top, thumbHeight: thumb.height,
      top: scrollY, max: document.scrollingElement.scrollHeight - innerHeight,
      viewport: innerHeight, content: document.scrollingElement.scrollHeight };
  });
}

test("article scrollbar thumb follows scroll ratio, supports pointer dragging and track paging", async () => {
  const { context, page, errors } = await open();
  try {
    await page.goto(server.origin + longest.url);
    await settled(page, "post");
    await page.locator("html.rl-scrollbar #rl-scrollbar").waitFor();
    const bounds = await page.evaluate(() => ({
      header: document.querySelector("#rl-hud-top").getBoundingClientRect().bottom,
      footer: document.querySelector("#rl-hud-bottom").getBoundingClientRect().top,
      trackTop: document.querySelector("#rl-scrollbar").getBoundingClientRect().top,
      trackBottom: document.querySelector("#rl-scrollbar").getBoundingClientRect().bottom,
    }));
    assert.ok(bounds.trackTop >= bounds.header - 1 && bounds.trackBottom <= bounds.footer + 1,
      `article scrollbar clears top and bottom HUD: ${JSON.stringify(bounds)}`);
    for (const fraction of [0, .25, .5, 1]) {
      await page.evaluate(fraction => scrollTo({
        top: (document.scrollingElement.scrollHeight - innerHeight) * fraction, behavior: "instant",
      }), fraction);
      await page.waitForFunction(() => {
        const track = document.querySelector(".rl-scrollbar-track").getBoundingClientRect();
        const thumb = document.querySelector(".rl-scrollbar-thumb").getBoundingClientRect();
        const expected = scrollY / (document.scrollingElement.scrollHeight - innerHeight) * (track.height - thumb.height);
        return Math.abs(thumb.top - track.top - expected) < 2;
      });
      const geometry = await scrollbarGeometry(page);
      const expectedLength = Math.max(32, geometry.trackHeight * geometry.viewport / geometry.content);
      assert.ok(Math.abs(geometry.thumbHeight - expectedLength) <= 2,
        `thumb length reflects the visible content fraction: ${JSON.stringify(geometry)}`);
      assert.ok(Math.abs(geometry.thumbTop - geometry.trackTop -
        geometry.top / geometry.max * (geometry.trackHeight - geometry.thumbHeight)) < 2,
      `scroll ${fraction}: thumb follows document scroll ratio`);
    }
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForFunction(() => Math.abs(document.querySelector(".rl-scrollbar-thumb").getBoundingClientRect().top -
      document.querySelector(".rl-scrollbar-track").getBoundingClientRect().top) < 2);
    const thumb = await page.locator(".rl-scrollbar-thumb").boundingBox();
    const track = await page.locator(".rl-scrollbar-track").boundingBox();
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    await page.mouse.down();
    // Leave the narrow hit area while dragging: pointer capture must keep the drag alive.
    await page.mouse.move(track.x - 60, thumb.y + thumb.height / 2 + (track.height - thumb.height) * .55, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => scrollY / (document.scrollingElement.scrollHeight - innerHeight) > .4);
    const dragged = await scrollbarGeometry(page);
    assert.ok(dragged.top / dragged.max > .4 && dragged.top / dragged.max < .7,
      `pointer drag scrolls proportionally even outside the rail: ${JSON.stringify(dragged)}`);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForFunction(() => Math.abs(document.querySelector(".rl-scrollbar-thumb").getBoundingClientRect().top -
      document.querySelector(".rl-scrollbar-track").getBoundingClientRect().top) < 2);
    await page.mouse.click(track.x + track.width / 2, track.y + track.height * .75);
    await page.waitForFunction(() => scrollY > 100);
    const paged = await page.evaluate(() => ({ top: scrollY, height: innerHeight }));
    assert.ok(paged.top >= paged.height * .5 && paged.top <= paged.height * 1.1,
      `track click moves one reading screen rather than jumping to the click: ${JSON.stringify(paged)}`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("custom scrollbar hides on short content and reappears when resizing makes content overflow", async () => {
  const { context, page, errors } = await open({ viewport: { width: 1366, height: 2160 } });
  try {
    await page.goto(server.origin + "/about/");
    await settled(page, "page");
    await page.locator("html.rl-scrollbar").waitFor();
    assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1),
      "short-page fixture actually fits in the viewport");
    await page.locator("#rl-scrollbar").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1366, height: 700 });
    await page.waitForFunction(() => document.scrollingElement.scrollHeight > innerHeight + 1);
    await page.locator("#rl-scrollbar").waitFor({ state: "visible" });
    await page.setViewportSize({ width: 1366, height: 2160 });
    await page.locator("#rl-scrollbar").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("touch devices use the custom thumb and retain native document panning", async () => {
  const { context, page, errors } = await open({ viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 }, hasTouch: true, isMobile: true, settings: { listView: true } });
  try {
    await page.goto(server.origin);
    await settled(page);
    assert.equal(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), true);
    await page.locator("html.rl-scrollbar #rl-scrollbar").waitFor();
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth), "none");
    const before = await page.locator(".rl-fallback a.rl-record").first().boundingBox();
    await page.mouse.move(195, 450);
    await page.mouse.wheel(0, 500);
    await page.waitForFunction(() => scrollY > 100);
    const after = await page.locator(".rl-fallback a.rl-record").first().boundingBox();
    assert.ok(after.y < before.y - 100, "phone list moves with the native document");
    assert.equal(await page.locator(".rl-fallback").evaluate(list => list.scrollTop), 0,
      "phone list is not a nested scrolling viewport");
    await page.goto(server.origin + longest.url);
    await settled(page, "post");
    const client = await context.newCDPSession(page);
    const touch = (type, x, y) => client.send("Input.dispatchTouchEvent", {
      type, touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
    const thumb = await page.locator(".rl-scrollbar-thumb").boundingBox();
    const track = await page.locator(".rl-scrollbar-track").boundingBox();
    const middle = thumb.y + thumb.height / 2;
    await touch("touchStart", thumb.x - 8, middle);
    await touch("touchMove", 230, middle + (track.height - thumb.height) / 2);
    await touch("touchEnd");
    const dragged = await scrollbarGeometry(page);
    assert.ok(Math.abs(dragged.top / dragged.max - .5) < .03, JSON.stringify(dragged));
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForFunction(() => !document.querySelector(".rl-dragging") &&
      document.querySelector(".rl-scrollbar-thumb").getBoundingClientRect().top < 160);
    await touch("touchStart", track.x + 6, track.y + track.height * .9);
    assert.equal(await page.evaluate(() => scrollY), 0, "touching the track does not page");
    for (const fraction of [.8,.7,.6,.5]) await touch("touchMove", track.x + 6, track.y + track.height * fraction);
    await touch("touchEnd");
    await page.waitForFunction(() => scrollY > 80);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("PJAX back restores the active desktop list scroll position and scrollbar binding", async () => {
  const { context, page, errors } = await open({ settings: { listView: true } });
  try {
    await page.goto(server.origin);
    await settled(page);
    await page.locator("#rl-scrollbar").waitFor();
    await page.evaluate(() => { window.scrollGlassShell = document.querySelector("#rl-scrollbar"); });
    // The site footer changes the midpoint of the scroll range. Center a complete record.
    await page.locator(".rl-fallback").evaluate(list => {
      const records = list.querySelectorAll("a.rl-record");
      records[Math.floor(records.length / 2)].scrollIntoView({ block: "center", behavior: "instant" });
    });
    const link = await page.locator(".rl-fallback").evaluate(list => {
      const bounds = list.getBoundingClientRect();
      return [...list.querySelectorAll("a.rl-record")].find(record => {
        const rect = record.getBoundingClientRect();
        return rect.top >= bounds.top + 48 && rect.bottom <= bounds.bottom - 48;
      })?.getAttribute("href");
    });
    assert.ok(link, "a complete record is clickable in the middle of the list");
    const before = await page.locator(".rl-fallback").evaluate(list => list.scrollTop);
    assert.ok(before > 100, "history fixture starts away from the top");
    await page.locator(`.rl-fallback a.rl-record[href="${link}"]`).click();
    await settled(page, "post");
    assert.equal(await page.evaluate(() => scrollY), 0, "opening the record resets article scroll");
    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => scrollY > 50);
    await page.goBack();
    await settled(page);
    await page.locator("html.rl-listview").waitFor();
    await page.waitForFunction(before => Math.abs(document.querySelector(".rl-fallback").scrollTop - before) <= 2, before);
    assert.equal(await page.evaluate(() => scrollY), 0, "back restores the list, not document scrollY");
    assert.ok(await page.evaluate(() => window.scrollGlassShell === document.querySelector("#rl-scrollbar")),
      "same shell scrollbar survives both swaps");
    const geometry = await listGeometry(page);
    assertListGeometry(geometry, "restored list");
    await page.waitForFunction(() => {
      const list = document.querySelector(".rl-fallback");
      const track = document.querySelector(".rl-scrollbar-track").getBoundingClientRect();
      const thumb = document.querySelector(".rl-scrollbar-thumb").getBoundingClientRect();
      const expected = list.scrollTop / (list.scrollHeight - list.clientHeight) * (track.height - thumb.height);
      return Math.abs(thumb.top - track.top - expected) < 2;
    });
    await page.locator(".rl-list-toggle").click();
    await page.locator(".rl-list-toggle").click();
    assert.ok(Math.abs(await page.locator(".rl-fallback").evaluate(list => list.scrollTop) - before) <= 2,
      "card/list toggle preserves the active list's reading position");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("without JavaScript the desktop fallback stays readable and scrolls with the document", async () => {
  const { context, page } = await open({ javaScriptEnabled: false });
  try {
    await page.goto(server.origin);
    assert.ok(await page.locator(".rl-fallback").isVisible());
    assert.equal(await page.locator(".rl-list-toggle").isVisible(), false);
    assert.equal(await page.locator("html.rl-scrollbar").count(), 0);
    const progress = await page.evaluate(() => ({
      supported: CSS.supports("animation-timeline:scroll(root block)") && CSS.supports("scrollbar-width:none"),
      native: getComputedStyle(document.documentElement).scrollbarWidth,
      indicator: getComputedStyle(document.body, "::after").animationName,
    }));
    if (progress.supported) {
      assert.equal(progress.native, "none");
      assert.equal(progress.indicator, "rl-reading-progress");
    } else assert.notEqual(progress.native, "none");
    const first = await page.locator(".rl-fallback a.rl-record").first().boundingBox();
    await page.mouse.move(500, 450);
    await page.mouse.wheel(0, 500);
    const deadline = Date.now() + 3000;
    let documentTop = await page.evaluate(() => scrollY);
    while (documentTop <= 100 && Date.now() < deadline) {
      await delay(25);
      documentTop = await page.evaluate(() => scrollY);
    }
    assert.ok(documentTop > 100, `native no-JS wheel scrolling advances the document (got ${documentTop})`);
    const moved = await page.locator(".rl-fallback a.rl-record").first().boundingBox();
    assert.ok(moved.y < first.y - 100, "server-rendered records move with the page");
    assert.equal(await page.locator(".rl-fallback").evaluate(list => list.scrollTop), 0);
    await page.evaluate(() => scrollTo({ top: document.scrollingElement.scrollHeight, behavior: "instant" }));
    const last = await page.locator(".rl-fallback a.rl-record").last().boundingBox();
    const header = await page.locator("#rl-hud-top").boundingBox();
    const footer = await page.locator("#rl-hud-bottom").boundingBox();
    assert.ok(last.y >= header.y + header.height - 1 && last.y + last.height <= footer.y + 1,
      `last no-JS record remains fully readable between header and footer: ${JSON.stringify({ last, header, footer })}`);
    await page.locator(".rl-fallback a.rl-record").last().click();
    await page.locator("article.rl-reader").waitFor();
  } finally { await context.close(); }
});

test("archive controls fit short and overflowing columns across desktop, portrait and short landscape", async t => {
  const { context, page, errors } = await open({ settings: { motion: "full" } });
  t.after(() => context.close());
  const counts = [4, 18];
  await page.route("**/archive.json", route => route.fulfill({ json: { ...archive,
    columns: counts.map((count, column) => ({ ...archive.columns[column], count,
      name: column ? "Long category ".repeat(12) : "Notes" })),
    records: counts.flatMap((count, column) => Array.from({ length: count }, (_, row) => ({
      ...archive.records[0], column, row, id: `HUD-${column}-${row}`,
    }))),
  } }));
  await page.goto(server.origin);
  await page.waitForFunction(() => document.querySelectorAll(".rl-file-ticks button").length === 4);
  for (const [width, height] of [[1920,1080],[1280,1024],[960,1080],[820,1180],[768,1024],[1000,1400],
    [360,780],[390,844],[430,932],[844,390],[932,430]]) {
    await page.setViewportSize({ width, height });
    await settled(page);
    const portrait = height > width, short = height < 600;
    for (const count of counts) {
      const g = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
        const rail = document.querySelector(".rl-file-ticks");
        const label = document.querySelector(".rl-column-navigation strong");
        return { nav: box(".rl-archive-navigation"), rail: box(".rl-file-ticks"), tick: box(".rl-file-ticks button"),
          tickHeight: rail.firstElementChild.offsetHeight,
          arrows: [...document.querySelectorAll(".rl-archive-controls>button")].map(b => b.getBoundingClientRect().toJSON()),
          column: box(".rl-column-navigation"), counter: box(".rl-archive-counter"), list: box(".rl-list-toggle"),
          edge: parseFloat(getComputedStyle(document.querySelector(".rl-column-navigation")).right),
          clipped: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === "ellipsis",
          overflow: rail.scrollWidth > rail.clientWidth, mask: getComputedStyle(rail).maskImage };
      });
      const label = `${width}×${height}, ${count} files`;
      assert.ok(g.arrows.every(a => a.width === 44 && a.height === 44 && a.left >= 0 && a.right <= width), label);
      assert.ok(g.nav.width - g.rail.width <= 104, label);
      assert.equal(g.tickHeight, 44, label);
      // Fractional translateY can round the two DOMRect edges independently.
      assert.ok(Math.abs(g.tick.height - 44) < .001, `${label}, rendered tick height ${g.tick.height}`);
      assert.equal(g.overflow, count === 18, label);
      assert.equal(g.clipped, count === 18, label);
      if (portrait || short) {
        assert.ok(Math.abs(width - g.column.right - g.edge) < 1 && g.counter.right < g.column.left, label);
        assert.ok(g.tick.width >= 32 && g.tick.width <= 36, label);
        if (portrait) {
          assert.ok(Math.abs(g.nav.left + g.nav.right - width) < 1 && g.nav.left >= g.edge - 1, label);
          assert.ok(g.list.width < 150 && Math.abs(width - g.list.right - g.edge) < 1 && g.list.bottom <= g.nav.top, label);
          if (count === 4) assert.ok(g.nav.width < width * .75 && g.column.width <= 244, label);
        } else {
          assert.ok(g.nav.left >= width * .56 - 1 && g.nav.bottom <= g.counter.top && g.list.bottom <= g.nav.top, label);
        }
      } else {
        assert.ok(g.tick.width >= 24 && g.tick.width <= 28 && g.nav.right <= g.column.left, label);
      }
      if (count === 18) {
        const capacity = short ? 6 : width < 600 ? 7 : portrait ? 9 : 10;
        assert.ok(Math.abs(g.rail.width / g.tick.width - capacity) <= 1, label);
        assert.match(g.mask, /linear-gradient/, label);
        const scroll = await page.evaluate(() => [scrollX, scrollY]);
        await page.locator('.rl-file-ticks [data-rl-row="9"]').evaluate(button => button.click());
        await page.waitForFunction(() => {
          const rail = document.querySelector(".rl-file-ticks");
          const a = rail.getBoundingClientRect(), b = rail.querySelector(".selected").getBoundingClientRect();
          return Math.abs(a.left + a.right - b.left - b.right) < 2 && rail.scrollLeft > 0;
        }, null, { timeout: 3000 });
        assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), scroll, label);
      }
      await page.locator('[data-rl-action="column-next"]').click();
    }
  }
  assert.deepEqual(errors, []);
});
