import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";

test("parallel temporary sites have independent ownership and idempotent cleanup", async t => {
  const [first, second] = await Promise.all([1, 2].map(() => temporaryDirectory({ keepTemporary: false })));
  t.after(() => Promise.all([first.close(), second.close()]));
  const owned = first.directory;
  assert.notEqual(owned, second.directory);
  const marker = join(second.directory, "marker");
  await writeFile(marker, "preserved");
  first.directory = second.directory;
  await first.close();
  await first.close();
  assert.equal(existsSync(owned), false);
  assert.equal(await readFile(marker, "utf8"), "preserved");
  await second.close();
  assert.equal(existsSync(second.directory), false);
});
