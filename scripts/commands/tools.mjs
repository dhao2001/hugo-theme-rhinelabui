import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { artifactDirectory, temporaryDirectory } from "../runtime/artifacts.mjs";
import { openBrowser, launchBrowser } from "../runtime/browser.mjs";
import { loadConfig } from "../runtime/config.mjs";
import { projectRoot, projectPath } from "../runtime/paths.mjs";
import { manifest, readComparison, report } from "../runtime/report.mjs";
import { buildSite, cassetteConfig, serve } from "../runtime/site.mjs";

const string = { type: "string" }, boolean = { type: "boolean" };
const comparison = { scenes: string, modes: string, resume: boolean };
export const tools = {
  "compare-aa": { ...comparison, "motion-frames": string, "no-quality-switch": boolean, "compose-only": boolean, input: string },
  "compare-glass": comparison,
  "capture-boot": {},
  "capture-toc": {},
  "measure-boot": { site: string, source: string, intro: boolean, "gl-calls": boolean, memory: string },
  posters: { write: boolean },
};

export function assertCamera(actual, expected, label) {
  assert.equal(actual.length, 16, `${label}: matrix length`);
  assert.equal(expected.length, 16, `${label}: reference matrix length`);
  // Analytic springs can retain differences of a few double-precision ULPs
  // after a different number of live frames; reject any meaningful pose drift.
  for (let i = 0; i < 16; i++)
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-10, `${label}: matrix element ${i}`);
}

export function select(value, allowed) {
  if (value === undefined) return allowed;
  const values = value.split(",").map(item => item.trim());
  if (!values.every(item => allowed.includes(item))) throw Error("Choose from " + allowed.join(", "));
  return [...new Set(values)];
}

export async function runTool(task, args) {
  const options = { ...tools[task], out: string, renderer: string, "save-raw": boolean, "no-local": boolean, help: boolean };
  const { values: cli } = parseArgs({ args, options });
  if (cli.help) {
    console.log("node scripts/run.mjs", task, ...Object.entries(options).map(([key, opt]) =>
      "[--" + key + (opt === string ? "=<value>" : "") + "]"));
    if (task.startsWith("compare-")) {
      const { choices } = await import("./" + task + ".mjs");
      console.log("Comma-separated scenes:", choices.scenes.join(","));
      console.log("Comma-separated modes:", choices.modes.join(","));
      console.log("Use --resume --out=<previous-run> to extend compatible results.");
    }
    if (task === "compare-aa") console.log("Motion defaults to 8 frames, 0 disables it. Use --compose-only --input=<previous-run> to rebuild sheets.");
    if (task === "measure-boot") console.log("Requires verified hardware timing. Choose --site or --source. --intro and --gl-calls require --source.");
    if (task === "posters") console.log("Preview by default. --write replaces both tracked posters.");
    return;
  }
  if (Object.values(cli).some(value => typeof value === "string" && !value.trim())) throw Error("Empty option");
  if (cli.site && cli.source) throw Error("Choose either --site or --source");
  if ((cli.intro || cli["gl-calls"]) && !cli.source) throw Error("--intro and --gl-calls require --source");
  if (!!cli.input !== !!cli["compose-only"] || cli.input && cli.resume)
    throw Error("Use --compose-only with --input and without --resume");

  const { config } = loadConfig(cli);
  const measure = task === "measure-boot";
  const compare = task.startsWith("compare-");
  const saveRaw = cli["save-raw"] || config.diagnostics.saveRawData;
  config.diagnostics.revealHardware = saveRaw;
  const { browser: preflight, capabilities } = await openBrowser(config);
  let browser = preflight, work, server;
  try {
    if (measure) {
      await preflight.close();
      if (capabilities.actual !== "hardware" || !capabilities.timer.verified)
        throw Error("Boot measurement requires verified hardware and a verified GPU timer. Run npm run doctor.");
    }
    const directory = await artifactDirectory(config, task, cli);
    const output = report(directory, saveRaw);
    const command = await import("./" + task + ".mjs");
    const bundleSha256 = compare ? createHash("sha256").update(await readFile(projectPath("assets/rhine/js/scene.js"))).digest("hex") : undefined;
    const info = manifest(task, capabilities, command.viewport, {
      instrumented: !!cli.source || task === "capture-boot", bundleSha256, chromium: preflight.version(),
    });
    const previous = cli.input || cli.resume ? await readComparison(cli.input ?? directory, info) : undefined;
    work = await temporaryDirectory(config.artifacts);
    if (!cli.input && !task.startsWith("capture-")) {
      const site = cli.site ?? join(work.directory, "site");
      if (!cli.site) buildSite("/", site, compare || task === "posters" ? { config: cassetteConfig } : undefined);
      server = await serve(site);
    }
    if (measure) {
      try { browser = await launchBrowser(config, "hardware"); }
      catch { throw Error("Clean hardware browser launch failed"); }
    }
    await output.save("manifest.json", info);
    await output.raw("capabilities.json", capabilities);
    await command.run({ browser, server, directory, output, cli, previous, info, work: work.directory });
    const path = relative(projectRoot, directory);
    console.log("Artifacts:", path.startsWith(".rhine" + sep) ? path : "<local>");
  } finally {
    await Promise.all([browser.close(), server?.close()]).finally(() => work?.close());
  }
}
