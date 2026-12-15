import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { releaseConfigs } from "./build.mjs";

for (const cfg of releaseConfigs) {
  const { outputFiles } = await build({ ...cfg, write: false, logLevel: "silent" });
  for (const { path, contents } of outputFiles) {
    const current = await readFile(path).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!current?.equals(contents)) {
      console.error(basename(path), current ? "differs" : "missing");
      process.exitCode = 1;
    }
  }
}
if (process.exitCode) console.error("Build artifacts are out of date. Run npm run build.");
