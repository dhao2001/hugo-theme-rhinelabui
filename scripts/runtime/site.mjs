import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, relative, isAbsolute, sep } from "node:path";
import { mountedPath, projectPath, projectRoot, themeName, themesDir } from "./paths.mjs";
import { childEnv, runSnapshot } from "./config.mjs";
import { temporaryDirectory } from "./artifacts.mjs";

// Capture and exercise the 3D post stage independently of the example site's chosen layout.
export const cassetteConfig = "hugo.toml," + projectPath("scripts/runtime/cassette.toml");

export function hugoArgs(source = projectPath("exampleSite")) {
  return ["--source", source, "--themesDir", themesDir, "--theme", themeName];
}

export function buildSite(baseURL, dest, { source, config } = {}) {
  try {
    execFileSync("hugo", [
      ...hugoArgs(source), ...(config ? ["--config", config] : []),
      "--destination", dest, "--baseURL", baseURL, "--quiet",
    ], { cwd: projectRoot, env: childEnv(), stdio: "pipe" });
  } catch (error) {
    throw Error(error.code === "ENOENT" ? "Hugo not found" : "Hugo build failed. Check npm run site:build.");
  }
}

const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".xml": "application/xml", ".glb": "model/gltf-binary",
  ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain",
};

export async function serve(dir, mount = "/") {
  const root = await realpath(dir);
  async function read(path) {
    let file = join(root, path);
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    file = await realpath(file);
    const rel = relative(root, file);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw Error("Outside site");
    return { body: await readFile(file), type: types[extname(file)] ?? "application/octet-stream" };
  }
  const server = createServer(async (req, res) => {
    const path = mountedPath(req.url, mount);
    const file = path === null ? null : await read(path).catch(() => null);
    const response = file ?? await read("404.html").catch(() => ({ type: types[".html"], body: "not found" }));
    res.writeHead(file ? 200 : 404, { "content-type": response.type });
    res.end(response.body);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return {
    server, origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

export async function createSite(mount = "/", options) {
  const cachedDir = !options?.source ? runSnapshot().siteCache?.[`${mount}|${options?.config ?? ""}`] : undefined;
  if (cachedDir) {
    const http = await serve(cachedDir, mount);
    return { directory: cachedDir, origin: http.origin, close: http.close };
  }
  const work = await temporaryDirectory();
  try {
    buildSite(mount, work.directory, options);
    const http = await serve(work.directory, mount);
    return {
      directory: work.directory, origin: http.origin,
      async close() {
        try { await http.close(); } finally { await work.close(); }
      },
    };
  } catch (error) {
    await work.close();
    throw error;
  }
}
