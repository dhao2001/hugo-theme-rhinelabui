import { spawn } from "node:child_process";
import { once } from "node:events";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { projectRoot } from "./paths.mjs";

// Hugo prints its watch roots, and Node includes file URLs in failing test stacks.
const roots = [projectRoot, homedir()].flatMap(path => [
  pathToFileURL(path).href, path, path.replaceAll("\\", "/"),
]);

export function redact(line) {
  for (const root of roots) {
    if (root.length > 1) line = line.replaceAll(root, "<local>");
  }
  return line;
}

export async function runChild(program, args, env) {
  const child = spawn(program, args, { env, cwd: projectRoot, stdio: ["inherit", "pipe", "pipe"] });
  for (const [stream, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    createInterface({ input: stream, crlfDelay: Infinity }).on("line", line => target.write(redact(line) + "\n"));
  }
  const [code] = await once(child, "close");
  return code ?? 1;
}
