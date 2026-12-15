import { readFileSync } from "node:fs";
import { defaults } from "./defaults.mjs";
import { projectPath } from "./paths.mjs";

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const string = v => typeof v === "string" && !!v.trim();
const positive = v => Number.isSafeInteger(v) && v > 0;
const boolean = v => typeof v === "boolean";
const args = v => Array.isArray(v) && v.every(arg => string(arg) && arg.startsWith("--") && !arg.includes("\0"));
const flags = { args, extraArgs: args };
const schema = {
  renderer: v => ["auto", "hardware", "software"].includes(v),
  browser: { headless: boolean, channel: v => v === null || string(v) },
  renderers: { software: flags, hardware: flags },
  tests: { concurrency: positive, timeoutMs: positive },
  artifacts: { directory: string, keepTemporary: boolean },
  diagnostics: { revealHardware: boolean, saveRawData: boolean },
};

function merge(target, input, rules = schema, path = "") {
  if (!object(input)) throw Error(`Expected object at ${path || "configuration"}`);
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(rules, key)) throw Error(`Unknown configuration field: ${path}${key}`);
    const rule = rules[key];
    if (object(rule)) merge(target[key], value, rule, path + key + ".");
    else {
      if (!rule(value)) throw Error(`Invalid configuration: ${path}${key}`);
      target[key] = value;
    }
  }
}

export function resolveConfig(local = {}, cli = {}, forcedRenderer) {
  const config = structuredClone(defaults);
  merge(config, local);
  for (const [mode, options] of Object.entries(config.renderers)) {
    const combined = [...options.args, ...(options.extraArgs ?? [])];
    const angles = combined.filter(arg => /^--use-angle(?:=|$)/i.test(arg));
    if (angles.length > 1 || angles.some(arg => !/^--use-angle=[\w-]+$/.test(arg))) {
      throw Error(`Invalid or duplicate --use-angle in renderers.${mode}`);
    }
    config.renderers[mode] = { args: combined };
  }
  if (cli.renderer !== undefined) merge(config, { renderer: cli.renderer });
  if (cli.headed) config.browser.headless = false;
  for (const [key, field] of [["concurrency", "concurrency"], ["timeout", "timeoutMs"]]) {
    if (cli[key] !== undefined) merge(config, { tests: { [field]: Number(cli[key]) } });
  }
  if (forcedRenderer) merge(config, { renderer: forcedRenderer });
  return config;
}

export function loadConfig(cli = {}, forcedRenderer, file = projectPath("rhine.local.json")) {
  let local = {}, localStatus = "skipped";
  if (!cli.ci && !cli["no-local"]) {
    try {
      local = JSON.parse(readFileSync(file, "utf8"));
      localStatus = "loaded";
    } catch (error) {
      if (error instanceof SyntaxError) throw Error("Invalid JSON in rhine.local.json");
      if (error.code !== "ENOENT") throw Error("Cannot read rhine.local.json");
      localStatus = "absent";
    }
  }
  return { config: resolveConfig(local, cli, forcedRenderer), localStatus };
}

export function childEnv() {
  const { RHINE_RUN_CONFIG, RL_GPU, ...env } = process.env;
  return env;
}

export function runSnapshot() {
  return process.env.RHINE_RUN_CONFIG ? JSON.parse(process.env.RHINE_RUN_CONFIG) : loadConfig();
}
