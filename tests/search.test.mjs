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
    assert.ok(await page.locator(".rl-search-result").nth(1).evaluate(node => node.classList.contains("rl-active")));
    await input.press("ArrowUp");
    await input.fill("来源与致谢");
    const hit = page.locator(`.rl-search-result[href="${mount}about/#来源与致谢"]`);
    await hit.locator("small mark").waitFor();
    assert.match(await hit.locator("strong").textContent(), /关于这座档案馆/);
    assert.match(await hit.locator("p").textContent(), /RhineLabUI/);
    await input.press("Enter");
    await page.waitForURL(url => url.pathname === mount + "about/" && decodeURIComponent(url.hash) === "#来源与致谢");
    await page.locator("#来源与致谢").waitFor();
    await input.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  });
}

test("the HUD has one localized search button across viewport sizes", async t => {
  const { page, errors } = await visit(t, fixture.server.origin);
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
  await input.fill("PostgreSQL");
  await results.locator("mark").first().waitFor();
  assert.ok(await results.count() < unfilteredCount);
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
