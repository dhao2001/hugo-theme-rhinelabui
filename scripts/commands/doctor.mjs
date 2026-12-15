import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { childEnv } from "../runtime/config.mjs";
import { openBrowser } from "../runtime/browser.mjs";
import { summary } from "../runtime/gpu.mjs";

function version(tool, arg) {
  try {
    const output = execFileSync(tool, [arg], { encoding: "utf8", stdio: "pipe", env: childEnv(), timeout: 5000 });
    return output.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? "available";
  } catch { return "unavailable"; }
}

export async function doctor({ config, localStatus }, cli) {
  const playwright = await import("playwright").catch(() => null);
  const tools = {
    "Node.js": process.version, Hugo: version("hugo", "version"),
    Playwright: playwright ? createRequire(import.meta.url)("playwright/package.json").version : "unavailable",
    Chromium: playwright && existsSync(playwright.chromium.executablePath()) ? "cached" : "unavailable",
    ffmpeg: version("ffmpeg", "-version"),
  };
  if (cli.verbose) config.diagnostics.revealHardware = true;
  let capabilities, failure;
  try {
    const result = await openBrowser(config);
    capabilities = result.capabilities;
    tools.Chromium = result.browser.version();
    await result.browser.close();
  } catch (error) {
    failure = error.message;
    capabilities = error.capabilities;
  }
  const browser = !failure && tools.Hugo !== "unavailable";
  const suites = { unit: true, browser, hardware: browser && capabilities.actual === "hardware",
    gpuTimer: browser && capabilities.timer.verified,
    performance: browser && capabilities.actual === "hardware" && capabilities.timer.verified };
  const configuration = { "Repository defaults": "loaded", "Local overrides": localStatus };
  if (cli.json) console.log(JSON.stringify({ tools, configuration, capabilities, suites, failure }, null, 2));
  else {
    for (const [name, value] of Object.entries({ ...tools, ...configuration })) console.log(name + ":", value);
    if (capabilities) console.log(summary(capabilities));
    if (capabilities?.renderer) console.log("Renderer:", capabilities.renderer);
    if (failure) console.log(failure);
    for (const [name, available] of Object.entries(suites)) console.log(name + " suite:", available ? "available" : "unavailable");
  }
  return browser ? 0 : 1;
}
