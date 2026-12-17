import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { buildTocSites } from "../scripts/runtime/toc.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { launch } from "./harness.mjs";

const ids = ["alpha", "skip-detail", "middle", "leaf", "beta", "again"];
// A skipped level keeps its 0, like CSS counters over Hugo's placeholder items: h2 → h4 is 1.0.1.
const numbers = ["1.", "1.0.1.", "1.1.", "1.1.1.", "2.", "2.0.1."];
const sites = {};
let work, browser;

before(async () => {
  work = await temporaryDirectory();
  await buildTocSites(work.directory, sites);
  browser = await launch();
});
after(async () => {
  try { await browser?.close(); }
  finally {
    await Promise.all(Object.values(sites).map(site => site.close()));
    await work?.close();
  }
});

async function open(site, slug = "default", js = false, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ javaScriptEnabled: js, viewport });
  if (js) await context.addInitScript(() => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", motion: "reduced" }));
  });
  const page = await context.newPage();
  await page.goto(`${sites[site].origin}/posts/toc-fixtures/${slug}/`);
  return { context, page };
}

async function numbering(page) {
  return page.evaluate(() => ({
    toc: [...document.querySelectorAll(".rl-toc a")].map(link => ({
      id: decodeURIComponent(link.hash.slice(1)), number: link.querySelector(".rl-toc-number")?.textContent ?? "",
    })),
    headings: [...document.querySelectorAll(".rl-heading-number")].map(span => ({ id: span.parentElement.id, number: span.textContent })),
  }));
}

test("TOC numbers default on while prose headings, IDs and anchors stay unchanged", async () => {
  const { context, page } = await open("baseline");
  try {
    assert.deepEqual(await numbering(page), { toc: ids.map((id, i) => ({ id, number: numbers[i] })), headings: [] });
    const baseline = await page.locator(".rl-prose").innerHTML();
    const off = await readFile(join(sites["numbered-ul"].destination, "posts/toc-fixtures/force-off/index.html"), "utf8");
    assert.equal(off.match(/<div class="rl-prose">([\s\S]*?)<\/div>/)[1], baseline);
    assert.equal(await page.locator("#skip-detail").getAttribute("class"), "toc-fixture");
    assert.equal(await page.locator("#skip-detail .rl-anchor").getAttribute("href"), "#skip-detail");
    assert.match(await page.locator("#skip-detail .rl-anchor").getAttribute("aria-label"), /Skipped detail$/);
  } finally { await context.close(); }
});

test("tocNumbered false removes numbers from both tabs and nested links", async () => {
  const { context, page } = await open("baseline", "force-off", true);
  try {
    await page.locator(".rl-toc-strip").waitFor();
    assert.equal(await page.locator(".rl-toc-strip a").count(), 2);
    assert.equal(await page.locator(".rl-toc-panel a").count(), 4);
    assert.equal(await page.locator(".rl-toc-number").count(), 0);
  } finally { await context.close(); }
});

test("skipped levels keep a zero and numbering matches headings without JavaScript for ul and ol", async () => {
  for (const site of ["numbered-ul", "numbered-ol"]) {
    const { context, page } = await open(site);
    try {
      const expected = ids.map((id, i) => ({ id, number: numbers[i] }));
      assert.deepEqual(await numbering(page), { toc: expected, headings: expected });
      assert.equal(await page.locator("#outside .rl-heading-number,#outside-top .rl-heading-number").count(), 0);
      assert.equal(await page.locator(".rl-toc li:not(:has(> a)) > .rl-toc-number").count(), 0);
      assert.equal(await page.locator(".rl-heading-number[aria-hidden=true]").count(), ids.length);
      assert.equal(await page.locator(".rl-toc-number[aria-hidden]").count(), 0);
      assert.equal(await page.locator(".rl-toc-number").first().evaluate(e => getComputedStyle(e).userSelect), "none");
      assert.equal(await page.locator(".rl-toc nav > :first-child").evaluate(e => getComputedStyle(e).listStyleType), "none");
      assert.equal(await page.locator(".rl-toc ol").count() > 0, site === "numbered-ol");
      for (const id of ids) {
        assert.equal(await page.locator(`#${id} .rl-anchor`).getAttribute("href"), `#${id}`);
        assert.doesNotMatch(await page.locator(`#${id} .rl-anchor`).getAttribute("aria-label"), /\d+\./);
      }
      await page.goto(`${sites[site].origin}/posts/toc-fixtures/leading-skip/`);
      assert.deepEqual((await numbering(page)).headings.map(h => h.number), ["0.0.1.", "1.", "1.0.1.", "2."]);
      await page.goto(`${sites[site].origin}/posts/toc-fixtures/escaped/`);
      assert.deepEqual(await numbering(page), {
        toc: [{ id: "中文", number: "1." }, { id: "a&b", number: "1.0.1." }],
        headings: [{ id: "中文", number: "1." }, { id: "a&b", number: "1.0.1." }],
      });
    } finally { await context.close(); }
  }
});

test("front matter overrides site booleans in both directions and hidden TOCs retain heading numbers", async () => {
  for (const site of ["baseline", "numbered-ul", "disabled"]) {
    const { context, page } = await open(site, "force-on");
    try {
      assert.deepEqual((await numbering(page)).toc.map(h => h.number), numbers);
      assert.deepEqual((await numbering(page)).headings.map(h => h.number), numbers);
      await page.goto(`${sites[site].origin}/posts/toc-fixtures/force-off/`);
      assert.equal(await page.locator(".rl-toc").count(), 1);
      assert.equal(await page.locator(".rl-toc-number,.rl-heading-number").count(), 0);
      assert.equal(await page.locator(".rl-toc nav > :first-child").evaluate(e => getComputedStyle(e).listStyleType), "none");
      await page.goto(`${sites[site].origin}/posts/toc-fixtures/hidden/`);
      assert.equal(await page.locator(".rl-toc,.rl-reader--has-toc").count(), 0);
      assert.deepEqual((await numbering(page)).headings.map(h => h.number), numbers);
      await page.goto(`${sites[site].origin}/posts/toc-fixtures/default/`);
      assert.equal(await page.locator(".rl-toc").count(), site === "disabled" ? 0 : 1);
    } finally { await context.close(); }
  }
});

test("empty and entirely out-of-range headings never render a TOC", async () => {
  const { context, page } = await open("numbered-ul", "outside-only");
  try {
    for (const slug of ["outside-only", "no-headings"]) {
      await page.goto(`${sites["numbered-ul"].origin}/posts/toc-fixtures/${slug}/`);
      assert.equal(await page.locator(".rl-toc,.rl-reader--has-toc,.rl-heading-number").count(), 0);
    }
  } finally { await context.close(); }
});

test("numbering never leaks into search text or RSS summaries", async () => {
  const baseline = JSON.parse(await readFile(join(sites.baseline.destination, "_search", "meta.json"), "utf8"));
  const numbered = JSON.parse(await readFile(join(sites["numbered-ul"].destination, "_search", "meta.json"), "utf8"));
  assert.deepEqual(numbered, baseline);
  for (const site of Object.values(sites)) {
    const rss = await readFile(join(site.destination, "index.xml"), "utf8");
    assert.doesNotMatch(rss, /rl-heading-number|rl-toc-number|1\.2\.1\./);
  }
});

test("PJAX preserves server numbering and scroll-highlighting", async () => {
  const { context, page } = await open("numbered-ul", "force-off", true);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    await page.locator("html.js").waitFor();
    const header = await page.locator("#rl-hud-top").elementHandle();
    const next = page.locator('.rl-prose a[href="/posts/toc-fixtures/default/"]');
    assert.equal(await next.count(), 1, "fixture exposes a real PJAX navigation link");
    await next.click();
    await page.waitForURL("**/posts/toc-fixtures/default/");
    await page.locator(".rl-heading-number").first().waitFor();
    assert.equal(await header.evaluate(e => e === document.querySelector("#rl-hud-top")), true);
    assert.deepEqual((await numbering(page)).headings.map(h => h.number), numbers);
    await page.locator(".rl-toc-strip").waitFor();
    await page.locator(".rl-toc-indicator").waitFor();
    assert.equal(await page.locator(".rl-toc-strip a[data-active]").count(), 1);
    for (const id of ["alpha", "middle", "beta"]) {
      await page.locator(`#${id}`).evaluate(e => e.scrollIntoView({ block: "start", behavior: "instant" }));
      await page.waitForFunction(id => document.querySelector(`.rl-toc a[href="#${id}"]`)?.getAttribute("aria-current") === "location", id);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
