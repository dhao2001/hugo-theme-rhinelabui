import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { redact } from "../scripts/runtime/process.mjs";
import { fileURLToPath } from "node:url";
import { projectPath, themeName, themesDir, mountedPath } from "../scripts/runtime/paths.mjs";
import { hugoArgs } from "../scripts/runtime/site.mjs";

test("Hugo resolves the actual checkout using its module location", () => {
  const file = fileURLToPath(new URL("../package.json", import.meta.url));
  assert.equal(projectPath("package.json"), file);
  assert.equal(join(themesDir, themeName, "package.json"), file);
  assert.deepEqual(hugoArgs(), ["--source", projectPath("exampleSite"), "--themesDir", themesDir, "--theme", themeName]);
});

test("URL mounts are POSIX paths on every host", () => {
  assert.equal(mountedPath("/blog/", "/blog/"), "");
  assert.equal(mountedPath("/blog/a//b%20c?x=1", "/blog"), "a/b c");
  assert.equal(mountedPath("/archive.json"), "archive.json");
  for (const url of ["/blogs/post", "/blog/../x", "/blog/%2e%2e%2fx", "/blog/a%5c..%5cx",
    "/blog/C:/x", "/blog/%00", "/blog/%", "/other"]) assert.equal(mountedPath(url, "/blog/"), null);
});

test("tool output hides checkout paths and file URLs", () => {
  assert.equal(redact(projectPath("package.json")).startsWith("<local>"), true);
  assert.equal(redact(import.meta.url), "<local>/tests/runtime-paths.test.mjs");
});
