import { join } from "node:path";
import { buildTocSites } from "../runtime/toc.mjs";

export const viewport = {
  sidebar: { width: 1920, height: 1080 }, desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 },
};

export async function run({ browser, work, directory, output }) {
  const sites = {};
  const files = [];
  try {
    await buildTocSites(work, sites);
    for (const theme of ["dark", "light"]) for (const [device, size] of Object.entries(viewport))
    for (const enabled of [true, false]) {
      const capture = await browser.newContext({ viewport: size, javaScriptEnabled: true });
      await capture.addInitScript(theme => {
        sessionStorage.setItem("rl-booted", "1");
        localStorage.setItem("rl-settings", JSON.stringify({ theme, fullEffects: "off", motion: "reduced" }));
      }, theme);
      try {
        const shot = await capture.newPage();
        await shot.goto(`${sites["numbered-ul"].origin}/posts/toc-fixtures/${enabled ? "force-on" : "force-off"}/`);
        await shot.locator(`html.js[data-rl-theme="${theme}"]`).waitFor();
        await shot.locator("html.rl-lite").waitFor();
        await shot.locator("#rl-poster").evaluate(img => img.decode());
        if (device === "sidebar") await shot.locator(".rl-toc summary").click();
        const file = `${theme}-${device}-${enabled ? "on" : "off"}.png`;
        await shot.screenshot({ path: join(directory, file) });
        files.push(file);
      } finally { await capture.close(); }
    }
    await output.save("summary.json", { files });
  } finally { await Promise.all(Object.values(sites).map(site => site.close())); }
}
