import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { artifactDirectory, temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { manifest, readComparison, report, sanitize } from "../scripts/runtime/report.mjs";

const caps = { requested: "auto", actual: "hardware", webgl2: true, timer: { verified: true },
  maxSamples: 4, renderer: "private-device", args: ["--secret"] };
const viewport = { width: 800, height: 600 };
const data = { gpu: "private-device", userAgent: "private-agent", driverVersion: "private-driver",
  storage: { token: "secret" }, nested: [{ localStorage: { token: "secret" }, args: ["--secret"] }] };

async function fixture(t) {
  const work = await temporaryDirectory({ keepTemporary: false });
  t.after(() => work.close());
  const config = { artifacts: { directory: work.directory } };
  const directory = await artifactDirectory(config, "compare-aa");
  return { config, directory };
}

test("manifest uses only portable capabilities and rejects incompatible resumes", async t => {
  const { config, directory } = await fixture(t);
  assert.match(basename(directory), /^[\w.-]+-compare-aa-[a-zA-Z0-9]+$/);
  const info = manifest("compare-aa", caps, viewport, { bundleSha256: "abc" });
  assert.deepEqual(info, { schema: 1, task: "compare-aa", renderer: "auto", actual: "hardware",
    webgl2: true, gpuTimer: true, maxSamples: 4, viewport, instrumented: false, bundleSha256: "abc" });
  const output = report(directory, false);
  await output.save("manifest.json", info);
  await output.save("summary.json", data);
  await output.raw("boot.json", data);
  assert.deepEqual((await readdir(directory)).sort(), ["manifest.json", "summary.json"]);
  await assert.rejects(artifactDirectory(config, "compare-aa", { out: directory }), /not empty/);
  assert.equal(await artifactDirectory(config, "compare-aa", { out: directory, resume: true }), directory);
  assert.deepEqual(await readComparison(directory, info), { nested: [{}] });
  for (const change of [{ actual: "software" }, { schema: 2 }, { bundleSha256: "def" }])
    await assert.rejects(readComparison(directory, { ...info, ...change }), /Incompatible/);
});

test("raw data stays separate and nested paths are masked in summaries and logs", async t => {
  const { directory } = await fixture(t);
  const output = report(directory, true);
  await output.raw("boot.json", data);
  assert.deepEqual(JSON.parse(await readFile(join(directory, "raw/boot.json"), "utf8")), data);
  assert.deepEqual(sanitize({ ...data, paths: ["/private/sample", "C:\\Private\\sample", "file:///private/sample", "frame.png"] }),
    { nested: [{}], paths: ["<local>", "<local>", "<local>", "frame.png"] });
});

test("artifact allocation protects read-only sites and preserves numeric GPU timings", async t => {
  const { config, directory } = await fixture(t);
  await assert.rejects(artifactDirectory(config, "measure-boot", {
    out: join(directory, "nested", "output"), site: directory,
  }), /Read-only/);
  assert.deepEqual(await readdir(directory), []);
  assert.deepEqual(sanitize({ gpu: "device", frame: { gpu: { total: 12, scene: 4 } } }),
    { frame: { gpuMs: { total: 12, scene: 4 } } });
});
