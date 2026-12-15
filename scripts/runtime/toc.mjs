import { projectRoot as root } from "./paths.mjs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { buildSite, serve } from "./site.mjs";

const prose = "A paragraph for reading and scrolling. ".repeat(100);
const body = `[Open numbered article](/posts/toc-fixtures/default/)\n\n# Outside top\n\n## Alpha\n\n${prose}\n\n#### Skipped *detail* {#skip-detail .toc-fixture}\n\n${prose}\n\n##### Beyond range {#outside}\n\n${prose}\n\n### Middle\n\n${prose}\n\n#### Leaf\n\n${prose}\n\n## Beta\n\n${prose}\n\n#### Again\n\n${prose}\n`;

export async function buildTocSites(temporary, sites) {
  const source = join(temporary, "source");
  await cp(join(root, "exampleSite"), source, {
    recursive: true,
    filter: path => !["public", "resources", ".hugo_build.lock"].includes(basename(path)),
  });
  const content = join(source, "content", "posts", "toc-fixtures");
  await mkdir(content, { recursive: true });
  for (const [slug, front, text] of [
    ["default", "", body],
    ["force-on", "toc: true\ntocNumbered: true\nnumberHeadings: true\n", body],
    ["force-off", "toc: true\ntocNumbered: false\nnumberHeadings: false\n", body],
    ["hidden", "toc: false\nnumberHeadings: true\n", body],
    ["outside-only", "", "# Top only\n\n##### Too deep\n"],
    ["no-headings", "", "Just a paragraph.\n"],
    ["leading-skip", "", "#### First deep\n\n## Root\n\n#### Child\n\n# Filtered parent\n\n## Next root\n"],
    ["escaped", "", '## 中文 & 标题 {#中文 .toc-fixture}\n\n#### Quote {id="a&b"}\n'],
  ]) {
    await writeFile(join(content, `${slug}.md`), `---\ntitle: TOC ${slug}\ndate: 2026-01-01\n${front}---\n\n${text}`);
  }
  for (const [name, ordered, params] of [
    ["baseline", false, ""],
    ["numbered-ul", false, "[params.rhine.toc]\nenable = true\nnumbered = true\nnumberHeadings = true\n"],
    ["numbered-ol", true, "[params.rhine.toc]\nenable = true\nnumbered = true\nnumberHeadings = true\n"],
    ["disabled", true, "[params.rhine.toc]\nenable = false\nnumbered = false\nnumberHeadings = false\n"],
  ]) {
    const config = join(temporary, `${name}.toml`);
    const destination = join(temporary, name);
    await writeFile(config, `[markup.tableOfContents]\nstartLevel = 2\nendLevel = 4\nordered = ${ordered}\n${params}`);
    buildSite("https://example.org/", destination, {
      source, config: `${join(source, "hugo.toml")},${config}`,
    });
    sites[name] = { destination, ...await serve(destination) };
  }
}
