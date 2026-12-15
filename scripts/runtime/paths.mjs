import { basename, dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));
export const themesDir = dirname(projectRoot);
export const themeName = basename(projectRoot);
export const projectPath = (...parts) => join(projectRoot, ...parts);

// Inspect the raw request target before URL normalization can erase dot segments.
export function mountedPath(target, mount = "/") {
  let path;
  try { path = decodeURIComponent(target.split(/[?#]/, 1)[0]); }
  catch { return null; }
  if (!path.startsWith("/") || /[\\:\0]/.test(path) || path.split("/").includes("..")) return null;
  const prefix = posix.join("/", mount, "/");
  path = posix.normalize(path);
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}
