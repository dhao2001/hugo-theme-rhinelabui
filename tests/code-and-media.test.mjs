import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

const source = "package main\n\nfunc main() {}";

async function codeSite(t) {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + "\n[params.rhine.code]\ncollapse=true\ncollapseAfter=2\n");
  await site.put("content/about.md", "---\ntitle: About\n---\nPlain");
  await site.put("content/posts/code.md", `---
title: Code
---
~~~go {title="main.go" linenos=table wrap=true custom="unknown"}
${source}
~~~

~~~go {copy=false collapse=true}
package main
~~~

~~~text
short
~~~
`);
  return site;
}

test("native code folds work without JavaScript", async t => {
  const { page, base } = await featurePage(t, await codeSite(t), {}, { js: false });
  await page.goto(base + "posts/code/");
  const folds = page.locator("details.rl-code-fold");
  assert.equal(await folds.count(), 2);
  assert.equal(await folds.first().locator("pre").first().isVisible(), false);
  await folds.first().locator("summary").click();
  assert.equal(await folds.first().locator("pre").first().isVisible(), true);
});

test("copy reads all folded lines without the number column and respects copy=false", async t => {
  const { page, base, errors } = await featurePage(t, await codeSite(t));
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async text => { window.copied = text; } },
  }));
  await page.goto(base + "posts/code/");
  const code = page.locator("figure.rl-code[data-wrap]").first();
  const title = await code.locator("figcaption").textContent();
  assert.match(title, /main\.go/);
  assert.match(title.replace("main.go", ""), /go/i);
  assert.equal(await code.locator(".lntable").count(), 1);
  await code.locator(".rl-copy").click();
  assert.equal(await page.evaluate(() => window.copied.trimEnd()), source);
  assert.equal(await code.locator("details[open]").count(), 0);
  assert.equal(await page.locator("figure.rl-code").nth(1).locator(".rl-copy").count(), 0);
  await page.evaluate(() => {
    const video = document.createElement("video");
    video.pause = () => { window.paused = true; };
    Object.defineProperty(video, "paused", { value: false });
    document.querySelector(".rl-prose").append(video);
  });
  await page.evaluate(url => Rhine.navigate(url), base + "about/");
  assert.equal(await page.evaluate(() => window.paused), true);
  assert.deepEqual(errors, []);
});

test("bundle video and privacy-aware lazy YouTube and Bilibili embeds", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + "\n[privacy.youtube]\nprivacyEnhanced=true\n");
  await site.put("content/posts/media/movie.mp4", "video");
  await site.put("content/posts/media/still.svg", "<svg/>");
  await site.put("content/posts/media/index.md", `---
title: Media
---
{{< video src="movie.mp4" poster="still.svg" caption="My movie" autoplay=true muted=true loop=true >}}

{{< youtube id="abcdefghijk" title="Talk" start=42 >}}

{{< bilibili bvid="BV1xx411c7mD" page=3 >}}

{{< bilibili "av123" >}}

{{< bilibili 456 >}}
`);
  site.build();
  const html = await site.read("posts/media/index.html");
  const video = html.match(/<video[^>]*>/)?.[0];
  for (const attr of ["autoplay", "muted", "loop", "controls", 'preload="metadata"', 'poster="/blog/posts/media/still.svg"']) {
    assert.ok(video.includes(attr), attr);
  }
  assert.match(html, /src="\/blog\/posts\/media\/movie.mp4"/);
  assert.match(html, /<figcaption>My movie<\/figcaption>/);
  const frames = html.match(/<iframe[^>]*>/g);
  assert.equal(frames.length, 4);
  for (const frame of frames) {
    assert.match(frame, /loading="lazy"/);
    assert.match(frame, /allowfullscreen/);
    assert.match(frame, /title="[^"]+"/);
  }
  assert.match(frames[0], /youtube-nocookie.com\/embed\/abcdefghijk.*start=42/);
  assert.match(frames[0], /title="Talk"/);
  assert.match(frames[1], /bvid=BV1xx411c7mD/);
  assert.match(frames[1], /page=3/);
  assert.match(frames[2], /aid=123/);
  assert.match(frames[3], /aid=456/);
  await site.put("hugo.toml", site.config + "\n[privacy.youtube]\ndisable=true\n");
  site.build();
  assert.doesNotMatch(await site.read("posts/media/index.html"), /youtube.*embed/);
});

test("Chroma transitions only colors during a logical theme change", async t => {
  const { page, base, errors } = await featurePage(t, await codeSite(t));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "posts/code/");
  await page.locator("details.rl-code-fold summary").first().click();
  const active = await page.evaluate(() => {
    const code = document.querySelector(".chroma .nx");
    const style = getComputedStyle(code);
    window.changes = [];
    document.addEventListener("rl:themechange", event => changes.push(event.detail.theme));
    const before = style.color;
    localStorage.setItem("rl-settings", JSON.stringify({ theme: "light" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
    return { before, properties: style.transitionProperty, durations: style.transitionDuration };
  });
  assert.deepEqual(active.properties.split(", ").sort(), ["background-color", "color"]);
  assert.deepEqual([...new Set(active.durations.split(", "))], ["0.85s"]);
  await page.waitForSelector("html[data-rl-theme-motion]", { state: "detached" });
  const after = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".chroma .nx"));
    return { changes, color: style.color, duration: style.transitionDuration };
  });
  assert.deepEqual(after.changes, ["light"]);
  assert.notEqual(after.color, active.before);
  assert.equal(after.duration, "0s");
  assert.deepEqual(errors, []);
});
