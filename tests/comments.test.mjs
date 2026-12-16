import assert from "node:assert/strict";
import { test } from "node:test";
import { featurePage, featureSite } from "./feature-site.mjs";

const giscus = `
  window.initialTheme = document.currentScript.dataset.theme;
  window.commentsNode = document.currentScript.parentElement;
  window.themes = [];
  const frame = document.createElement("iframe");
  frame.className = "giscus-frame";
  frame.srcdoc = '<script>addEventListener("message", e => parent.themes.push(e.data.giscus.setConfig.theme)); parent.ready = true;</script>';
  window.commentsNode.append(frame);
`;

async function commentsPage(t, enabled) {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + `
${enabled ? "[params.rhine.comments]\nenabled=true" : ""}
[params.rhine.comments.giscus]
repo="test/blog"
repoID="test-id"
category="General"
categoryID="category-id"
script="mock/giscus.js"
lightTheme="light_high_contrast"
darkTheme="dark_high_contrast"
`);
  await site.put("content/posts/plain.md", "---\ntitle: Plain\n---\nPlain");
  await site.put("content/posts/off.md", "---\ntitle: Off\ncomments: false\n---\nOff");
  await site.put("content/posts/long.md", "---\ntitle: Long\n---\n" + "Paragraph\n\n".repeat(80));
  return featurePage(t, site, { "giscus.js": giscus });
}

test("configured comments still default to zero DOM and zero requests", async t => {
  const { page, base, requests, errors } = await commentsPage(t, false);
  await page.goto(base + "posts/plain/");
  assert.equal(await page.locator(".rl-comments, [data-rl-comments], iframe").count(), 0);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test("Giscus honors opt-out, lazy-loads, receives theme messages and detaches on PJAX", async t => {
  const { page, base, requests, errors } = await commentsPage(t, true);
  await page.goto(base + "posts/off/");
  assert.equal(await page.locator("[data-rl-comments]").count(), 0);
  await page.evaluate(url => Rhine.navigate(url), base + "posts/long/");
  const section = page.locator('.rl-comments[data-rl-comments="giscus"]');
  assert.equal(await section.count(), 1);
  assert.equal(await section.locator("script, iframe").count(), 0);
  assert.deepEqual(requests, []);
  await section.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => window.ready);
  assert.deepEqual(requests, ["giscus.js"]);
  assert.equal(await page.evaluate(() => window.initialTheme), "dark_high_contrast");
  await page.evaluate(() => {
    const target = window.commentsNode.querySelector("iframe").contentWindow;
    const send = target.postMessage.bind(target);
    window.origins = [];
    target.postMessage = (message, origin) => {
      window.origins.push(origin);
      send(message, origin);
    };
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const change = theme => page.evaluate(theme => {
    localStorage.setItem("rl-settings", JSON.stringify({ theme }));
    window.dispatchEvent(new StorageEvent("storage", { key: "rl-settings" }));
  }, theme);
  for (const theme of ["light", "dark"]) {
    await change(theme);
    await page.waitForFunction(theme => window.themes.at(-1) === theme, theme + "_high_contrast");
  }
  await page.waitForSelector("html[data-rl-theme-motion]", { state: "detached" });
  await page.evaluate(url => Rhine.navigate(url), base + "posts/off/");
  assert.equal(await page.locator(".rl-comments, iframe").count(), 0);
  assert.equal(await page.evaluate(() => window.commentsNode.querySelectorAll("iframe,script").length), 0);
  await change("light");
  assert.deepEqual(await page.evaluate(() => window.origins), [new URL(base).origin, new URL(base).origin]);
  assert.deepEqual(await page.evaluate(() => window.themes), ["light_high_contrast", "dark_high_contrast"]);
  assert.deepEqual(errors, []);
});

test("standalone pages opt in explicitly and can use a self-hosted manifest", async t => {
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + `
[params.rhine.comments]
enabled=true
lazy=false
[params.rhine.comments.giscus]
repo="test/blog"
repoID="repo-id"
category="General"
categoryID="category-id"
`);
  await site.put("data/rhine/external.toml", '[giscus]\nscript="mock/giscus.js"');
  await site.put("content/about.md", "---\ntitle: About\n---\n");
  await site.put("content/guest.md", "---\ntitle: Guest\ncomments: true\n---\n" + "Text\n\n".repeat(80));
  const { page, base, requests } = await featurePage(t, site, { "giscus.js": giscus });
  await page.goto(base + "about/");
  assert.equal(await page.locator(".rl-comments").count(), 0);
  await page.evaluate(url => Rhine.navigate(url), base + "guest/");
  await page.waitForFunction(() => window.ready);
  const script = page.locator(".rl-comments script");
  assert.equal(await script.getAttribute("data-repo-id"), "repo-id");
  assert.equal(await script.getAttribute("data-category-id"), "category-id");
  assert.deepEqual(requests, ["giscus.js"]);
});
