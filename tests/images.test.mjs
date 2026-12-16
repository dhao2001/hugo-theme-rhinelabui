import assert from "node:assert/strict";
import { test } from "node:test";
import { featureSite } from "./feature-site.mjs";

// 900 × 90 monochrome PNG
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAA4QAAABaAQAAAADI6aVUAAAAIElEQVR4nO3BAQ0AAADCoPdPbQ8HFAAAAAAAAAAAAPBgKBQAAZZVfEwAAAAASUVORK5CYII=", "base64");

test("responsive bundle images, cover switches and metadata work under a base path", async t => {
  const { put, read, build, config } = await featureSite(t);
  await put("content/posts/photo/chart.png", png);
  await put("content/posts/photo/icon.svg", "<svg/>");
  await put("assets/global.png", png);
  await put("content/posts/photo/index.md", `---
title: Photo
date: 2024-01-01
tags: [Charts]
image: chart.png
imageAlt: Main chart
imageCaption: Cover legend
---
![Details](chart.png "Data legend")

![Icon](icon.svg)

![Global](global.png)
`);
  await put("content/posts/hidden.md", "---\ntitle: Hidden\nimage: /banner.jpg\ncover: false\n---\n");
  build();
  const html = await read("posts/photo/index.html");
  const image = alt => html.match(new RegExp(`<img [^>]*alt="${alt}"[^>]*>`))?.[0];
  for (const alt of ["Details", "Global", "Main chart"]) {
    assert.match(image(alt), /width="900"/);
    assert.match(image(alt), /height="90"/);
    assert.match(image(alt), /srcset="[^"]+ 480w[^"]+ 800w/);
    assert.match(image(alt), /sizes="/);
    assert.doesNotMatch(image(alt), /1200w/);
  }
  assert.match(image("Details"), /loading="lazy"/);
  assert.match(image("Main chart"), /fetchpriority="high"/);
  assert.doesNotMatch(image("Main chart"), /loading="lazy"/);
  assert.match(html, /<figcaption>Cover legend<\/figcaption>/);
  assert.match(html, /<figcaption>Data legend<\/figcaption>/);
  assert.match(image("Icon"), /src="\/blog\/posts\/photo\/icon.svg"/);
  assert.doesNotMatch(image("Icon"), /srcset/);
  assert.match(html, /property="og:image" content="https:\/\/example.org\/blog\/posts\/photo\/chart.png"/);
  assert.match(await read("posts/hidden/index.html"), /name="twitter:image" content="https:\/\/example.org\/blog\/banner.jpg"/);
  for (const path of ["", "posts/", "tags/charts/", "posts/hidden/"]) {
    assert.doesNotMatch(await read(path + "index.html"), /rl-cover|<img [^>]*(chart|banner)/);
  }
  await put("hugo.toml", config + "\n[params.rhine.article]\ncover=false\n[params.rhine.images]\nresponsive=false\n");
  build();
  assert.doesNotMatch(await read("posts/photo/index.html"), /rl-cover|srcset=/);
});
