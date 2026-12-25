import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { projectPath } from "../scripts/runtime/paths.mjs";
import { buildSite, openPage, serve, startFixture } from "./harness.mjs";

let fixture;
before(async () => { fixture = await startFixture({ subpath: true }); });
after(() => fixture?.close());

async function visit(t, origin, mount = "/") {
  const { context, page, errors } = await openPage(fixture.browser);
  t.after(() => context.close());
  const requests = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/_search/")) requests.push(path);
  });
  await page.goto(origin + mount + "tags/");
  const config = JSON.parse(await page.locator("#rl-config").textContent());
  assert.deepEqual(requests, [], "the search client stays lazy");
  return { page, config, requests, errors };
}

for (const mount of ["/", "/blog/"]) {
  test(`native search at ${mount} finds English and Chinese hits and opens a fragment`, async t => {
    const { origin, directory } = mount === "/" ? fixture.server : fixture.sub;
    const meta = JSON.parse(await readFile(join(directory, "_search/meta.json"), "utf8"));
    assert.deepEqual(Object.keys(meta.facets).sort(), ["categories", "tags"]);
    const { page, config, requests, errors } = await visit(t, origin, mount);
    assert.ok(config.searchClientURL.startsWith(mount + "_search/"));
    assert.match(config.searchClientURL, /client\.min\.[a-f0-9]+\.js$/);
    await page.keyboard.press("/");
    const input = page.getByRole("searchbox");
    await input.fill("Hugo");
    await page.locator(`.rl-search-result[href="${mount}posts/hugo-template-data/"] strong mark`).waitFor();
    assert.ok(requests.includes(mount + "_search/meta.json"));
    assert.ok(requests.every(path => path.startsWith(mount + "_search/")));
    await input.press("ArrowDown");
    assert.ok(await page.locator(".rl-search-results a:visible").nth(1).evaluate(node => node.classList.contains("rl-active")));
    await input.press("ArrowUp");
    await input.fill("来源与致谢");
    const hit = page.locator(`.rl-search-match[href="${mount}about/#来源与致谢"]`);
    await hit.locator("strong mark").waitFor();
    assert.match(await page.locator(`.rl-search-result[href="${mount}about/"] strong`).textContent(), /关于这座档案馆/);
    assert.equal(await page.locator(`.rl-search-result[href="${mount}about/"] p`).count(), 0);
    assert.match(await hit.locator("p").textContent(), /RhineLabUI/);
    await input.press("ArrowDown");
    assert.ok(await hit.evaluate(node => node.classList.contains("rl-active")));
    await input.press("Enter");
    await page.waitForURL(url => url.pathname === mount + "about/" && decodeURIComponent(url.hash) === "#来源与致谢");
    await page.locator("#来源与致谢").waitFor();
    await input.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  });
}

test("the HUD has one localized search button across viewport sizes", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
  const home = page.locator('.rl-nav a[href="/"]');
  const archive = page.locator('.rl-nav a[href="/archives/"]');
  assert.equal((await home.textContent()).trim(), "首页");
  assert.equal((await archive.textContent()).trim(), "归档");
  assert.notEqual(await home.locator("path").getAttribute("d"), await archive.locator("path").getAttribute("d"));
  const button = page.locator('#rl-hud-top button[data-rl-action="search"]');
  assert.equal(await button.count(), 1);
  assert.equal(await page.locator('.rl-nav a[href^="/search"]').count(), 0);
  assert.equal(await button.getAttribute("aria-label"), "检索档案");
  assert.equal(await button.locator("svg").getAttribute("viewBox"), "0 0 24 24");
  assert.equal(await button.locator(".rl-tool-label").textContent(), "检索");
  assert.equal(await button.locator(".rl-tool-label + kbd").textContent(), "/");
  for (const width of [1440, 1100, 899, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const icon = await button.locator("svg").boundingBox();
    assert.ok(icon && icon.width === 16 && icon.height === 16 && icon.x + icon.width <= width);
    assert.equal(await button.locator(".rl-tool-label").isVisible(), width > 1100);
    assert.equal(await button.locator("kbd").isVisible(), width > 899);
  }
  await button.click();
  await page.locator(".rl-search-filters").waitFor();
  assert.ok(await page.getByRole("dialog").evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.deepEqual(errors, []);
});

test("modal facets support keyboard navigation, browsing and text search", async t => {
  const { page, config, requests, errors } = await visit(t, fixture.server.origin);
  await page.keyboard.press("/");
  const input = page.getByRole("searchbox");
  const tags = page.locator('.rl-search-filters select[name="tags"]');
  const categories = page.locator('.rl-search-filters select[name="categories"]');
  await tags.waitFor();
  assert.equal(await tags.getAttribute("aria-label"), "标签");
  assert.equal(await categories.getAttribute("aria-label"), "分类");
  await input.press("Tab");
  assert.ok(await tags.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await categories.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await page.locator('[data-rl-action="close-modal"]:focus').count());

  const results = page.locator(".rl-search-result");
  const paths = async () => new Set(await results.evaluateAll(links => links.map(link => link.pathname)));
  await categories.selectOption("数据工程");
  await results.first().waitFor();
  const postgres = "/posts/postgres-index-design/", buffers = "/notes/explain-buffers/";
  assert.deepEqual(await paths(), new Set([postgres, buffers, "/projects/migration-runner/"]));
  await tags.selectOption("性能");
  await results.first().waitFor();
  assert.deepEqual(await paths(), new Set([postgres, buffers]));
  const unfilteredCount = await results.count();
  assert.equal(unfilteredCount, 2);
  assert.equal(await page.locator(".rl-search-match").count(), 0);
  await input.fill("PostgreSQL");
  await results.locator("mark").first().waitFor();
  assert.equal(await results.count(), unfilteredCount);
  assert.deepEqual(await paths(), new Set([postgres, buffers]));
  await categories.selectOption("前端图形");
  await page.getByRole("status").filter({ hasText: config.i18n.noResults }).waitFor();
  await categories.selectOption("");
  await input.fill("");
  await page.locator('.rl-search-result[href="/notes/monotonic-clock/"]').waitFor();
  assert.ok(!(await paths()).has("/projects/migration-runner/"));
  await tags.selectOption("");
  await page.getByRole("status").filter({ hasText: config.i18n.searchPlaceholder }).waitFor();
  assert.equal(await results.count(), 0);
  assert.equal(requests.filter(path => path.endsWith("/meta.json")).length, 1);
  assert.deepEqual(errors, []);
});

test("search initialization can recover after reopening the modal", async t => {
  const { page, config, requests, errors } = await visit(t, fixture.server.origin);
  await page.route("**/_search/meta.json", route => route.fulfill({ json: { v: -1 } }), { times: 1 });
  await page.keyboard.press("/");
  await page.getByRole("status").filter({ hasText: config.i18n.searchError }).waitFor();
  assert.equal(await page.locator(".rl-search-filters").isVisible(), false);
  assert.equal(requests.filter(path => path.endsWith("/meta.json")).length, 1);
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox").waitFor({ state: "detached" });
  await page.keyboard.press("/");
  await page.getByRole("searchbox").fill("Hugo");
  await page.locator(".rl-search-result").first().waitFor();
  await page.locator('.rl-search-filters select[name="tags"]').selectOption("Hugo");
  await page.locator('.rl-search-result[href="/posts/hugo-template-data/"]').waitFor();
  assert.equal(requests.filter(path => path.endsWith("/meta.json")).length, 2);
  assert.deepEqual(errors, []);
});

test("site-level search disablement overrides the theme and leaves a status message", async t => {
  const work = await temporaryDirectory();
  const configFile = join(work.directory, "disabled.toml");
  const destination = join(work.directory, "site");
  let server;
  try {
    await writeFile(configFile, "[search]\nenable = false\n");
    buildSite("/", destination, { config: `${projectPath("exampleSite/hugo.toml")},${configFile}` });
    await assert.rejects(readFile(join(destination, "_search/meta.json")), { code: "ENOENT" });
    server = await serve(destination);
    const { page, config, requests, errors } = await visit(t, server.origin);
    assert.equal(config.searchClientURL, "");
    await page.keyboard.press("/");
    await page.getByRole("status").filter({ hasText: config.i18n.searchDisabled }).waitFor();
    assert.equal(await page.locator(".rl-search-filters").isVisible(), false);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally {
    await server?.close();
    await work.close();
  }
});

test("grouped matches expand in place on both search surfaces", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
  await page.keyboard.press("/");
  await page.getByRole("searchbox").fill("的");
  for (const surface of ["dialog", "page"]) {
    if (surface === "page") await page.goto(fixture.server.origin + "/search/?q=的");
    const group = page.locator(".rl-search-group:has(.rl-search-matches button)").first();
    const button = group.locator("button");
    await button.waitFor();
    const links = group.locator(".rl-search-match");
    const paths = await links.evaluateAll(nodes => nodes.map(node => node.href));
    assert.equal(paths.length, new Set(paths).size);
    assert.equal(await group.locator(".rl-search-match:visible").count(), 3);
    assert.equal(await button.textContent(), `+ ${paths.length - 3} 处匹配`);
    const parent = await group.locator(":scope > a").getAttribute("href");
    assert.ok(paths.every(path => path.startsWith(fixture.server.origin + parent + "#")));
    await button.click();
    assert.equal(await page.locator(`.rl-search-group:has(a[href="${parent}"]) .rl-search-match:visible`).count(), paths.length);
  }
  assert.deepEqual(errors, []);
});

test("search restores selected text, scroll and facets across close and reload, then clears", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
  const input = page.getByRole("searchbox");
  const panel = page.getByRole("dialog");
  await page.keyboard.press("/");
  await input.fill("的");
  await page.locator(".rl-search-match").first().waitFor();
  await panel.evaluate(node => node.scrollTop = 500);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.keyboard.press("/");
  await page.locator(".rl-search-match").first().waitFor();
  assert.equal(await panel.evaluate(node => node.scrollTop), 500);
  assert.deepEqual(await input.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 0, 1]);
  await input.fill("PostgreSQL");
  const tags = panel.locator("[name=tags]"), categories = panel.locator("[name=categories]");
  await tags.selectOption("性能");
  await categories.selectOption("数据工程");
  await page.reload();
  await page.locator('#rl-hud-top [data-rl-action="search"]').click();
  await page.locator(".rl-search-result").nth(1).waitFor();
  assert.deepEqual(await Promise.all([input.inputValue(), tags.inputValue(), categories.inputValue()]), ["PostgreSQL", "性能", "数据工程"]);
  await panel.locator(".rl-search-clear").click();
  assert.deepEqual(await Promise.all([input.inputValue(), tags.inputValue(), categories.inputValue()]), ["", "", ""]);
  assert.equal(await page.locator(".rl-search-result").count(), 0);
  assert.equal(await panel.locator(".rl-search-clear").isVisible(), false);
  assert.deepEqual(errors, []);
});

test("Back reopens a result origin once, Forward and saved or ordinary links do not", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
  const input = page.getByRole("searchbox");
  const settle = () => page.waitForFunction(() => !document.documentElement.classList.contains("rl-swapping") && !document.querySelector(".rl-terminal-modal"));
  await page.keyboard.press("/");
  await input.fill("来源与致谢");
  for (let i = 0; i < 2; i++) {
    await page.locator(".rl-search-match").first().click();
    await page.locator("#来源与致谢").waitFor();
    await settle();
    await page.goBack();
    await input.waitFor();
    assert.equal(await input.inputValue(), "来源与致谢");
    assert.ok(!await page.evaluate(() => history.state.rl.reopenSearch));
  }
  await page.keyboard.press("Escape");
  await settle();
  await page.goForward();
  await page.locator("#来源与致谢").waitFor();
  await settle();
  await page.goBack();
  await page.locator("#来源与致谢").waitFor({ state: "detached" });
  await settle();
  await page.locator('.rl-nav a[href="/about/"]').click();
  await page.locator("#来源与致谢").waitFor();
  await page.goBack();
  await page.locator("#来源与致谢").waitFor({ state: "detached" });
  await settle();
  await page.evaluate(() => {
    localStorage.setItem("rl-saved", JSON.stringify(["X-099"]));
    dispatchEvent(new StorageEvent("storage", { key: "rl-saved" }));
  });
  await page.locator('[data-rl-action="saved"]').first().click();
  await page.locator(".rl-search-result").click();
  await page.waitForURL("**/projects/archive-terminal/");
  await settle();
  await page.goBack();
  await page.waitForURL("**/tags/");
  await page.locator('.rl-nav a[href="/tags/"][aria-current]').waitFor();
  await settle();
  assert.deepEqual(errors, []);
});

test("same-page fragment results restore on Back and close on Forward", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
  await page.goto(fixture.server.origin + "/about/");
  await page.keyboard.press("/");
  await page.getByRole("searchbox").fill("来源与致谢");
  await page.locator(".rl-search-match").click();
  await page.waitForURL(url => !!url.hash);
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.goBack();
  await page.getByRole("searchbox").waitFor();
  await page.goForward();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});

test("Back after a full document navigation restores filtered search", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
  await page.keyboard.press("/");
  await page.getByRole("searchbox").fill("PostgreSQL");
  const category = page.locator(".rl-search-filters [name=categories]");
  await category.selectOption("数据工程");
  const link = page.locator('.rl-search-result[href="/posts/postgres-index-design/"]');
  await link.evaluate(node => node.setAttribute("data-rl-no-pjax", ""));
  await link.click();
  await page.waitForURL("**/posts/postgres-index-design/");
  await page.goBack();
  await link.waitFor();
  assert.equal(await category.inputValue(), "数据工程");
  assert.equal(await page.getByRole("searchbox").inputValue(), "PostgreSQL");
  assert.ok(!await page.evaluate(() => history.state.rl.reopenSearch));
  assert.deepEqual(errors, []);
});
