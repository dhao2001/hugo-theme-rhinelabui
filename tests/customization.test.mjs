import assert from "node:assert/strict";
import { test } from "node:test";
import { featureSite } from "./feature-site.mjs";

const base = "https://example.org/blog/";
const alerts = { note: "info", tip: "tip", important: "important", warning: "warn", caution: "danger" };

test("site overrides extend the HUD, assets, article and page metadata under a base path", async t => {
  const { put, read, build, config } = await featureSite(t);
  await put("content/posts/plain.md", "---\ntitle: Plain\ndate: 2024-01-01\n---\n## Heading\n");
  build(base);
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
  customText = " **custom** "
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
  build(base);
  const html = await read("posts/sample/index.html");
  assert.match(html, /id="rl-shell"[\s\S]*<script type="module" src="\/blog\/rhine\/js\/custom\.min\.\w+\.js" integrity="sha256-[^"]+"[\s\S]*slot-head/);
  const css = html.match(/href="\/blog\/(rhine\/css\/rhine[^"]+\.css)" integrity="sha256-/)[1];
  assert.match(await read(css), /\.site-override\{color:red\}\s*$/);
  assert.match(html, /slot-article-before[\s\S]*rl-prose[\s\S]*Custom license[\s\S]*Footer note[\s\S]*slot-article-after[\s\S]*rl-pager[\s\S]*rl-hud-bottom[\s\S]*slot-footer/);
  assert.match(html, /2020–\d{4} Site copyright/);
  assert.doesNotMatch(html, /class="rl-clock"|\d+ 字<\/span>/);
  assert.match(html, /<strong>custom<\/strong>/);
  assert.match(html, /href="https:\/\/example.net\/" target="_blank" rel="noopener"><span>备案<\/span>/);
  assert.match(html, /href="\/blog\/legal\/"><span>Legal<\/span>/);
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
  const { put, read, build } = await featureSite(t, 'title = "Theme defaults"\n[outputs]\nhome = ["HTML", "ArchiveIndex"]\n');
  await put("content/posts/probe.md", "---\ntitle: Probe\n---\n## Section\n\nText");
  await put("layouts/_partials/rhine/extend/head.html", '{{ $lib := partial "rhine/external.html" "probe" }}<meta name="probe" content="{{ $lib.version | default "missing" }}">');
  build(base);
  const meta = JSON.parse(await read("_search/meta.json"));
  assert.ok(meta.lens.length > meta.pages.length);
  assert.match(await read("index.html"), /name="probe" content="missing"/);
  await put("data/rhine/external.toml", '[probe]\nversion = "1.2.3"\n');
  build(base);
  assert.match(await read("index.html"), /name="probe" content="1.2.3"/);
});

test("article licenses respect page overrides and render inline links under a base path", async t => {
  const { put, read, build, config } = await featureSite(t);
  for (const [slug, license] of Object.entries({
    inherited: "", on: "license: true", off: "license: false", blank: 'license: "   "',
    custom: 'license: "[Custom](/posts/on/)"',
  })) {
    await put(`content/posts/${slug}.md`, `---\ntitle: ${slug}\n${license}\n---\nText`);
  }
  const footer = async slug => (await read(`posts/${slug}/index.html`)).match(/<p class="rl-license">.*?<\/p>/s)?.[0];
  for (const enabled of [true, false]) {
    await put("hugo.toml", `${config}
[params.rhine.article.license]
  enabled = ${enabled}
  default = "  [Terms](https://example.net/) and [Details](/posts/off/)  "
`);
    build(base);
    const standard = await footer("on");
    assert.match(standard, /<\/strong> <a href="https:\/\/example.net\/" target="_blank" rel="noopener">Terms<\/a> and <a href="\/blog\/posts\/off\/">Details<\/a><\/p>/);
    assert.equal(await footer("inherited"), enabled ? standard : undefined);
    assert.equal(await footer("off"), undefined);
    assert.equal(await footer("blank"), undefined);
    assert.match(await footer("custom"), /<\/strong> <a href="\/blog\/posts\/on\/">Custom<\/a><\/p>/);
  }
});

test("only above opts into the upper site-info row", async t => {
  const { put, read, build, config } = await featureSite(t);
  for (const value of [undefined, "below", "", "unknown", "above"]) {
    if (value !== undefined) await put("hugo.toml", config + `\n[params.rhine.footer]\ninfoRow = "${value}"\n`);
    build(base);
    const footer = (await read("index.html")).match(/<footer id="rl-hud-bottom"[^>]*>/)[0];
    assert.equal(footer.includes('data-rl-info-row="above"'), value === "above");
  }
});

test("site footer extensions, inline Markdown and badge URLs work under a subpath", async t => {
  const { put, read, build, config } = await featureSite(t);
  await put("content/posts/test.md", "---\ntitle: Test\ntags: [demo]\n---\nBody");
  for (const layout of ["archives", "search", "page"]) {
    await put(`content/${layout}.md`, `---\ntitle: Test\nlayout: ${layout}\n---`);
  }
  await put("hugo.toml", config + `
[params.rhine.footer]
  hudText = " "
  customText = " "
  showPoweredBy = false
  showSession = false
`);
  build(base);
  assert.doesNotMatch(await read("index.html"), /rl-(site-footer|footer-info|hud-text|powered|session)/);
  await put("layouts/_partials/rhine/extend/site-footer.html", "<b>Visible slot</b>");
  build(base);
  assert.match(await read("index.html"), /rl-fallback.*rl-site-footer">\s*<div class="rl-site-footer-extra"><b>Visible slot/s);
  await put("assets/badge.svg", "<svg/>");
  await put("static/static.svg", "<svg/>");
  await put("hugo.toml", config + `
[markup.goldmark.renderer]
  unsafe = true
[params.rhine.footer]
  hudText = " **OK** "
  customText = " *Lab* <b>HQ</b> "
  links = [
    {name="A",url="a/",icon="/badge.svg"},
    {name="B",url="b/",icon="static.svg"},
    {name="C",url="c/",icon="//cdn.example.org/b.svg"},
    {name="D",url="d/",icon="https://example.org/b.svg"}
  ]
`);
  build(base);
  for (const path of ["", "posts/test/", "posts/", "tags/", "tags/demo/", "archives/", "search/", "page/", "404.html"]) {
    const html = await read(path.endsWith(".html") ? path : path + "index.html");
    assert.match(html, /id="rl-swap".*rl-site-footer.*<em>Lab<\/em> <b>HQ<\/b>.*Visible slot.*<\/main>.*rl-hud-text"><strong>OK<\/strong>/s);
    const icons = [...html.matchAll(/class="rl-footer-link-icon" src="([^"]+)" alt="" aria-hidden="true" loading="lazy" decoding="async"/g)].map(m => m[1]);
    assert.equal(icons.length, 8);
    assert.match(icons[0], /^\/blog\/badge\.\w+\.svg$/);
    assert.equal(await read(icons[0].slice(6)), "<svg/>");
    assert.deepEqual(icons.slice(1, 4), ["/blog/static.svg", "//cdn.example.org/b.svg", "https://example.org/b.svg"]);
    assert.deepEqual(icons.slice(4), icons.slice(0, 4));
  }
});
