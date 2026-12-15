import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { projectPath } from "../scripts/runtime/paths.mjs";
import { buildSite } from "./harness.mjs";

export async function featureSite(t) {
  const work = await temporaryDirectory();
  t.after(() => work.close());
  const source = join(work.directory, "source");
  const dest = join(work.directory, "public");
  const config = await readFile(projectPath("exampleSite/hugo.toml"), "utf8");
  async function put(path, value) {
    const file = join(source, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, value);
  }
  await put("hugo.toml", config);
  return {
    put, config, dest,
    build: (base = "https://example.org/blog/") => buildSite(base, dest, { source }),
    read: path => readFile(join(dest, path), "utf8"),
  };
}
