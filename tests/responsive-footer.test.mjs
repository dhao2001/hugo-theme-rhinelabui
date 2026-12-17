import assert from "node:assert/strict";
import { test } from "node:test";
import { featureSite } from "./feature-site.mjs";
import { startFixture, serve } from "./harness.mjs";

const sizes = [[360,780], [375,667], [393,852], [430,932], [844,390], [600,900], [768,1024], [820,1180], [1280,800], [1440,900]];

async function check(page, card) {
  await page.waitForFunction(() => Math.abs(parseFloat(document.documentElement.style.getPropertyValue("--rl-hud-bottom-height")) -
    document.querySelector("#rl-hud-bottom").getBoundingClientRect().height) < .5);
  const issues = await page.evaluate(card => {
    const issues = [];
    const get = selector => document.querySelector(selector);
    const box = selector => get(selector).getBoundingClientRect();
    const hud = box("#rl-hud-bottom");
    const reset = box(".rl-reinit");
    const narrow = innerWidth < 600;
    const range = document.createRange();
    range.selectNodeContents(get(".rl-reinit"));
    if (range.getBoundingClientRect().height > 18 || reset.right > innerWidth) issues.push("reset wraps");
    if (!!box(".rl-site-footer").height === card || !!box("#rl-hud-bottom .rl-footer-info").height !== card)
      issues.push("wrong footer");
    for (const item of document.querySelectorAll("#rl-hud-bottom,.rl-site-footer,.rl-footer-info,.rl-footer-info > *")) {
      if (item.clientWidth && item.scrollWidth > item.clientWidth + 1)
        issues.push([item.className || item.tagName, item.scrollWidth, item.clientWidth]);
    }
    if (narrow) {
      const powered = box(".rl-powered"), dot = box(".rl-session i");
      if (!powered.width || !dot.width || dot.left < powered.right || reset.left - dot.right < 60 ||
          Math.abs(dot.top + dot.height / 2 - reset.top - reset.height / 2) > 1 ||
          box(".rl-session span").width || box(".rl-clock").width || box(".rl-operator").width ||
          box("#rl-hud-bottom .rl-social").width) issues.push("phone status row");
    }
    if (card) {
      for (const name of ["archive-counter", "column-navigation", "archive-navigation", "list-toggle", "archive-callout"]) {
        if (box(".rl-" + name).bottom > hud.top + .5) issues.push([name, box(".rl-" + name).bottom, hud.top]);
      }
      if (innerHeight < 600 && box("#rl-hud-bottom .rl-footer-info").height > 18) issues.push("landscape wraps");
    } else {
      const list = get(".rl-fallback");
      const scroller = list && getComputedStyle(list).position === "fixed" ? list : document.scrollingElement;
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
      const footer = box(".rl-site-footer");
      const column = box(".rl-reader,.rl-record-groups,.rl-list-page,.rl-not-found");
      if (Math.abs(column.left - footer.left) > 1 || Math.abs(column.right - footer.right) > 1) issues.push("alignment");
      if (footer.bottom > hud.top + 1 || footer.top < box("#rl-hud-top").bottom || hud.height > 44 ||
          !box(".rl-site-footer .rl-social").width) issues.push("obscured footer");
    }
    return issues;
  }, card);
  assert.deepEqual(issues, [], JSON.stringify([page.viewportSize(), card, issues]));
}

test("persistent status and flow footer across card, list and post layouts", async t => {
  const fixture = await startFixture();
  t.after(() => fixture.close());
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + `
[[menus.social]]
  name = "GitHub"
  url = "https://github.com/"
[params.rhine.footer]
  since = 2012
  copyright = "RHINE LAB ARCHIVES AND RESEARCH DIVISION · All Rights Reserved"
  hudText = "**LIVE**"
  customText = "*Research* [Policy](https://example.org)"
  links = [{name="REG-2025-12345678-1", url="https://example.org/reg/"}, {name="ARCHIVE-ID-31000002000000", url="https://example.org/id/", icon="/badge.svg"}]
`);
  await site.put("static/badge.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="10"/></svg>');
  for (let i = 0; i < 12; i++) await site.put(`content/posts/test${i}.md`, "---\ntitle: Research\ndate: 2025-01-01\n---\nBody\n" + "Body\n\n".repeat(50));
  site.build("https://example.org/blog/");
  const server = await serve(site.dest, "/blog/");
  t.after(() => server.close());
  for (const url of [fixture.server.origin, server.origin + "/blog/"]) {
    const page = await fixture.browser.newPage();
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      sessionStorage.setItem("rl-booted", "1");
      localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", listView: false, motion: "reduced" }));
    });
    await page.goto(url);
    await page.locator("html.rl-lite").waitFor();
    for (const card of [true, false]) {
      if (!card) await page.locator(".rl-list-toggle").click();
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await check(page, card);
      }
    }
    const hud = await page.locator("#rl-hud-bottom").elementHandle();
    await page.locator(".rl-fallback .rl-record").last().click();
    await page.locator(".rl-reader").waitFor();
    assert.ok(await hud.evaluate(el => el.isConnected));
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await check(page, false);
    }
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".rl-footer-info:visible").count(), 1);
    await page.close();
  }
});
