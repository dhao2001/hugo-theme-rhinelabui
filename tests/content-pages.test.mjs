import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, startFixture } from "./harness.mjs";
import { featurePage, featureSite } from "./feature-site.mjs";

async function contentSite(t) {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config.replace("pagerSize = 12", "pagerSize = 1"));
  await site.put("content/archives.md", "---\ntitle: Archives\nlayout: archives\n---\n");
  await site.put("content/search.md", "---\ntitle: Search\nlayout: search\n---\n");
  await site.put("content/friends.md", `---
title: Friends
links:
  - title: First
    website: https://example.org/
    description: Science news
    category: Research
    image: icons/star.svg
  - title: Second
    website: https://example.net/
---
`);
  await site.put("static/cover.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await site.put("static/icons/star.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
  for (let i = 1; i <= 12; i++) {
    await site.put(`content/posts/entry${i}.md`, `---
title: ${i <= 3 ? "Optics" : "Physics"} Entry ${i}
date: ${i <= 6 ? 2023 : 2024}-01-${String(i).padStart(2, "0")}
tags: [${i <= 2 ? "laser" : "camera"}]
categories: [${i === 1 ? "research" : "news"}]
image: cover.svg
${i === 11 ? "related: false" : ""}
---
Paper about spectroscopy.
`);
  }
  return site;
}

test("archives, friend icons, related records and pagination use subpath URLs", async t => {
  const site = await contentSite(t);
  site.build();
  const main = async path => (await site.read(path)).match(/<main.*?<\/main>/s)[0];
  const archive = await main("archives/index.html");
  assert.match(archive, /id="2024".*id="2023"/s);
  assert.equal(archive.match(/class="rl-record"/g)?.length, 12);
  assert.doesNotMatch(archive, /<img|\/blog\/friends\//);
  const friends = await main("friends/index.html");
  assert.match(friends, /class="rl-links/);
  assert.match(friends, /Science news/);
  assert.match(friends, /Research/);
  assert.match(friends, /href="https:\/\/example.net\/"/);
  assert.match(friends, /src="\/blog\/icons\/star.svg"/);
  assert.equal(friends.match(/<img/g)?.length, 1);
  const post = await main("posts/entry12/index.html");
  assert.match(post, /class="rl-related.*href="\/blog\/posts\/entry\d+\//s);
  assert.equal(post.match(/<img/g)?.length, 1, "only the article cover");
  assert.doesNotMatch(await site.read("posts/entry11/index.html"), /class="rl-related/);
  const middle = await site.read("posts/page/6/index.html");
  const pagination = middle.match(/<nav class="rl-pagination".*?<\/nav>/s)?.[0];
  assert.match(pagination, /href="\/blog\/posts\/"/);
  for (const n of [5, 7, 12]) assert.ok(pagination.includes(`href="/blog/posts/page/${n}/"`));
  assert.match(pagination, /aria-current="page"/);
  assert.match(pagination, /…|&hellip;/);
  assert.doesNotMatch(pagination, /page\/2\//);
});

test("standalone search preserves history, applies both facets and opens results via PJAX", async t => {
  const { page, base, errors } = await featurePage(t, await contentSite(t));
  await page.goto(base + "friends/");
  await page.evaluate(url => Rhine.navigate(url), base + "search/?q=Optics");
  const search = page.locator(".rl-search-page");
  const input = search.locator("input[type=search]");
  assert.equal(await input.inputValue(), "Optics");
  const results = search.locator(".rl-record");
  await results.nth(2).waitFor();
  const id = await page.evaluate(() => history.state.rl.id);
  await input.fill("spectroscopy");
  await results.nth(11).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("q"), "spectroscopy");
  assert.equal(await page.evaluate(() => history.state.rl.id), id);
  await search.locator("select[name=tags]").selectOption("laser");
  await results.nth(1).waitFor();
  assert.equal(await results.count(), 2);
  await search.locator("select[name=categories]").selectOption("news");
  await results.first().waitFor();
  assert.equal(await results.count(), 1);
  assert.equal(await search.locator("img").count(), 0);
  await page.evaluate(() => { window.marker = true; });
  await results.first().click();
  await page.waitForURL(base + "posts/entry2/");
  assert.equal(await page.evaluate(() => window.marker), true);
  assert.deepEqual(errors, []);
});

test("404 keeps a home link and opens the search modal", async t => {
  const { page, base } = await featurePage(t, await contentSite(t));
  await page.goto(base + "missing/");
  assert.equal(await page.locator('.rl-not-found a[href="/blog/"]').count(), 1);
  await page.locator('.rl-not-found button[data-rl-action="search"]').click();
  await page.getByRole("searchbox").waitFor();
});

test("archive filters scope months, count records and survive article navigation on mobile", async t => {
  const fixture = await startFixture();
  t.after(() => fixture.close());
  const { page, errors } = await openPage(fixture.browser, { viewport: { width: 375, height: 812 } });
  await page.goto(fixture.server.origin + "/archives/?other=keep");
  const bar = page.locator(".rl-archive-filters");
  const year = bar.locator("[name=year]"), month = bar.locator("[name=month]"), category = bar.locator("[name=category]");
  const rows = page.locator("li[data-year]:visible");
  const badges = page.locator(".rl-group-head:visible span");
  const reset = bar.locator("button");
  const initial = await badges.allTextContents();
  assert.equal(await reset.isVisible(), false);
  assert.deepEqual(await year.locator("option").allTextContents(), ["全部年份", "2026 (8)", "2025 (11)"]);
  await month.selectOption("07");
  assert.equal(await rows.count(), 2);
  await year.selectOption("2026");
  assert.equal(await month.inputValue(), "");
  assert.equal(await month.locator('[value="07"]').count(), 0);
  assert.equal(await rows.count(), 8);
  await month.selectOption("03");
  await category.selectOption("数据工程");
  assert.equal(await rows.count(), 0);
  assert.equal(await badges.count(), 0);
  assert.ok(await page.locator(".rl-archives > .rl-empty").isVisible());
  assert.match(await bar.locator("[role=status]").textContent(), /^0 \/ 19/);
  await category.selectOption("系统工程");
  assert.equal(await rows.count(), 1);
  assert.deepEqual(await badges.allTextContents(), ["1 份档案"]);
  assert.ok(await bar.evaluate(node => node.scrollWidth <= node.clientWidth && document.documentElement.scrollWidth <= innerWidth));
  const url = new URL(page.url());
  assert.deepEqual(Object.fromEntries(url.searchParams), { other: "keep", year: "2026", month: "03", category: "系统工程" });
  await rows.locator("a").click();
  await bar.waitFor({ state: "detached" });
  await page.goBack();
  await bar.waitFor();
  assert.equal(page.url(), url.href);
  assert.deepEqual(await Promise.all([year.inputValue(), month.inputValue(), category.inputValue()]), ["2026", "03", "系统工程"]);
  assert.equal(await rows.count(), 1);
  await reset.click();
  assert.equal(new URL(page.url()).search, "?other=keep");
  assert.deepEqual(await badges.allTextContents(), initial);
  assert.equal(await rows.count(), 19);
  await category.selectOption("数据工程");
  assert.equal(await rows.count(), 3);
  assert.deepEqual(errors, []);
});
