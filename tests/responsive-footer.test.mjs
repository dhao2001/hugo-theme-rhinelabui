import assert from "node:assert/strict";
import { test } from "node:test";
import { featureSite } from "./feature-site.mjs";
import { launch, serve } from "./harness.mjs";

const sizes = [[360,780], [375,667], [393,852], [412,915], [667,375], [915,412], [1024,768], [1024,1366], [1280,720], [430,932], [844,390], [600,900], [768,1024], [820,1180], [1280,800], [1440,900]];

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  });
}

async function check(page, card, variant) {
  await settle(page);
  await page.waitForFunction(() => Math.abs(parseFloat(document.documentElement.style.getPropertyValue("--rl-hud-bottom-height")) -
    document.querySelector("#rl-hud-bottom").getBoundingClientRect().height) < .5);
  const issues = await page.evaluate(({card, variant}) => {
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
          get("#rl-hud-bottom .rl-social")?.offsetWidth) issues.push("phone status row");
    }
    const tier = get("#rl-hud-bottom").dataset.rlHudTier;
    if (!!tier !== (card && !narrow)) issues.push(["mode", tier]);
    if (card) {
      const center = box(".rl-hud-center");
      if (!box(".rl-powered").width) issues.push("missing credit");
      if (tier && tier !== "4" && center.width) {
        if (Math.abs(center.left + center.width / 2 - innerWidth / 2) > 1) issues.push("center drift");
        if (box(".rl-hud-start").right > center.left || box(".rl-hud-end").left < center.right)
          issues.push(["overlap", tier]);
      }
      if (innerWidth === 768 && variant === "sparse" && (tier !== "0" || !box(".rl-clock").width))
        issues.push(["unnecessary shedding", tier]);
      if (variant === "rich") {
        const [first, second] = [...document.querySelectorAll(".rl-hud-center .rl-footer-links a")];
        if (first.offsetTop !== second.offsetTop || !first.offsetWidth) issues.push("split links");
        if (narrow && box(".rl-hud-center .rl-footer-copy").width) issues.push("portrait copy");
      }
      const hint = box(".rl-archive-hint");
      if (hint.height && +getComputedStyle(get(".rl-archive-hint")).opacity &&
          (hint.top < box(".rl-archive-navigation").bottom || hint.bottom > hud.top - 7.9)) issues.push("hint collision");
      for (const name of ["archive-counter", "column-navigation", "archive-navigation", "list-toggle", "archive-callout"]) {
        if (box(".rl-" + name).bottom > hud.top + .5) issues.push([name, box(".rl-" + name).bottom, hud.top]);
      }
      if (tier !== "4" && innerHeight < 600 && box("#rl-hud-bottom .rl-footer-info").height > 18) issues.push("landscape wraps");
    } else {
      const list = get(".rl-fallback");
      const scroller = list && getComputedStyle(list).position === "fixed" ? list : document.scrollingElement;
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
      const footer = box(".rl-site-footer");
      const column = box(".rl-reader,.rl-record-groups,.rl-list-page,.rl-not-found");
      if (Math.abs(column.left - footer.left) > 1 || Math.abs(column.right - footer.right) > 1) issues.push("alignment");
      if (footer.bottom > hud.top + 1 || footer.top < box("#rl-hud-top").bottom || hud.height > 44 ||
          (variant !== "sparse" && !box(".rl-site-footer .rl-social").width)) issues.push("obscured footer");
      if (variant === "rich") {
        const rows = [...document.querySelectorAll(".rl-site-footer .rl-footer-info > *, .rl-site-footer-extra")];
        if (rows.length !== 5 || rows.some((row, i) => Math.abs(row.getBoundingClientRect().left - footer.left) > 1 ||
            (i && rows[i-1].getBoundingClientRect().bottom >= row.getBoundingClientRect().top))) issues.push("flow rows");
        const links = get(".rl-site-footer .rl-footer-links");
        const dot = getComputedStyle(links.lastElementChild, "::before");
        const second = links.lastElementChild.getBoundingClientRect();
        const wrapped = links.firstElementChild.offsetTop !== links.lastElementChild.offsetTop;
        if (dot.width !== "4px" || dot.height !== "4px" || getComputedStyle(links).overflow !== "clip" ||
            ((second.left + parseFloat(dot.left) + 4 <= links.getBoundingClientRect().left) !== wrapped)) issues.push("dot");
      }
    }
    return issues;
  }, {card, variant});
  assert.deepEqual(issues, [], JSON.stringify([page.viewportSize(), card, issues]));
}

const standard = `
[[menus.social]]
  name = "Source"
  url = "https://example.org/source/"
`;
const fixtures = {
  sparse: '[params.rhine.footer]\ncopyright = "Lab"',
  standard: standard + '[params.rhine.footer]\nsince = 2012\ncopyright = "Research"',
  rich: standard + `
[[menus.social]]
  name = "Contact"
  url = "https://example.org/contact/"
[params.rhine.footer]
  since = 2012
  copyright = "RHINE LAB ARCHIVES AND RESEARCH DIVISION · All Rights Reserved"
  hudText = "**LIVE**"
  customText = "*Research* [Policy](https://example.org)"
  links = [{name="REG-2025-12345678-1", url="https://example.org/reg/", icon="/badge.svg"}, {name="ARCHIVE-ID-31000002000000", url="https://example.org/id/", icon="/badge.svg"}]
`,
};

for (const [variant, config] of Object.entries(fixtures)) test(`${variant} card, list and post footers`, async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const site = await featureSite(t);
  await site.put("hugo.toml", site.config + "\n" + config);
  await site.put("layouts/_partials/rhine/extend/site-footer.html", "<b>Extension</b>");
  await site.put("static/badge.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="10"/></svg>');
  for (let i = 0; i < 12; i++) await site.put(`content/posts/test${i}.md`, "---\ntitle: Research\ndate: 2025-01-01\n---\nBody\n" + "Body\n\n".repeat(50));
  site.build("https://example.org/blog/");
  const server = await serve(site.dest, "/blog/");
  t.after(() => server.close());
  const url = server.origin + "/blog/";
  const errors = [];
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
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
      await check(page, card, variant);
    }
  }
  if (variant === "rich") {
    await page.locator(".rl-list-toggle").click();
    await page.locator(".rl-clock").waitFor();
    // Force a large operator, then a large custom group, independent of local font metrics.
    const style = await page.addStyleTag({ content: ".rl-operator { min-width: 420px }" });
    await page.setViewportSize({ width: 960, height: 720 });
    await page.locator('[data-rl-hud-tier="3"]').waitFor();
    const clock = page.locator(".rl-clock");
    const paused = await clock.getAttribute("datetime");
    assert.equal(await clock.isVisible(), false);
    await page.waitForTimeout(1150);
    assert.equal(await clock.getAttribute("datetime"), paused);
    await style.evaluate(node => node.remove());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(previous => document.querySelector(".rl-clock").dateTime !== previous, paused, { timeout: 800 });
    await page.addStyleTag({ content: ".rl-hud-center .rl-footer-custom { width: 530px; max-width: 100% }" });
    await page.setViewportSize({ width: 667, height: 375 });
    await page.locator('[data-rl-hud-tier="4"]').waitFor();
    await check(page, true, variant);
    await page.locator(".rl-list-toggle").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
  }
  const hud = await page.locator("#rl-hud-bottom").elementHandle();
  await page.locator(".rl-fallback .rl-record").last().click();
  await page.locator(".rl-reader").waitFor();
  assert.ok(await hud.evaluate(el => el.isConnected));
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await check(page, false, variant);
  }
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".rl-footer-info:visible").count(), 1);
  assert.deepEqual(errors, []);
});
