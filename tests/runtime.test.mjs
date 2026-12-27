import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactDirectory, temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { childEnv, loadConfig, resolveConfig } from "../scripts/runtime/config.mjs";
import { defaults } from "../scripts/runtime/defaults.mjs";
import { classifyRenderer, probe } from "../scripts/runtime/gpu.mjs";
import { instrumentBoot, instrumentLoader, instrumentScene } from "../scripts/instrumentation/boot-prepare.mjs";
import { mountedPath, projectPath, themeName, themesDir } from "../scripts/runtime/paths.mjs";
import { manifest, readComparison, report } from "../scripts/runtime/report.mjs";
import { hugoArgs } from "../scripts/runtime/site.mjs";

test("config overrides apply precedence, reject invalid values, bypass local in CI, and strip childEnv", async t => {
  const local = {
    renderer: "software",
    browser: { channel: "chrome" },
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

  for (const bad of [
    null,
    { browser: { typo: true } },
    { renderer: "gpu" },
    { tests: { concurrency: 0 } },
    { tests: { timeoutMs: "1" } },
    { browser: { headless: 1 } },
    { renderers: { hardware: { args: [42] } } },
    { artifacts: { directory: "" } },
    { renderers: { software: { extraArgs: ["--use-angle=other"] } } },
  ]) assert.throws(() => resolveConfig(bad));
  assert.throws(() => resolveConfig({}, { renderer: "invalid" }, "hardware"), /renderer/);
  assert.throws(() => resolveConfig({}, { timeout: "-1" }), /timeoutMs/);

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

  const previous = process.env.RL_GPU;
  t.after(() => { if (previous === undefined) delete process.env.RL_GPU; else process.env.RL_GPU = previous; });
  process.env.RL_GPU = "1";
  assert.equal(childEnv().RL_GPU, undefined);
  assert.equal(childEnv().RHINE_RUN_CONFIG, undefined);
});

test("renderer classification prioritizes software strings and keeps timer verification independent", async () => {
  for (const name of ["ANGLE (Vulkan SwiftShader)", "llvmpipe", "softpipe", "WARP", "Microsoft Basic Render Driver", "Software Rasterizer", "Mesa swrast"]) {
    assert.equal(classifyRenderer(name), "software");
  }
  assert.equal(classifyRenderer(null, false), "unavailable");
  for (const name of [undefined, "", "WebKit WebGL", "ANGLE", "Mesa", "Vulkan"]) {
    assert.equal(classifyRenderer(name), "unknown");
  }
  for (const name of ["ANGLE (Intel, Intel Iris Graphics)", "AMD Radeon", "ANGLE (NVIDIA GeForce)", "Apple GPU"]) {
    assert.equal(classifyRenderer(name), "hardware");
  }

  let closed = 0;
  const browser = {
    newPage: async () => ({
      evaluate: async () => ({ renderer: "SwiftShader", webgl2: true, drawVerified: true, timer: { supported: true, verified: true }, maxSamples: 4 }),
      close: async () => { closed++; },
    }),
  };
  const caps = await probe(browser);
  assert.equal(caps.actual, "software");
  assert.ok(!("renderer" in caps));
  assert.equal((await probe(browser, true)).renderer, "SwiftShader");
  assert.equal(closed, 2);
});

test("paths resolve the checkout for Hugo and strip mount prefixes cleanly", () => {
  const file = fileURLToPath(new URL("../package.json", import.meta.url));
  assert.equal(projectPath("package.json"), file);
  assert.equal(join(themesDir, themeName, "package.json"), file);
  assert.deepEqual(hugoArgs(), ["--source", projectPath("exampleSite"), "--themesDir", themesDir, "--theme", themeName]);

  assert.equal(mountedPath("/blog/", "/blog/"), "");
  assert.equal(mountedPath("/blog/a//b%20c?x=1", "/blog"), "a/b c");
  assert.equal(mountedPath("/archive.json"), "archive.json");
  for (const url of ["/blogs/post", "/blog/../x", "/other"]) {
    assert.equal(mountedPath(url, "/blog/"), null);
  }
});

test("boot instrumentation covers scene, lighting and loader hooks and fails on missing anchors", async () => {
  const bundle = await instrumentBoot(projectPath("src"), { intro: true, glCalls: true });
  for (const stage of ["module eval", "GLB parse", "PMREM fromScene", "scene constructor", "scene load", "initialize", "hidden frame", "GPU drain", "calibration", "warm"]) {
    for (const edge of ["start", "end"]) assert.ok(bundle.includes(`measure:${stage} ${edge}`), stage);
  }
  assert.match(bundle, /cinematic = false/);

  const scene = await readFile(projectPath("src/scene/index.ts"), "utf8");
  assert.throws(() => instrumentLoader(""), /parse anchor missing/);
  assert.throws(() => instrumentScene(scene.replace("async warmTier", "async different")), /anchor missing: warm/);
  assert.throws(() => instrumentScene(scene.replace("time = 60, distant", "time = 0, distant"), true), /anchor missing/);
});

test("manifest uses portable capabilities and rejects incompatible comparisons", async t => {
  const work = await temporaryDirectory({ keepTemporary: false });
  t.after(() => work.close());
  const config = { artifacts: { directory: work.directory } };
  const directory = await artifactDirectory(config, "compare-aa");
  const viewport = { width: 800, height: 600 };
  const info = manifest("compare-aa", {
    requested: "auto", actual: "hardware", webgl2: true, timer: { verified: true }, maxSamples: 4, renderer: "private-device",
  }, viewport, { bundleSha256: "abc" });
  assert.deepEqual(info, {
    schema: 1, task: "compare-aa", renderer: "auto", actual: "hardware",
    webgl2: true, gpuTimer: true, maxSamples: 4, viewport, instrumented: false, bundleSha256: "abc",
  });
  const output = report(directory, false);
  await output.save("manifest.json", info);
  await output.save("summary.json", { ok: true });
  assert.deepEqual(await readComparison(directory, info), { ok: true });
  for (const change of [{ actual: "software" }, { schema: 2 }, { bundleSha256: "def" }]) {
    await assert.rejects(readComparison(directory, { ...info, ...change }), /Incompatible/);
  }
});
