import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { projectPath } from "../scripts/runtime/paths.mjs";
import { buildSite, launch, openPage, serve } from "./harness.mjs";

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

export async function featurePage(t, site, mocks = {}, options = {}) {
  await mkdir(site.dest, { recursive: true });
  const server = await serve(site.dest, "/blog/");
  const { origin } = server;
  t.after(() => server.close());
  const base = origin + "/blog/";
  site.build(base);
  const browser = await launch();
  t.after(() => browser.close());
  const { page, errors } = await openPage(browser, options);
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const requests = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/blog/mock/")) return route.continue();
    const name = url.pathname.slice("/blog/mock/".length);
    requests.push(name);
    const body = mocks[name];
    if (typeof body === "function") return body(route);
    if (body == null) return route.abort();
    return route.fulfill({ contentType: name.endsWith(".css") ? "text/css" : "text/javascript", body });
  });
  return { base, page, errors, requests };
}
