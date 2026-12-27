import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { featureSite } from "./feature-site.mjs";
import { launch, serve } from "./harness.mjs";

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

const sizes = [[360,780], [375,667], [393,852], [412,915], [667,375], [915,412], [1024,768], [1024,1366], [1280,720], [430,932], [844,390], [600,900], [768,1024], [820,1180], [1280,800], [1440,900]];

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  });
}

async function check(page, card, variant, infoRow = "below") {
  await settle(page);
  await page.waitForFunction(() => Math.abs(parseFloat(document.documentElement.style.getPropertyValue("--rl-hud-bottom-height")) -
    document.querySelector("#rl-hud-bottom").getBoundingClientRect().height) < .5);
  const { issues, tier } = await page.evaluate(({card, variant, infoRow}) => {
    const issues = [];
    const get = selector => document.querySelector(selector);
    const box = selector => get(selector).getBoundingClientRect();
    const hud = box("#rl-hud-bottom");
    const reset = box(".rl-reinit");
    const narrow = innerWidth < 600;
    const range = document.createRange();
    range.selectNodeContents(get(".rl-reinit"));
    const label = range.getBoundingClientRect();
    if (label.height > 18 || reset.right > innerWidth) issues.push("reset wraps");
    const { rlHudTier: tier, rlHudAlign: align } = get("#rl-hud-bottom").dataset;
    const hasCenter = card && (variant === "rich" || +tier < (variant === "sparse" ? 2 : 4));
    if (!!box(".rl-site-footer").height === card || !!box("#rl-hud-bottom .rl-footer-info").height !== hasCenter)
      issues.push("wrong footer");
    for (const item of document.querySelectorAll("#rl-hud-bottom,.rl-site-footer,.rl-footer-info,.rl-footer-info > *")) {
      if (item.clientWidth && item.scrollWidth > item.clientWidth + 1)
        issues.push([item.className || item.tagName, item.scrollWidth, item.clientWidth]);
    }
    if (narrow) {
      const powered = box(".rl-powered"), dot = box(".rl-session i");
      if (!powered.width || !dot.width || dot.left < powered.right || reset.left - dot.right < 60 ||
          Math.abs(dot.top + dot.height / 2 - label.top - label.height / 2) > 1 ||
          box(".rl-session span").width || box(".rl-clock").width || box(".rl-operator").width ||
          (card && +tier < 3)) issues.push("phone status row");
    }
    if (card ? !/^[0-5]$/.test(tier) : tier !== undefined) issues.push(["mode", tier]);
    if (card) {
      const center = box(".rl-hud-center");
      if (!box(".rl-powered").width) issues.push("missing credit");
      const start = box(".rl-hud-start"), end = box(".rl-hud-end");
      if (!!box(".rl-hud-center .rl-footer-copy").width !== (+tier < 2)) issues.push(["copyright", tier]);
      if (variant !== "sparse" && !!box(".rl-hud-center .rl-social").width !== (+tier < 4)) issues.push(["social", tier]);
      if (center.width && tier !== "5") {
        for (const name of ["start", "center", "end"]) {
          if (getComputedStyle(get(".rl-hud-" + name)).gridRowStart !== "1") issues.push(["wrong row", name, tier]);
        }
        const expected = align === "gap" ? (start.right + end.left) / 2 : innerWidth / 2;
        if (Math.abs(center.left + center.width / 2 - expected) > 1) issues.push(["center drift", tier, align]);
        if (start.right > center.left || end.left < center.right) issues.push(["overlap", tier]);
        for (const side of [start, end]) {
          if (Math.abs(center.top + center.height / 2 - side.top - side.height / 2) > 1) issues.push(["split row", tier]);
        }
      } else if (center.width) {
        if (infoRow === "above") {
          if (center.bottom > Math.min(start.top, end.top, reset.top)) issues.push("center must be above status");
        } else {
          if (center.top < Math.max(start.bottom, end.bottom, reset.bottom)) issues.push("center must be below status");
          if (innerHeight - center.bottom < 6) issues.push("missing bottom inset");
        }
        if ((narrow || innerHeight < 600) && reset.height < 44) issues.push("short reset target");
        // Check the conservative fallback synchronously before the solver runs again.
        const row = get("#rl-hud-bottom");
        delete row.dataset.rlHudTier;
        const fallback = box(".rl-hud-center");
        for (const side of [box(".rl-hud-start"), box(".rl-hud-end")]) {
          if (infoRow === "above" ? fallback.bottom > side.top : fallback.top < side.bottom)
            issues.push(["wrong fallback placement", infoRow]);
        }
        row.dataset.rlHudTier = tier;
      }
      if (innerWidth === 768 && variant === "sparse" && (tier !== "0" || !box(".rl-clock").width))
        issues.push(["unnecessary shedding", tier]);
      if (variant === "rich") {
        const [first, second] = [...document.querySelectorAll(".rl-hud-center .rl-footer-links a")];
        if (first.offsetTop !== second.offsetTop || !first.offsetWidth) issues.push("split links");
      }
      const hint = box(".rl-archive-hint");
      if (hint.height && +getComputedStyle(get(".rl-archive-hint")).opacity &&
          (hint.top < box(".rl-archive-navigation").bottom || hint.bottom > hud.top - 7.9)) issues.push("hint collision");
      for (const name of ["archive-counter", "column-navigation", "archive-navigation", "list-toggle", "archive-callout"]) {
        if (box(".rl-" + name).bottom > hud.top + .5) issues.push([name, box(".rl-" + name).bottom, hud.top]);
      }
      if (tier !== "5" && innerHeight < 600 && box("#rl-hud-bottom .rl-footer-info").height > 18) issues.push("landscape wraps");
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
    return { issues, tier };
  }, {card, variant, infoRow});
  assert.deepEqual(issues, [], JSON.stringify([page.viewportSize(), card, issues]));
  return Number(tier);
}

async function checkShrink(page, url) {
  let previous = 0;
  for (const width of [1440, 1280, 1024, 915, 768, 667, 604, 600, 599, 592, 540, 480, 430, 412, 393, 375, 360]) {
    await page.setViewportSize({ width, height: 900 });
    const tier = await check(page, true, "rich");
    assert.ok(tier >= previous, `${width}px regressed from T${previous} to T${tier}`);
    if (width === 604 || width === 592) assert.ok([3, 4].includes(tier), `${width}px selected T${tier}`);
    previous = tier;
  }

  await page.evaluate(src => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;inset:0;border:0;width:599.2px;height:900px";
    frame.name = "fractional";
    frame.src = src;
    document.body.append(frame);
  }, url);
  const iframe = page.locator('iframe[name="fractional"]');
  await iframe.contentFrame().locator("html.rl-lite #rl-hud-bottom[data-rl-hud-tier]").waitFor();
  const frame = page.frame("fractional");
  await settle(frame);
  const result = await frame.evaluate(() => {
    const credit = document.querySelector(".rl-powered");
    const navigation = document.querySelector(".rl-column-navigation").getBoundingClientRect();
    const powered = credit.getBoundingClientRect();
    return {
      position: getComputedStyle(credit).position,
      clear: powered.height > 0 && navigation.height > 0 && powered.top >= navigation.bottom,
    };
  });
  assert.deepEqual(result, { position: "static", clear: true });
  await iframe.evaluate(node => node.remove());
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
  t.after(() => page.close());
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    sessionStorage.setItem("rl-booted", "1");
    localStorage.setItem("rl-settings", JSON.stringify({ fullEffects: "off", listView: false, motion: "reduced" }));
  });
  await page.goto(url);
  await page.locator("html.rl-lite").waitFor();
  if (variant === "rich") {
    await checkShrink(page, url);
    assert.equal(await check(page, true, variant), 5);
    await site.put("hugo.toml", site.config + "\n" + config + '\ninfoRow = "above"\n');
    site.build();
    await page.reload();
    await page.locator('html.rl-lite #rl-hud-bottom[data-rl-info-row="above"]').waitFor();
    assert.equal(await check(page, true, variant, "above"), 5);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await check(page, true, variant, "above");
    }
    await site.put("hugo.toml", site.config + "\n" + config);
    site.build();
    await page.reload();
    await page.locator("html.rl-lite").waitFor();
  }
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
    await page.locator('[data-rl-hud-tier="5"]').waitFor();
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
