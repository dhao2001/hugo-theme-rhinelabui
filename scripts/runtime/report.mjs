import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { redact } from "./process.mjs";

const privateField = /^(gpu|gpuName|driver|driverVersion|userAgent|ua|storage|localStorage|args|extraArgs|launchArgs|rendererName)$/i;

export function sanitize(value) {
  if (typeof value === "string")
    return redact(value).replace(/(^|[\s('"=])(?:file:\/\/|[a-z]:[\\/]|\/(?=\S)|\\\\)[^"'\n]*/gi, "$1<local>");
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== "object") return value;
  // Preserve numeric per-pass query results separately from the renderer string.
  const { gpu } = value;
  const timings = Number.isFinite(gpu?.total) && Object.values(gpu).every(Number.isFinite);
  return Object.fromEntries(Object.entries(timings ? { ...value, gpuMs: gpu } : value)
    .filter(([key, item]) => !privateField.test(key) &&
      (key !== "renderer" || ["auto", "hardware", "software"].includes(item)))
    .map(([key, item]) => [key, sanitize(item)]));
}

export function manifest(task, caps, viewport, { instrumented = false, bundleSha256, chromium } = {}) {
  return {
    schema: 1, task, renderer: caps.requested, actual: caps.actual, webgl2: caps.webgl2,
    gpuTimer: caps.timer.verified, maxSamples: caps.maxSamples, viewport, instrumented,
    ...(bundleSha256 && { bundleSha256 }), ...(chromium && { chromium }),
  };
}

export async function readComparison(directory, expected) {
  const read = async file => JSON.parse(await readFile(join(directory, file), "utf8"));
  const prior = await read("manifest.json");
  if (!isDeepStrictEqual(prior, expected)) throw Error("Incompatible comparison environment or bundle version");
  return read("summary.json");
}

export function report(directory, saveRaw) {
  const raw = join(directory, "raw");
  let warned = false;
  const write = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n");
  return {
    saveRaw,
    log: value => console.log(JSON.stringify(sanitize(value))),
    save: (file, value) => write(join(directory, file), sanitize(value)),
    async raw(file, value) {
      if (!saveRaw) return;
      if (!warned) {
        console.warn("Warning: raw/ may contain device information and private data.");
        warned = true;
        await mkdir(raw, { recursive: true, mode: 0o700 });
      }
      await write(join(raw, file), value);
    },
  };
}
