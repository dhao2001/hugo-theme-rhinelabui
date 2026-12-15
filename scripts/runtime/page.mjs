/**
 * New page; boot is marked as already played unless `boot` is true. Collects page errors.
 * Scene quality defaults to "low": SwiftShader needs ~30 s per 1440×900 frame at "high".
 */
export async function openPage(browser, { boot = false, js = true, quality = "low", viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: js, viewport });
  if (!boot) await context.addInitScript(() => sessionStorage.setItem("rl-booted", "1"));
  if (js) await context.addInitScript(q => {
    if (!localStorage.getItem("rl-settings")) localStorage.setItem("rl-settings", JSON.stringify({ quality: q }));
  }, quality);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  return { context, page, errors };
}
