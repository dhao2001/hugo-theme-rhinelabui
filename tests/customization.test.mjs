import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { projectPath } from "../scripts/runtime/paths.mjs";
import { buildSite } from "./harness.mjs";

const base = "https://example.org/blog/";
const alerts = { note: "info", tip: "tip", important: "important", warning: "warn", caution: "danger" };

test("site overrides extend the HUD, assets, article and page metadata under a base path", async t => {
  const work = await temporaryDirectory();
  t.after(() => work.close());
  const source = join(work.directory, "source");
  const dest = join(work.directory, "public");
  async function put(name, content) {
    const file = join(source, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  const read = name => readFile(join(dest, name), "utf8");
  const config = await readFile(projectPath("exampleSite/hugo.toml"), "utf8");
  await put("hugo.toml", config);
  await put("content/posts/plain.md", "---\ntitle: Plain\ndate: 2024-01-01\n---\n## Heading\n");
  buildSite(base, dest, { source });
  const plain = await read("posts/plain/index.html");
  assert.doesNotMatch(plain, /rl-article-footer|rl-footer-info|custom.min.js/);
  assert.match(plain, /class="rl-anchor"/);
  assert.match(plain, /分钟阅读/);
  assert.match(plain, /\d+ 字<\/span>/);

  await put("hugo.toml", `copyright = "Site copyright"
${config}
[params.rhine.footer]
  showClock = false
  since = 2020
  customText = "<custom>"
  links = [{name = "备案", url = "https://example.net/"}, {name = "Legal", url = "legal/"}]
[params.rhine.icons]
  favicon = "brand.svg"
  appleTouch = "/touch.png"
[params.rhine.article]
  readingTime = false
  headingAnchor = false
  footerText = "Footer note"
[params.rhine.article.license]
  enabled = true
  default = "Default license"
`);
  await put("layouts/_partials/rhine/extend/head.html", '<meta name="slot-head" content="test">');
  for (const slot of ["footer", "article-before", "article-after"]) {
    await put(`layouts/_partials/rhine/extend/${slot}.html`, `<span hidden>slot-${slot}</span>`);
  }
  await put("assets/rhine/css/custom.css", ".site-override { color: red; }");
  await put("assets/rhine/js/custom.js", "window.customLoaded = true;");
  await put("assets/brand.svg", "<svg/>");
  await put("static/touch.png", "placeholder");
  await put("content/posts/sample/art.svg", "<svg/>");
  await put("content/posts/sample/index.md", `---
title: Sample
date: 2024-01-02
lastmod: 2024-01-03
tags: [Sample]
categories: [Alpha, Beta]
license: Custom license
readingTime: true
wordCount: false
headingAnchor: true
canonicalUrl: https://canonical.example.org/example/
image: art.svg
---
## Heading

> Ordinary

${Object.keys(alerts).map(key => `> [!${key.toUpperCase()}]\n> Body`).join("\n\n")}

{{< quote author="Author" source="Source" url="https://example.com/" >}}
**Quote content**
{{< /quote >}}
`);
  await put("content/posts/hidden.md", "---\ntitle: Hidden\nlicense: false\nimage: brand.svg\n---\n## Heading");
  await put("content/posts/remote.md", "---\ntitle: Remote\nimage: https://example.org/image.png\n---\n");
  buildSite(base, dest, { source });
  const html = await read("posts/sample/index.html");
  assert.match(html, /id="rl-shell"[\s\S]*<script type="module" src="\/blog\/rhine\/js\/custom\.min\.\w+\.js" integrity="sha256-[^"]+"[\s\S]*slot-head/);
  const css = html.match(/href="\/blog\/(rhine\/css\/rhine[^"]+\.css)" integrity="sha256-/)[1];
  assert.match(await read(css), /\.site-override\{color:red\}\s*$/);
  assert.match(html, /slot-article-before[\s\S]*rl-prose[\s\S]*Custom license[\s\S]*Footer note[\s\S]*slot-article-after[\s\S]*rl-pager[\s\S]*rl-hud-bottom[\s\S]*slot-footer/);
  assert.match(html, /2020–\d{4} Site copyright/);
  assert.doesNotMatch(html, /class="rl-clock"|\d+ 字<\/span>/);
  assert.match(html, /&lt;custom&gt;/);
  assert.match(html, /href="https:\/\/example.net\/" target="_blank" rel="noopener">备案/);
  assert.match(html, /href="\/blog\/legal\/">Legal/);
  assert.match(html, /rel="icon" href="\/blog\/brand.svg"/);
  assert.match(html, /rel="apple-touch-icon" href="\/blog\/touch.png"/);
  assert.equal(await read("brand.svg"), "<svg/>");
  assert.match(html, /分钟阅读/);
  assert.match(html, /class="rl-anchor"/);
  assert.match(html, /class="rl-categories".*Alpha.*Beta/);
  assert.match(html, /rel="canonical" href="https:\/\/canonical.example.org\/example\/"/);
  for (const [key, value] of Object.entries({
    "article:published_time": "2024-01-02", "article:modified_time": "2024-01-03",
    "article:tag": "Sample", "article:section": "Posts", "og:locale": "zh_CN",
    "og:image": base + "posts/sample/art.svg", "twitter:image": base + "posts/sample/art.svg",
    "twitter:card": "summary_large_image",
  })) assert.ok(html.includes(`="${key}" content="${value}`), key);
  assert.match(html, /<blockquote><p>Ordinary<\/p>/);
  for (const style of Object.values(alerts)) assert.ok(html.includes("rl-notice--" + style), style);
  assert.match(html, /rl-quote[\s\S]*<strong>Quote content<\/strong>[\s\S]*Author[\s\S]*href="https:\/\/example.com\/">Source/);
  const hidden = await read("posts/hidden/index.html");
  assert.doesNotMatch(hidden, /rl-license|class="rl-anchor"|分钟阅读/);
  assert.ok(hidden.includes(`property="og:image" content="${base}brand.svg"`));
  const remote = await read("posts/remote/index.html");
  assert.match(remote, /Default license/);
  assert.ok(remote.includes('property="og:image" content="https://example.org/image.png"'));
});

test("theme search defaults and the optional external manifest work without site configuration", async t => {
  const work = await temporaryDirectory();
  t.after(() => work.close());
  const source = join(work.directory, "source");
  const dest = join(work.directory, "public");
  const hooks = join(source, "layouts/_partials/rhine/extend");
  await mkdir(hooks, { recursive: true });
  await mkdir(join(source, "content/posts"), { recursive: true });
  await writeFile(join(source, "hugo.toml"), 'title = "Theme defaults"\n[outputs]\nhome = ["HTML", "ArchiveIndex"]\n');
  await writeFile(join(source, "content/posts/probe.md"), "---\ntitle: Probe\n---\n## Section\n\nText");
  await writeFile(join(hooks, "head.html"), '{{ $lib := partial "rhine/external.html" "probe" }}<meta name="probe" content="{{ $lib.version | default "missing" }}">');
  buildSite(base, dest, { source });
  const meta = JSON.parse(await readFile(join(dest, "_search/meta.json"), "utf8"));
  assert.ok(meta.lens.length > meta.pages.length);
  assert.match(await readFile(join(dest, "index.html"), "utf8"), /name="probe" content="missing"/);
  await mkdir(join(source, "data/rhine"), { recursive: true });
  await writeFile(join(source, "data/rhine/external.toml"), '[probe]\nversion = "1.2.3"\n');
  buildSite(base, dest, { source });
  assert.match(await readFile(join(dest, "index.html"), "utf8"), /name="probe" content="1.2.3"/);
});
