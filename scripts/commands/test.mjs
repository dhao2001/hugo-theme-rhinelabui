import { readdir, readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { runChild } from "../runtime/process.mjs";
import { projectPath } from "../runtime/paths.mjs";
import { childEnv } from "../runtime/config.mjs";
import { temporaryDirectory } from "../runtime/artifacts.mjs";
import { buildSite, cassetteConfig } from "../runtime/site.mjs";
import { summary } from "../runtime/gpu.mjs";
import { openBrowser } from "../runtime/browser.mjs";

const units = new Set(["archive", "customization", "ecosystem", "hud-fit", "images", "intro-overlay", "msaa-scene-pass", "quality-governor", "runtime", "transition-policy", "visit-rotors"]);
const isUnit = file => units.has(file.replace(/\.test\.mjs$/, ""));
const serialBrowser = new Set([
  "antialias-render", "detail-projection", "film-depth", "film-render",
  "material-render", "post-model-visible", "quality-memory", "rotor-render",
]);
const webglBrowser = new Set([
  "cassette-layout", "dossier-layout", "hover-preview", "intro-hud",
  "paused-theme-wave", "relocate-jump", "scene-transitions", "smoke",
]);
const isSerial = file => !isUnit(file) && serialBrowser.has(file.replace(/\.test\.mjs$/, ""));
const isWebgl = file => !isUnit(file) && webglBrowser.has(file.replace(/\.test\.mjs$/, ""));
const standardSites = [
  ["root", "/", ""],
  ["subpath", "/blog/", ""],
  ["cassette-root", "/", cassetteConfig],
  ["cassette-subpath", "/blog/", cassetteConfig],
];

export async function test(config, { suite = "all", file = "", grep, concurrency }) {
  if (!["all", "unit", "browser"].includes(suite)) throw Error("Invalid --suite");
  if (grep !== undefined) {
    try { new RegExp(grep); } catch { throw Error("Invalid --grep pattern"); }
  }
  const files = (await readdir(projectPath("tests"))).sort().filter(name =>
    name.endsWith(".test.mjs") && name.includes(file) &&
    (suite === "all" || isUnit(name) === (suite === "unit")));
  if (!files.length) throw Error("No tests matched --suite and --file");

  const browserFiles = files.filter(name => !isUnit(name));
  const parallelFiles = files.filter(name => !isSerial(name) && !isWebgl(name));
  const webglFiles = files.filter(isWebgl);
  const serialFiles = files.filter(isSerial);
  const explicitConcurrency = concurrency !== undefined || config.tests.concurrency !== 1;
  const parallelConcurrency = explicitConcurrency ? config.tests.concurrency : Math.min(4, availableParallelism());
  const webglConcurrency = explicitConcurrency ? config.tests.concurrency : Math.min(2, availableParallelism());
  const serialConcurrency = explicitConcurrency ? config.tests.concurrency : 1;

  let capabilities, siteCache, siteCacheMap;
  try {
    if (browserFiles.length) {
      const result = await openBrowser(config);
      await result.browser.close();
      capabilities = result.capabilities;
      delete capabilities.renderer;
      console.log(summary(capabilities));
      if (capabilities.actual !== "hardware") {
        const skipped = [];
        for (const name of browserFiles) {
          const source = await readFile(projectPath("tests", name), "utf8");
          if (/capabilitySkip\(\s*["']hardware["']\s*\)/.test(source)) skipped.push(name);
        }
        if (skipped.length) console.log("Hardware-only skipped:", skipped.join(", "));
      }
      siteCache = await temporaryDirectory({ keepTemporary: config.artifacts.keepTemporary });
      siteCacheMap = {};
      for (const [key, mount, cfg] of standardSites) {
        const dest = join(siteCache.directory, key);
        buildSite(mount, dest, cfg ? { config: cfg } : undefined);
        siteCacheMap[`${mount}|${cfg}`] = dest;
      }
    }

    const env = { ...childEnv(), RHINE_RUN_CONFIG: JSON.stringify({ config, capabilities, siteCache: siteCacheMap }) };
    const runPhase = (phaseFiles, phaseConcurrency) => runChild(process.execPath, [
      "--test", `--test-concurrency=${phaseConcurrency}`, `--test-timeout=${config.tests.timeoutMs}`,
      ...(grep === undefined ? [] : [`--test-name-pattern=${grep}`]),
      ...phaseFiles.map(name => "tests/" + name),
    ], env);

    let exitCode = 0;
    for (const [phaseFiles, phaseConcurrency] of [
      [parallelFiles, parallelConcurrency],
      [webglFiles, webglConcurrency],
      [serialFiles, serialConcurrency],
    ]) {
      if (!phaseFiles.length) continue;
      const code = await runPhase(phaseFiles, phaseConcurrency);
      if (code !== 0 && exitCode === 0) exitCode = code;
    }
    return exitCode;
  } finally {
    await siteCache?.close();
  }
}
