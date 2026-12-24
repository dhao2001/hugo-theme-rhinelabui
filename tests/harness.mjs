import { createSite, cassetteConfig } from "../scripts/runtime/site.mjs";
import { launch } from "../scripts/runtime/browser.mjs";

export { launch };
export { buildSite, serve } from "../scripts/runtime/site.mjs";
export { openPage } from "../scripts/runtime/page.mjs";

export async function startFixture({ subpath = false, cassette = false } = {}) {
  const options = cassette ? { config: cassetteConfig } : undefined;
  const server = await createSite("/", options);
  let browser, sub;
  async function close() {
    try { await browser?.close(); }
    finally { await Promise.all([server.close(), sub?.close()]); }
  }
  try {
    if (subpath) sub = await createSite("/blog/", options);
    browser = await launch();
    return { browser, server, sub, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Canvas reveal waits for the scene's compiled and warmed prepare gate. */
export const waitLive = page =>
  page.waitForFunction(() => document.documentElement.classList.contains("rl-live"), null, { timeout: 180000 });

/** Viewport for tests that mount the scene (frame cost scales with pixels under SwiftShader). */
export const sceneViewport = { width: 960, height: 600 };
