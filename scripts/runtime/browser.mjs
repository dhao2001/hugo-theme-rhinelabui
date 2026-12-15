import { childEnv, runSnapshot } from "./config.mjs";
import { probe } from "./gpu.mjs";

// Measurement uses this only after closing a separate, verified preflight browser.
export async function launchBrowser(config, mode) {
  const { chromium } = await import("playwright").catch(() => { throw Error("Playwright unavailable. Run npm run doctor."); });
  return chromium.launch({
    headless: config.browser.headless, channel: config.browser.channel ?? undefined,
    args: config.renderers[mode].args, env: childEnv(), timeout: 15000,
  });
}

export async function openBrowser(config, requested = config.renderer) {
  let fallbackReason;
  for (const mode of requested === "auto" ? ["hardware", "software"] : [requested]) {
    let browser, caps;
    try {
      browser = await launchBrowser(config, mode);
      caps = await probe(browser, config.diagnostics.revealHardware);
      // A privacy-restricted browser can mask even an explicitly selected SwiftShader.
      const maskedSoftware = mode === "software" && caps.actual === "unknown" &&
        config.renderers.software.args.includes("--use-angle=swiftshader");
      if ((caps.actual === mode || maskedSoftware) && caps.drawVerified) {
        return { browser, capabilities: { requested, ...caps, fallback: !!fallbackReason, fallbackReason } };
      }
    } catch {
      // Playwright launch errors can contain command lines, device details and private paths.
    }
    await browser?.close().catch(() => {});
    const reason = caps ? `actual=${caps.actual}, drawVerified=${caps.drawVerified}` : "Chromium launch or WebGL2 probe failed";
    if (mode === "hardware" && requested === "auto") {
      fallbackReason = reason;
      continue;
    }
    const error = Error(`${mode} renderer unavailable (${reason}). Check rhine.local.json or run npm run doctor.`);
    error.capabilities = caps && { requested, ...caps, fallback: !!fallbackReason, fallbackReason };
    throw error;
  }
}

// Test workers use the backend selected in preflight and verify each new browser.
export async function launch() {
  const { config, capabilities } = runSnapshot();
  const mode = capabilities?.fallback ? "software" : capabilities?.requested ?? config.renderer;
  const result = await openBrowser(config, mode === "auto" && capabilities ? "hardware" : mode);
  if (result.capabilities.fallback) console.warn("Fallback to software:", result.capabilities.fallbackReason);
  return result.browser;
}
