// Bundles the TypeScript islands into assets/rhine/js/ for Hugo's resource pipeline.
// Output is committed so theme users do not need Node.
import * as esbuild from "esbuild";
import { pathToFileURL } from "node:url";

/** Each entry is an independent ESM bundle; shell loads scene/boot via dynamic import(url). */
const options = {
  entryPoints: {
    shell: "src/shell/index.ts",
    scene: "src/scene/index.ts",
    boot: "src/boot/index.ts",
  },
  outdir: "assets/rhine/js",
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  sourcemap: false,
  legalComments: "eof",
  logLevel: "info",
  loader: { ".glsl": "text" },
};

// The head uses this tiny classic script before any body content can paint.
const preflight = {
  ...options,
  entryPoints: ["src/shell/preflight.ts"],
  outdir: undefined,
  outfile: "assets/rhine/js/preflight.js",
  format: "iife",
  minify: true,
  sourcemap: false,
};

export const releaseConfigs = [options, preflight];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--watch")) {
    const debug = { ...options, minify: false, sourcemap: "inline" };
    const contexts = await Promise.all([debug, preflight].map(value => esbuild.context(value)));
    await Promise.all(contexts.map(ctx => ctx.watch()));
  } else {
    await Promise.all(releaseConfigs.map(value => esbuild.build(value)));
  }
}
