import assert from "node:assert/strict";
import { test } from "node:test";
import { featureSite } from "./feature-site.mjs";

test("RSS limits main-section items and switches between summary with cover and full text", async t => {
  const site = await featureSite(t);
  const config = `copyright = "Example Lab"
${site.config}
[services.rss]
limit = 1
`;
  await site.put("hugo.toml", config);
  await site.put("content/about.md", "---\ntitle: About\ndate: 2025-01-01\n---\nOutside sections");
  await site.put("content/posts/old.md", "---\ntitle: Older\ndate: 2023-01-01\n---\nEarlier");
  await site.put("content/posts/latest/banner.svg", "<svg/>");
  await site.put("content/posts/latest/index.md", `---
title: Latest
date: 2024-01-01
image: banner.svg
---
Short summary.

<!--more-->

Long explanation.

![Diagram](diagram.svg)
`);
  await site.put("content/posts/latest/diagram.svg", "<svg/>");
  site.build();
  const summary = await site.read("index.xml");
  assert.equal(summary.match(/<item>/g)?.length, 1);
  assert.match(summary, /<copyright>Example Lab<\/copyright>/);
  assert.match(summary, /<atom:link[^>]*https:\/\/example.org\/blog\/index.xml/);
  assert.match(summary, /Short summary/);
  assert.match(summary, /https:\/\/example.org\/blog\/posts\/latest\/banner.svg/);
  assert.doesNotMatch(summary, /Long explanation|Earlier|Outside sections/);
  await site.put("hugo.toml", config + "\n[params.rhine.rss]\nfullContent=true\nincludeCover=false\n");
  site.build();
  const full = await site.read("index.xml");
  assert.match(full, /Long explanation/);
  assert.match(full, /https:\/\/example.org\/blog\/posts\/latest\/diagram.svg/);
  assert.doesNotMatch(full, /banner.svg|data-rl-lightbox|data-pswp|rl-copy/);
});

test("localized dates, translations, RTL, site icons and social links work under a base path", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", `${site.config}
[languages.zh]
languageName="中文"
weight=1
[languages.en]
languageName="English"
locale="en-US"
direction="rtl"
weight=2
[params.rhine.dateFormat]
published=":date_long"
updated="02/01/2006"
[[menus.main]]
name="Outside"
url="https://example.net/"
[menus.main.params]
icon="github"
newTab=true
[[menus.social]]
name="Profile"
url="https://example.net/user"
[menus.social.params]
icon="github"`);
  await site.put("assets/rhine/icons/github.svg", '<svg id="site-custom"></svg>');
  await site.put("content/posts/pair.md", "---\ntitle: Pair\ndate: 2024-02-03\nlastmod: 2024-03-04\n---\n");
  await site.put("content/posts/pair.en.md", "---\ntitle: Pair EN\ndate: 2024-02-03\n---\n");
  await site.put("content/archives.md", "---\ntitle: Archives\nlayout: archives\n---\n");
  site.build();
  const post = await site.read("posts/pair/index.html");
  const en = await site.read("en/posts/pair/index.html");
  assert.match(en, /<html[^>]*dir="rtl"/);
  assert.match(en, /February 3, 2024/);
  assert.match(post, />04\/03\/2024<\/time>/);
  const archives = await site.read("archives/index.html");
  for (const html of [post, archives, await site.read("posts/index.html")]) {
    assert.match(html, /<time datetime="2024-02-03T[^"]+">2024年2月3日<\/time>/);
  }
  for (const cls of ["rl-languages", "rl-translations"]) {
    const link = post.split(cls)[1]?.match(/<a [^>]*href="\/blog\/en\/posts\/pair\/"[^>]*>/)?.[0];
    assert.match(link, /data-rl-no-pjax/);
  }
  assert.match(archives, /rl-languages.*href="\/blog\/en\/"/s);
  const outside = post.match(/<a [^>]*href="https:\/\/example.net\/"[^>]*>.*?<\/a>/s)?.[0];
  assert.match(outside, /target="_blank"/);
  assert.match(outside, /site-custom/);
  const social = post.split("rl-social")[1]?.split("</a>")[0];
  assert.match(social, /site-custom/);
  assert.match(social, /rel="me noopener"/);
  assert.match(social, /target="_blank"/);
  assert.match(social, /Profile/);
});
