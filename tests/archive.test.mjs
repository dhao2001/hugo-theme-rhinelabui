import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { featureSite } from "./feature-site.mjs";
import { buildSite } from "./harness.mjs";

const links = html => [...html.matchAll(/<a class="rl-record" href="([^"]+)"/g)].map(match => match[1]);

test("tag lists include standalone documents alongside numbered articles", async t => {
  const work = await temporaryDirectory();
  t.after(() => work.close());
  buildSite("/", work.directory);
  const html = await readFile(join(work.directory, "tags/hugo/index.html"), "utf8");
  assert.equal(links(html).length, Number(html.match(/<p>(\d+) 份档案<\/p>/)[1]));
  assert.match(html, /href="\/about\/" data-rl-id="DOC">[\s\S]*ABOUT THIS ARCHIVE[\s\S]*OPEN/);
  assert.match(html, /href="\/projects\/archive-terminal\/" data-rl-id="X-099"/);
});

test("multi-category archives keep their columns but paginated lists use each page once", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config.replace("pagerSize = 12", "pagerSize = 2") +
    '\n[params.rhine]\n  columns = "categories"\n');
  // Keep pagination and the newest item independent of additions to the demo.
  for (const path of ["posts/hugo-template-data", "projects/archive", "about"]) {
    await site.put(`content/${path}.md`, `---\ntitle: ${path}\ndate: 2025-01-01\ncategories: [Alpha]\ntags: [Hugo]\n---\nText`);
  }
  for (const slug of ["first", "second", "third"]) {
    await site.put(`content/posts/${slug}.md`, `---\ntitle: ${slug}\ndate: 2025-01-01\ncategories: [Beta]\n---\nText`);
  }
  await site.put("content/posts/two-categories.md", `---
title: Two categories
date: 2026-06-01
categories: [Alpha, Beta]
tags: [Hugo]
slug: custom-slug
---
[See also](/posts/hugo-template-data.md?key=value&foo=bar#intro)`);
  site.build("/blog/");
  const html = path => site.read(join(path, "index.html"));
  const url = "/blog/posts/custom-slug/";
  const { records } = JSON.parse(await site.read("archive.json"));
  assert.deepEqual(records.filter(record => record.url === url).map(record => record.path),
    ["/posts/two-categories", "/posts/two-categories"]);
  assert.equal(links(await html("")).filter(href => href === url).length, 2);
  assert.match(await html("posts/custom-slug"), /href="\/blog\/posts\/hugo-template-data\/\?key=value&amp;foo=bar#intro"/);
  for (const path of ["tags/hugo", "posts"]) {
    const first = await html(path);
    const totalPages = Number(first.match(/<span>1 \/ (\d+)<\/span>/)[1]);
    const urls = links(first);
    for (let i = 2; i <= totalPages; i++) urls.push(...links(await html(path + "/page/" + i)));
    assert.equal(new Set(urls).size, urls.length);
    assert.equal(urls.length, path === "tags/hugo" ? 4 : 5);
    assert.equal(urls[0], url);
    assert.equal(totalPages, path === "tags/hugo" ? 2 : 3);
    if (path === "tags/hugo") {
      assert.equal(urls.length, Number(first.match(/<p>(\d+) 份档案<\/p>/)[1]));
    }
  }
});
