import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { projectPath } from "../scripts/runtime/paths.mjs";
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
  const work = await temporaryDirectory();
  t.after(() => work.close());
  const source = join(work.directory, "source");
  const destination = join(work.directory, "site");
  await cp(projectPath("exampleSite/content"), join(source, "content"), { recursive: true });
  const config = await readFile(projectPath("exampleSite/hugo.toml"), "utf8");
  await writeFile(join(source, "hugo.toml"), config.replace("pagerSize = 12", "pagerSize = 2")
    .replace("[params.rhine]", '[params.rhine]\n  columns = "categories"'));
  await writeFile(join(source, "content/posts/two-categories.md"), `---
title: Two categories
date: 2026-06-01
categories: [Alpha, Beta]
tags: [Hugo]
slug: custom-slug
---
[See also](/posts/hugo-template-data.md?key=value&foo=bar#intro)`);
  buildSite("/blog/", destination, { source });
  const html = path => readFile(join(destination, path, "index.html"), "utf8");
  const url = "/blog/posts/custom-slug/";
  const { records } = JSON.parse(await readFile(join(destination, "archive.json"), "utf8"));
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
    assert.equal(urls[0], url);
    if (path === "tags/hugo") {
      assert.equal(totalPages, 2);
      assert.equal(urls.length, Number(first.match(/<p>(\d+) 份档案<\/p>/)[1]));
    }
  }
});
