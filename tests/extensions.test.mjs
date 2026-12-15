import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { startFixture, openPage } from "./harness.mjs";

let fixture;
before(async () => { fixture = await startFixture(); });
after(() => fixture?.close());

async function article(t) {
  const { page, context, errors } = await openPage(fixture.browser);
  t.after(() => context.close());
  await page.addInitScript(() => localStorage.setItem("rl-settings", JSON.stringify({
    theme: "dark", motion: "reduced", fullEffects: "off",
  })));
  await page.goto(fixture.server.origin + "/posts/hugo-template-data/");
  assert.deepEqual(errors, []);
  return page;
}

test("late features mount once, clean up on abort and receive resolved theme changes", async t => {
  const page = await article(t);
  await page.evaluate(() => {
    window.events = [];
    const feature = {
      name: "test",
      match: ctx => ctx.root.id === "rl-swap" && ctx.url.href === location.href,
      mount(ctx) {
        events.push([ctx.revision, ctx.kind, ctx.theme]);
        ctx.signal.addEventListener("abort", () => events.push("aborted"));
        return () => events.push("disposed");
      },
      onThemeChange(theme) { events.push(theme); },
    };
    Rhine.registerFeature(feature);
    Rhine.registerFeature(feature);
    Rhine.registerFeature({
      name: "async", match: ctx => ctx.kind === "post",
      async mount(ctx) {
        await new Promise(resolve => { window.finish = resolve; });
        if (!ctx.signal.aborted) events.push("stale");
        return () => events.push("late cleanup");
      },
    });
    document.addEventListener("rl:themechange", e => events.push("event:" + e.detail.theme));
  });
  await page.click('[data-rl-action="settings"]');
  await page.selectOption('[name="theme"]', "light");
  await page.selectOption('select[name="motion"]', "reduced");
  await page.evaluate(() => {
    const pop = Rhine.pushOverlay(() => { events.push("viewer"); pop(); });
  });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("html.rl-modal-open [role=dialog]").count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("html.rl-modal-open").count(), 0);
  assert.match(page.url(), /hugo-template-data\/$/);
  await page.evaluate(() => Rhine.navigate("/about/"));
  await page.evaluate(() => finish());
  assert.deepEqual(await page.evaluate(() => events), [
    [1, "post", "dark"], "light", "event:light", "viewer", "aborted", "disposed", [2, "page", "light"], "late cleanup",
  ]);
});

test("PJAX ignores other modules, replaces page head, and matches reordered menu IDs", async t => {
  const page = await article(t);
  await page.evaluate(() => {
    window.shellMarker = true;
    document.querySelector(".rl-nav").prepend(document.querySelector(".rl-nav a:last-child"));
    document.head.insertAdjacentHTML("beforeend", '<meta name="robots" data-rl-page-head>');
  });
  await page.route("**/about/", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("</title>", '</title><script type="module" src="/other.js"></script>');
    await route.fulfill({ response, body });
  });
  assert.ok(await page.locator('meta[property="article:section"]').count());
  await page.evaluate(() => Rhine.navigate("/about/"));
  assert.equal(await page.evaluate(() => window.shellMarker), true);
  assert.equal(await page.locator('meta[name="robots"],meta[property^="article:"]').count(), 0);
  assert.match(await page.locator('link[rel="canonical"]').getAttribute("href"), /\/about\/$/);
  assert.equal(await page.locator(".rl-nav [aria-current]").getAttribute("href"), "/about/");
  assert.equal(await page.evaluate(() => {
    const id = history.state.rl.id;
    Rhine.updateQuery({ q: "中文", page: "2" });
    Rhine.updateQuery({ page: null });
    return history.state.rl.id === id && new URL(location.href).searchParams.get("q") === "中文" && !location.search.includes("page");
  }), true);
});

for (const change of ["lang", "shell"]) {
  test("PJAX reloads when target changes " + change, async t => {
    const page = await article(t);
    await page.route("**/about/", async route => {
      if (route.request().isNavigationRequest()) return route.continue();
      const response = await route.fetch();
      const html = await response.text();
      const body = change === "lang" ? html.replace(/<html([^>]*?)lang="[^"]+"/, '<html$1lang="en"')
        : html.replace(/(id="rl-shell"[^>]*src=")[^"]+"/, '$1/new.js"');
      await route.fulfill({ response, body });
    });
    await page.evaluate(() => { window.shellMarker = true; void Rhine.navigate("/about/"); });
    await page.waitForURL("**/about/");
    assert.equal(await page.evaluate(() => window.shellMarker), undefined);
  });
}

test("resources share promises and retry failed scripts, styles and module imports", async t => {
  const page = await article(t);
  const requests = new Map();
  await page.route("**/probe-*", async route => {
    const path = new URL(route.request().url()).pathname;
    const count = (requests.get(path) ?? 0) + 1;
    requests.set(path, count);
    if (count === 1) return route.fulfill({ status: 503 });
    const css = path.endsWith(".css");
    await route.fulfill({ contentType: css ? "text/css" : "text/javascript",
      body: css ? ":root { --probe: ok }" : path.endsWith(".mjs") ? "export default 42" : "window.loaded = true" });
  });
  const result = await page.evaluate(async () => {
    for (const [load, path] of [[Rhine.loadScript, "/probe-a.js"], [Rhine.loadStyle, "/probe-b.css"], [Rhine.loadModule, "/probe-c.mjs"]]) {
      const request = load(path);
      if (request !== load(location.origin + path)) throw Error("duplicate request");
      if (await request.then(() => true, () => false)) throw Error("expected rejection");
      await load(path, { crossOrigin: "anonymous" });
      await load(path);
    }
    return [window.loaded, getComputedStyle(document.documentElement).getPropertyValue("--probe").trim(),
      (await Rhine.loadModule("/probe-c.mjs")).default, document.querySelector('script[src$="/probe-a.js"]').crossOrigin];
  });
  assert.deepEqual(result, [true, "ok", 42, "anonymous"]);
  assert.deepEqual([...requests.values()], [2, 2, 2]);
});
