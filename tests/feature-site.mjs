import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { temporaryDirectory } from "../scripts/runtime/artifacts.mjs";
import { buildSite, launch, openPage, serve } from "./harness.mjs";

let sharedBrowser;
function getSharedBrowser() {
  if (!sharedBrowser) {
    sharedBrowser = launch().catch(error => {
      sharedBrowser = undefined;
      throw error;
    });
  }
  return sharedBrowser;
}
after(async () => {
  const browser = await sharedBrowser?.catch(() => undefined);
  sharedBrowser = undefined;
  await browser?.close();
});

const baseConfig = String.raw`locale = "zh-CN"
defaultContentLanguage = "zh"
title = "Feature tests"
theme = "hugo-theme-rhinelabui"
hasCJKLanguage = true

[pagination]
  pagerSize = 12

[outputs]
  home = ["HTML", "RSS", "ArchiveIndex"]

[search]
  enable = true
  fragments = true
  facets = ["tags", "categories"]

[markup.highlight]
  noClasses = false
  lineNos = false
[markup.tableOfContents]
  startLevel = 2
  endLevel = 3
[markup.goldmark.parser]
  wrapStandAloneImageWithinParagraph = false
[markup.goldmark.extensions.passthrough]
  enable = true
  [markup.goldmark.extensions.passthrough.delimiters]
    block = [["\\[", "\\]"], ["$$", "$$"]]
    inline = [["\\(", "\\)"]]

[taxonomies]
  tag = "tags"
  category = "categories"

[params]
  mainSections = ["posts", "notes", "projects"]

[[menus.main]]
  name = "档案"
  pageRef = "/"
  weight = 10
[[menus.main]]
  name = "标签"
  pageRef = "/tags"
  weight = 20
`;

export async function featureSite(t, config = baseConfig) {
  const work = await temporaryDirectory();
  t.after(() => work.close());
  const source = join(work.directory, "source");
  const dest = join(work.directory, "public");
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
  let origin = site.origin;
  if (!origin) {
    await mkdir(site.dest, { recursive: true });
    const server = await serve(site.dest, "/blog/");
    origin = server.origin;
    t.after(() => server.close());
    site.build(origin + "/blog/");
  }
  const base = origin + "/blog/";
  const browser = await getSharedBrowser();
  const { context, page, errors } = await openPage(browser, options);
  t.after(() => context.close());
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
