import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { childEnv, loadConfig, resolveConfig } from "../scripts/runtime/config.mjs";
import { defaults } from "../scripts/runtime/defaults.mjs";

test("overrides replace args before appending, CLI wins, forced renderer wins last", () => {
  const local = {
    renderer: "software", browser: { channel: "chrome" },
    renderers: { hardware: { extraArgs: ["--a"], args: ["--b"] } },
    tests: { concurrency: 2 },
  };
  const config = resolveConfig(local, { renderer: "auto", headed: true, concurrency: "3", timeout: "100" });
  assert.equal(config.renderer, "auto");
  assert.deepEqual(config.tests, { concurrency: 3, timeoutMs: 100 });
  assert.deepEqual(config.browser, { channel: "chrome", headless: false });
  assert.deepEqual(config.renderers.hardware.args, ["--b", "--a"]);
  assert.deepEqual(config.renderers.software.args, ["--use-angle=swiftshader"]);
  assert.equal(resolveConfig(local, { renderer: "software" }, "hardware").renderer, "hardware");
  assert.equal(resolveConfig(local, { renderer: "hardware" }, "software").renderer, "software");
  assert.deepEqual(resolveConfig(), defaults);
});

test("invalid settings and duplicate ANGLE flags are rejected", () => {
  for (const local of [null, [], { browser: { typo: true } }, { renderer: "gpu" },
    { tests: { concurrency: 0 } }, { tests: { timeoutMs: "1" } }, { browser: { headless: 1 } },
    { renderers: { hardware: { args: [42] } } }, { artifacts: { directory: "" } },
    JSON.parse('{"__proto__":{}}')]) assert.throws(() => resolveConfig(local));
  for (const value of ["swiftshader", "other"]) {
    assert.throws(() => resolveConfig({ renderers: { software: { extraArgs: ["--use-angle=" + value] } } }), /use-angle/);
  }
  assert.throws(() => resolveConfig({}, { renderer: "invalid" }, "hardware"), /renderer/);
  assert.throws(() => resolveConfig({}, { timeout: "-1" }), /timeoutMs/);
});

test("CI and no-local bypass even malformed local configuration", async t => {
  const work = await temporaryDirectory({ keepTemporary: false });
  t.after(() => work.close());
  const file = join(work.directory, "rhine.local.json");
  assert.equal(loadConfig({}, undefined, file).localStatus, "absent");
  await writeFile(file, "{");
  assert.throws(() => loadConfig({}, undefined, file), /Invalid JSON/);
  for (const cli of [{ ci: true }, { "no-local": true }]) {
    assert.deepEqual(loadConfig(cli, undefined, file), { config: defaults, localStatus: "skipped" });
  }
  await writeFile(file, '{"browser":{"headless":false}}');
  assert.equal(loadConfig({}, undefined, file).config.browser.headless, false);
});

test("browser and Hugo receive neither test snapshot nor legacy flags", t => {
  const previous = process.env.RL_GPU;
  t.after(() => { if (previous === undefined) delete process.env.RL_GPU; else process.env.RL_GPU = previous; });
  process.env.RL_GPU = "1";
  assert.equal(childEnv().RL_GPU, undefined);
  assert.equal(childEnv().RHINE_RUN_CONFIG, undefined);
});
