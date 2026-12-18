import { runChild } from "../runtime/process.mjs";
import { readdir } from "node:fs/promises";
import { projectPath } from "../runtime/paths.mjs";
import { childEnv } from "../runtime/config.mjs";
import { summary } from "../runtime/gpu.mjs";
import { openBrowser } from "../runtime/browser.mjs";

const units = new Set(["archive", "customization", "ecosystem", "hud-fit", "images", "intro-overlay", "msaa-scene-pass", "quality-governor", "transition-policy", "visit-rotors"]);
const isUnit = file => file.startsWith("runtime-") || units.has(file.replace(/\.test\.mjs$/, ""));

export async function test(config, { suite = "all", file = "", grep }) {
  if (!["all", "unit", "browser"].includes(suite)) throw Error("Invalid --suite");
  if (grep !== undefined) {
    try { new RegExp(grep); } catch { throw Error("Invalid --grep pattern"); }
  }
  const files = (await readdir(projectPath("tests"))).sort().filter(name =>
    name.endsWith(".test.mjs") && name.includes(file) &&
    (suite === "all" || isUnit(name) === (suite === "unit")));
  if (!files.length) throw Error("No tests matched --suite and --file");

  let capabilities;
  if (files.some(name => !isUnit(name))) {
    const result = await openBrowser(config);
    await result.browser.close();
    capabilities = result.capabilities;
    delete capabilities.renderer;
    console.log(summary(capabilities));
    const skipped = files.filter(name => ["post-model-visible.test.mjs", "quality-memory.test.mjs"].includes(name));
    if (capabilities.actual !== "hardware" && skipped.length) console.log("Hardware-only skipped:", skipped.join(", "));
  }

  return runChild(process.execPath, [
    "--test", `--test-concurrency=${config.tests.concurrency}`, `--test-timeout=${config.tests.timeoutMs}`,
    ...(grep === undefined ? [] : [`--test-name-pattern=${grep}`]),
    ...files.map(name => "tests/" + name),
  ], {
    ...childEnv(), RHINE_RUN_CONFIG: JSON.stringify({ config, capabilities }),
  });
}
