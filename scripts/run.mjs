import { tools, runTool } from "./commands/tools.mjs";
import { parseArgs } from "node:util";
import { sanitize } from "./runtime/report.mjs";
import { loadConfig } from "./runtime/config.mjs";

const [command, ...args] = process.argv.slice(2);
const commands = {
  test: {}, "test:gpu": { renderer: "hardware" }, "test:cpu": { renderer: "software" },
  "test:ci": { renderer: "software", ci: true }, "test:unit": { suite: "unit" },
  "test:browser": { suite: "browser" }, doctor: {},
};

async function run() {
  if (Object.hasOwn(tools, command)) return runTool(command, args);
  if (command === "site" || command === "site-build") {
    const { site } = await import("./commands/site.mjs");
    return site(command === "site-build", args);
  }
  if (!Object.hasOwn(commands, command)) throw Error("Unknown command");
  const forced = commands[command];
  const string = { type: "string" }, boolean = { type: "boolean" };
  const options = command === "doctor" ? { verbose: boolean, json: boolean } : {
    suite: string, file: string, grep: string, headed: boolean, concurrency: string, timeout: string,
  };
  const { values } = parseArgs({ args, options: { ...options, renderer: string, ci: boolean, "no-local": boolean } });
  if (forced.ci) values.ci = true;
  if (forced.suite) values.suite = forced.suite;
  const loaded = loadConfig(values, forced.renderer);
  if (command === "doctor") {
    const { doctor } = await import("./commands/doctor.mjs");
    return doctor(loaded, values);
  }
  const { test } = await import("./commands/test.mjs");
  return test(loaded.config, values);
}

try { process.exitCode = await run(); }
catch (error) {
  const message = sanitize(error.message.split("\n")[0]);
  console.error(args.includes("--json") ? JSON.stringify({ error: message }) : message);
  process.exitCode = 1;
}
