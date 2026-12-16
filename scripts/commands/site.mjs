import { runChild } from "../runtime/process.mjs";
import { childEnv } from "../runtime/config.mjs";
import { hugoArgs } from "../runtime/site.mjs";

export async function site(build, args) {
  const flags = build ? ["--minify"] : ["server", "--renderToMemory", "--bind", "127.0.0.1", "--port", "1313"];
  return runChild("hugo", [...flags, ...hugoArgs(), ...args], childEnv());
}
