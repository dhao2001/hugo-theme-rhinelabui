// End-to-end smoke tests for the theme against exampleSite (see docs/CONTRACT.md).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startFixture, openPage, sceneViewport, waitLive } from "./harness.mjs";

let fixture, browser, rootSrv, subSrv, rootSite, subSite;

before(async () => {
  fixture = await startFixture({ subpath: true, cassette: true });
  ({ browser, server: rootSrv, sub: subSrv } = fixture);
  rootSite = rootSrv.directory;
  subSite = subSrv.directory;
});
after(() => fixture?.close());

const archive = async dir => JSON.parse(await readFile(join(dir, "archive.json"), "utf8"));

describe("data outputs", () => {
  test("archive.json groups every regular page of the main sections", async () => {
    const index = await archive(rootSite);
    assert.ok(index.columns.length >= 2);
    for (const [i, column] of index.columns.entries()) {
      const rows = index.records.filter(r => r.column === i).map(r => r.row);
      assert.equal(rows.length, column.count, `column ${column.key} count`);
      assert.deepEqual(rows, [...rows.keys()], `column ${column.key} rows are 0..n-1 in order`);
    }
    for (const record of index.records) {
      assert.equal(record.path + "/", record.url);
    }
    const ids = index.records.map(r => r.id);
    assert.equal(new Set(ids).size, ids.length, "file numbers are unique");
    assert.ok(ids.includes("X-099"), "front matter fileNumber overrides");
  });

  test("native search indexes every archive record and its sections", async () => {
    const records = (await archive(rootSite)).records;
    const search = JSON.parse(await readFile(join(rootSite, "_search", "meta.json"), "utf8"));
    const urls = new Set(search.pages.map(([url]) => url));
    for (const r of records) assert.ok(urls.has(r.url), r.url);
    assert.ok(search.lens.length > urls.size, "fragment records are present");
  });
});

describe("home", () => {
  test("mounts the live scene and HUD without errors", async () => {
    const { context, page, errors } = await openPage(browser, { viewport: sceneViewport });
    await page.goto(rootSrv.origin + "/");
    await waitLive(page);
    assert.ok(await page.locator("#rl-scene canvas").count());
    const first = (await archive(rootSite)).records[0];
    await assert.doesNotReject(page.locator(".rl-home").getByText(first.id).first().waitFor());
    assert.deepEqual(errors, []);
    await context.close();
  });

  test("current home links preserve the live scene, selection and list scroll without fetching", async () => {
    const { context, page, errors } = await openPage(browser, { viewport: sceneViewport });
    try {
      const home = rootSrv.origin + "/";
      await page.goto(home);
      await waitLive(page);
      await page.keyboard.press("ArrowDown");
      const selected = page.locator('.rl-file-ticks [data-rl-row="1"][aria-pressed="true"]');
      await selected.waitFor();
      const swap = await page.locator("#rl-swap").elementHandle();
      const canvas = await page.locator("#rl-scene canvas").elementHandle();
      const requests = [];
      page.on("request", request => { if (request.url() === home) requests.push(request.url()); });
      const clickHome = async (selector, listView) => {
        await page.locator(selector).click();
        assert.ok(await swap.evaluate(node => node.isConnected && node === document.querySelector("#rl-swap")));
        assert.ok(await canvas.evaluate(node => node.isConnected && node === document.querySelector("#rl-scene canvas")));
        assert.equal(await page.locator("html.rl-live:not(.rl-booting):not(.rl-swapping)").count(), 1);
        assert.equal(await page.locator("html.rl-listview").count(), Number(listView));
        assert.equal(await selected.count(), 1);
        assert.deepEqual(requests, []);
      };
      const nav = '.rl-nav a[href="/"]';
      await clickHome(nav, false);
      await clickHome(".rl-brand", false);
      await page.keyboard.press("l");
      await page.locator("html.rl-listview:not([data-rl-view-change]) .rl-fallback").waitFor();
      const list = page.locator(".rl-fallback");
      const top = await list.evaluate(node => { node.scrollTop = 240; return node.scrollTop; });
      assert.ok(top > 0);
      await clickHome(nav, true);
      assert.equal(await list.evaluate(node => node.scrollTop), top);
      await page.evaluate(() => history.replaceState(history.state, "", "#archive"));
      await clickHome(nav, true);
      assert.equal(page.url(), home + "#archive");
      assert.equal(await list.evaluate(node => node.scrollTop), top);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test("transmission settings persist and full-half switching reuses prepared programs", async () => {
    const { context, page, errors } = await openPage(browser, {
      quality: "medium", viewport: { width: 480, height: 270 },
    });
    try {
      await page.goto(rootSrv.origin + "/?rl-debug=perf");
      await waitLive(page);
      await page.locator('[data-rl-action="settings"]').click();
      const select = page.locator('select[name="transmission"]');
      assert.equal(await select.inputValue(), "auto");
      assert.match(await select.locator('option[value="auto"]').textContent(), /自动 · 75%|AUTO · 75%/);
      let programs;
      for (const transmission of ["full", "half", "full", "half"]) {
        await select.selectOption(transmission);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).transmission), transmission);
        const capture = await page.evaluate(() => window.__rlScene.capture({ hover: true }));
        programs ??= capture.programsBefore;
        assert.equal(capture.programsBefore, programs);
        assert.equal(capture.programsAfter, programs, `${transmission} does not compile programs`);
        assert.equal(capture.captureScale, transmission === "half" ? .5 : 1);
        assert.equal(await page.evaluate(() => window.__rlPerf().governor.capture), transmission === "half" ? .5 : 1);
      }
      await page.reload();
      await waitLive(page);
      await page.locator('[data-rl-action="settings"]').click();
      assert.equal(await select.inputValue(), "half");
      await select.selectOption("auto");
      await page.waitForFunction(() => window.__rlPerf().state.capture === .75);
      assert.match(await select.locator('option[value="auto"]').textContent(), /自动 · 75%|AUTO · 75%/);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test("arrow keys and Enter navigate via PJAX without a black canvas frame", async t => {
    const index = await archive(rootSite);
    const { context, page, errors } = await openPage(browser, { viewport: sceneViewport });
    await page.goto(rootSrv.origin + "/");
    await waitLive(page);
    const canvas = await page.locator("#rl-scene canvas").elementHandle();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    const target = index.records.find(r => r.column === 1 && r.row === 1);
    await page.locator(".rl-home").getByText(target.id).first().waitFor();
    // Capture compositor frames, not readPixels after presentation (WebGL's
    // default non-preserved backbuffer is legitimately empty at that point).
    const cdp = await context.newCDPSession(page);
    const frames = [];
    const firstFrame = new Promise(resolve => cdp.once("Page.screencastFrame", resolve));
    cdp.on("Page.screencastFrame", frame => {
      frames.push({ data: frame.data });
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId });
    });
    await cdp.send("Page.startScreencast", { format: "png", maxWidth: 480, maxHeight: 300, everyNthFrame: 1 });
    await firstFrame; // Establish the old composition without mixing CDP and JS clocks.
    await page.keyboard.press("Enter");
    await page.waitForURL(rootSrv.origin + target.url);
    await page.locator("article.rl-reader").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-rl-kind"), "post");
    assert.equal(await page.locator("article.rl-reader").getAttribute("data-rl-id"), target.id);
    assert.ok(await canvas.evaluate(c => c.isConnected), "canvas survived navigation");
    assert.match(await page.title(), new RegExp(target.title.slice(0, 8).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    await page.locator("html:not(.rl-swapping)").waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // Include an explicit post-swap compositor image even if the scene is
    // already frozen and screencast stops emitting damage-driven frames.
    frames.push(await cdp.send("Page.captureScreenshot", { format: "png" }));
    await cdp.send("Page.stopScreencast");
    const samples = await page.evaluate(async frames => {
      const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
      const result = [];
      for (const frame of frames) {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${frame.data}`)).blob());
        canvas.width = image.width; canvas.height = image.height;
        ctx.drawImage(image, 0, 0);
        // Left-hand array only: exclude both the header and incoming article.
        const pixels = ctx.getImageData(0, Math.floor(image.height * .45),
          Math.floor(image.width * .38), Math.floor(image.height * .4)).data;
        let sum = 0, square = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const value = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
          sum += value; square += value * value;
        }
        const count = pixels.length / 4, mean = sum / count;
        result.push({ mean, deviation: Math.sqrt(Math.max(0, square / count - mean * mean)) });
        image.close();
      }
      return result;
    }, frames);
    assert.ok(samples.length >= 3, `sampled ${samples.length} compositor frames across navigation`);
    assert.ok(samples.every(frame => frame.mean > 2 && frame.deviation > .5),
      `array stays painted across the swap: ${JSON.stringify(samples)}`);
    t.diagnostic(`${samples.length} compositor frames; minimum array luminance ${Math.min(...samples.map(frame => frame.mean)).toFixed(3)} / 255; minimum spatial deviation ${Math.min(...samples.map(frame => frame.deviation)).toFixed(3)}`);
    await cdp.detach();
    await page.goBack();
    await page.locator(".rl-home").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-rl-kind"), "home");
    assert.ok(await canvas.evaluate(c => c.isConnected));
    assert.deepEqual(errors, []);
    await context.close();
  });

  test("callout rests at its design line and rises clear of the column navigation for long records", async () => {
    const index = await archive(rootSite);
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }]) {
      const { context, page, errors } = await openPage(browser, { viewport });
      await page.goto(rootSrv.origin + "/");
      await waitLive(page);
      const rest = Math.min(viewport.width / 1920, viewport.height / 1080) * 487;
      const tops = [];
      for (const [column, { count }] of index.columns.entries()) {
        for (let row = 0; row < count; row++) {
          const record = index.records.find(r => r.column === column && r.row === row);
          await page.locator(`.rl-file-ticks button[data-rl-row="${row}"]`).click();
          await page.waitForFunction(want => document.querySelector('[data-rl-field="id"]').textContent === want, record.id);
          const box = await page.evaluate(() => {
            const rect = s => document.querySelector(s).getBoundingClientRect();
            return { top: rect(".rl-callout-body").top, read: rect(".rl-read-file").bottom, nav: rect(".rl-column-navigation").top };
          });
          assert.ok(box.read <= box.nav, `${viewport.width}×${viewport.height} ${record.id}: ACCESS FILE ends at ${box.read}, column nav starts at ${box.nav}`);
          assert.ok(box.top <= rest + 1, `${record.id} never sits below its design line`);
          tops.push(box.top);
        }
        await page.locator('[data-rl-action="column-next"]').click();
      }
      // At 1366×768 even short records exceed the space above the controls, so all of them rise.
      if (viewport.height === 1080) assert.ok(tops.some(top => Math.abs(top - rest) <= 1), `short records rest at ${rest}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  });

  test("works without JavaScript via the server-rendered list", async () => {
    const { context, page } = await openPage(browser, { js: false });
    await page.goto(rootSrv.origin + "/");
    const first = (await archive(rootSite)).records[0];
    const link = page.locator(`.rl-fallback a[href="${first.url}"]`).first();
    assert.ok(await link.isVisible());
    await context.close();
  });
});

describe("reader", () => {
  test("TOC links scroll and fire hashchange without swapping the article", async () => {
    const { context, page, errors } = await openPage(browser);
    try {
      await page.goto(rootSrv.origin + "/posts/docker-rootless/");
      const swap = await page.locator("#rl-swap").elementHandle();
      const link = page.locator('.rl-toc a[href^="#"]').last();
      const href = await link.evaluate(node => node.href);
      await page.evaluate(() => window.addEventListener("hashchange", () => { window.hashChanged = true; }, { once: true }));
      await link.click();
      await page.waitForFunction(() => window.hashChanged && scrollY > 0);
      assert.equal(page.url(), href);
      assert.ok(await swap.evaluate(node => node.isConnected));
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test("direct landing on a post renders article, TOC and copy buttons before WebGL is ready", async () => {
    const post = (await archive(rootSite)).records.find(r => r.url === "/posts/docker-rootless/");
    assert.ok(post, "docker-rootless post exists in archive");
    const { context, page, errors } = await openPage(browser);
    // Keep the embedded third-party player out of the reader readiness check.
    await page.route("https://player.bilibili.com/**", route => route.fulfill({ contentType: "text/html", body: "" }));
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(/\/scene\.[^/?]+\.js$/, async route => { await pending; await route.continue(); });
    const sceneRequests = [];
    page.on("request", r => { if (/scene\.[^/]*js$|\.glb$/.test(r.url())) sceneRequests.push(r.url()); });
    await page.goto(rootSrv.origin + post.url);
    await page.locator("article.rl-reader .rl-prose").waitFor();
    assert.equal(await page.locator("html.rl-live").count(), 0);
    assert.ok(await page.locator(".rl-toc").isVisible());
    assert.ok(await page.locator("#rl-poster").isVisible());
    const code = page.locator("figure.rl-code").first();
    assert.ok(await code.count() > 0, "selected post contains a code block");
    await code.locator("button").first().waitFor();
    release();
    await page.locator("html.rl-live #rl-scene canvas").waitFor({ timeout: 90000 });
    assert.equal(sceneRequests.filter(url => url.endsWith(".js")).length, 1);
    assert.equal(sceneRequests.filter(url => url.endsWith(".glb")).length, 1);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test("page body scrolls and HUD stays fixed", async () => {
    const index = await archive(rootSite);
    const longest = index.records.reduce((a, b) => (b.readingTime > a.readingTime ? b : a));
    const { context, page } = await openPage(browser, { viewport: { width: 390, height: 844 } });
    await page.goto(rootSrv.origin + longest.url);
    await page.locator("article.rl-reader").waitFor();
    const height = await page.evaluate(() => document.scrollingElement.scrollHeight);
    assert.ok(height > 844 * 2, "long article is scrollable");
    await page.mouse.wheel(0, 2000);
    await page.waitForFunction(() => scrollY > 500);
    const width = await page.evaluate(() => document.scrollingElement.scrollWidth);
    assert.ok(width <= 390, `no horizontal page overflow on mobile (got ${width})`);
    await context.close();
  });

  test("PJAX navigation from a scrolled page lands at the top immediately", async () => {
    const index = await archive(rootSite);
    const longest = index.records.reduce((a, b) => (b.readingTime > a.readingTime ? b : a));
    const { context, page, errors } = await openPage(browser);
    await page.goto(rootSrv.origin + longest.url);
    await page.locator("article.rl-reader").waitFor();
    await page.evaluate(() => scrollTo({ top: document.scrollingElement.scrollHeight, behavior: "instant" }));
    const next = page.locator("nav.rl-pager a").first();
    const href = await next.getAttribute("href");
    const oldSwap = await page.locator("#rl-swap").elementHandle();
    await next.click();
    await page.waitForURL(rootSrv.origin + href);
    // The URL changes before the swap (180 ms out-transition); wait for the old #rl-swap to be replaced.
    await page.waitForFunction(old => !old.isConnected, oldSwap);
    await page.waitForFunction(() => !document.documentElement.classList.contains("rl-swapping"));
    assert.equal(await page.evaluate(() => scrollY), 0, "no smooth-scroll animation across page changes");
    await page.goBack();
    await page.locator(`article.rl-reader[data-rl-id="${longest.id}"]`).waitFor();
    await page.waitForFunction(() => !document.documentElement.classList.contains("rl-swapping"));
    assert.ok(await page.evaluate(() => scrollY > 1000), "back restores the previous scroll position");
    assert.deepEqual(errors, []);
    await context.close();
  });

  test("menu current state follows PJAX navigation and history", async () => {
    const { context, page, errors } = await openPage(browser);
    const current = () => page.locator(".rl-nav a[aria-current]").evaluateAll(links => links.map(link => link.getAttribute("href")));
    const go = async action => {
      const oldSwap = await page.locator("#rl-swap").elementHandle();
      await action();
      await page.waitForFunction(old => !old.isConnected, oldSwap);
    };
    await page.goto(rootSrv.origin + "/");
    await page.locator(".rl-home").waitFor();
    assert.deepEqual(await current(), ["/"]);
    await go(() => page.locator('.rl-nav a[href="/tags/"]').click());
    assert.deepEqual(await current(), ["/tags/"], "one click moves the indicator to the opened tab");
    await go(() => page.locator('.rl-nav a[href="/"]').click());
    assert.deepEqual(await current(), ["/"]);
    await go(() => page.goBack());
    assert.deepEqual(await current(), ["/tags/"], "history navigation restores the tab state");
    await go(() => page.locator('#rl-swap a[href^="/tags/"]:not([href="/tags/"])').first().click());
    assert.deepEqual(await current(), [], "a page outside the menu clears the indicator");
    assert.deepEqual(errors, []);
    await context.close();
  });

  test("saved archives retry after a failed request and migrate file numbers to paths", async () => {
    const index = await archive(subSite);
    const post = index.records.find(record => record.id === "X-099");
    // Simulate a second category containing the same article.
    index.records.push({ ...post, column: 0 });
    const { context, page, errors } = await openPage(browser);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("rl-saved")));
    try {
      await context.addInitScript(() => localStorage.setItem("rl-saved", JSON.stringify(["X-099"])));
      let requests = 0;
      await page.route("**/archive.json", route => ++requests === 1
        ? route.fulfill({ status: 503 }) : route.fulfill({ json: index }));
      const failure = page.waitForResponse(response => response.status() === 503);
      await page.goto(subSrv.origin + post.url);
      await failure;
      assert.deepEqual(await saved(), ["X-099"]);
      await page.locator('[data-rl-action="saved"]').click();
      const results = page.locator("#rl-modal-root a");
      await results.first().waitFor();
      assert.equal(requests, 2);
      assert.equal(await results.count(), 1);
      assert.equal(await results.getAttribute("href"), post.url);
      assert.deepEqual(await saved(), [post.path]);
      await page.keyboard.press("Escape");
      const save = page.locator('[data-rl-action="save"]');
      assert.equal(await save.getAttribute("data-rl-path"), post.path);
      assert.equal(await page.locator("article.rl-reader").getAttribute("data-rl-path"), post.path);
      assert.equal(await save.getAttribute("aria-pressed"), "true");
      await save.click();
      assert.deepEqual(await saved(), []);
      await save.click();
      assert.deepEqual(await saved(), [post.path]);
      assert.deepEqual(errors.filter(error => !error.includes("503")), []);
    } finally { await context.close(); }
  });

  test("search modal finds a post and navigates to it", async () => {
    const post = (await archive(rootSite)).records.find(record => record.path === "/posts/docker-rootless");
    const { context, page, errors } = await openPage(browser);
    await page.goto(rootSrv.origin + "/about/");
    await page.locator("#rl-swap").waitFor();
    await page.keyboard.press("/");
    const input = page.locator("#rl-modal-root input").first();
    await input.waitFor();
    await input.fill("Rootless Docker");
    await page.locator(`#rl-modal-root a[href="${post.url}"]`).first().waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL(rootSrv.origin + post.url);
    await page.locator("article.rl-reader").waitFor();
    // Article visibility and the modal exit animation complete independently.
    await input.waitFor({ state: "detached", timeout: 5000 });
    assert.equal(await page.locator("#rl-modal-root input").count(), 0, "modal closed after navigation");
    assert.deepEqual(errors, []);
    await context.close();
  });

  test("unknown URL serves the 404 page", async () => {
    const { context, page } = await openPage(browser);
    const response = await page.goto(rootSrv.origin + "/no/such/file/");
    assert.equal(response.status(), 404);
    assert.equal(await page.locator("html").getAttribute("data-rl-kind"), "404");
    await context.close();
  });
});

describe("subpath deployment", () => {
  test("all assets and navigation work under /blog/", async () => {
    const index = await archive(subSite);
    const { context, page, errors } = await openPage(browser, { viewport: sceneViewport });
    const failed = [];
    page.on("response", r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    await page.goto(subSrv.origin + "/blog/");
    await waitLive(page);
    assert.ok(index.records[0].url.startsWith("/blog/"));
    await page.locator(`a[href="${index.records[0].url}"]`).first().click();
    await page.waitForURL(subSrv.origin + index.records[0].url);
    await page.locator("article.rl-reader").waitFor();
    assert.deepEqual(failed, []);
    assert.deepEqual(errors, []);
    await context.close();
  });
});

describe("boot", () => {
  test("fresh home first paint is the boot backdrop before shell download", async () => {
    const { context, page } = await openPage(browser, { boot: true, viewport: sceneViewport });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(/\/shell\.[^/]*js$/, async route => { await gate; await route.continue(); });
    await context.addInitScript(() => {
      new PerformanceObserver(entries => {
        if (!entries.getEntries().some(entry => entry.name === "first-paint")) return;
        const root = document.documentElement;
        window.__rlFirstPaint = {
          pending: root.classList.contains("rl-boot-pending"),
          backdrop: getComputedStyle(root, "::before").backgroundColor,
          hidden: ["#rl-poster", "#rl-hud-top", "#rl-main", "#rl-hud-bottom"].every(
            selector => getComputedStyle(document.querySelector(selector)).visibility === "hidden"),
        };
      }).observe({ type: "paint", buffered: true });
    });
    try {
      await page.goto(rootSrv.origin + "/", { waitUntil: "commit" });
      await page.waitForFunction(() => window.__rlFirstPaint);
      assert.deepEqual(await page.evaluate(() => window.__rlFirstPaint),
        { pending: true, backdrop: "rgb(255, 255, 255)", hidden: true });
      assert.equal(await page.locator("#rl-boot > *").count(), 0, "checked before boot module can mount");
    } finally { release(); await context.close(); }
  });

  test("reduced motion and played sessions keep the initial content visible", async () => {
    for (const reduced of [false, true]) {
      const { context, page } = await openPage(browser, { boot: reduced });
      if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
      await page.route(/\/shell\.[^/]*js$/, route => route.abort());
      await page.goto(rootSrv.origin + "/");
      assert.equal(await page.locator("html").evaluate(root => root.classList.contains("rl-boot-pending")), false);
      assert.ok(await page.locator("#rl-poster").isVisible());
      assert.ok(await page.locator(".rl-fallback").isVisible());
      await context.close();
    }
  });

  test("plays once per session on home and can be skipped", async () => {
    const { context, page, errors } = await openPage(browser, { boot: true, viewport: sceneViewport });
    await page.goto(rootSrv.origin + "/?rl-debug=perf");
    await page.locator("#rl-boot").locator("*").first().waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("rl-boot").childElementCount === 0, null, { timeout: 180000 });
    await waitLive(page);
    const start = await page.evaluate(() => ({ programs: window.__rlPerf().programs, frames: window.__rlPerf().frames.length }));
    await page.waitForFunction(frames => window.__rlPerf().frames.length >= frames + 12, start.frames);
    assert.equal(await page.evaluate(() => window.__rlPerf().programs), start.programs, "prepared low intro does not compile new programs after reveal");
    const cancelled = await page.evaluate(async () => {
      const config = JSON.parse(document.getElementById("rl-config").textContent);
      const { default: runBoot } = await import(config.bootURL);
      let release;
      let entered = false;
      const gate = new Promise(resolve => { release = resolve; });
      const host = document.getElementById("rl-boot");
      const handle = runBoot({ host, brand: config.brand, operator: config.operator, useLetteringArt: false, reducedMotion: false,
        onArrayEntry: () => { entered = true; return gate; } });
      handle.skip();
      await Promise.resolve();
      const held = host.childElementCount > 0;
      handle.cancel();
      await handle.done;
      release();
      return { entered, held, children: host.childElementCount };
    });
    assert.deepEqual(cancelled, { entered: true, held: true, children: 0 }, "cancel cleans up while an entry preparation gate remains pending");
    await page.reload();
    await page.locator(".rl-home").waitFor();
    await waitLive(page);
    assert.equal(await page.locator("#rl-boot > *").count(), 0, "not replayed in the same session");
    assert.deepEqual(errors, []);
    await context.close();
  });
});
