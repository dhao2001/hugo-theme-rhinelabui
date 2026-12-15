import { execFileSync } from "node:child_process";
import { copyFile, readFile, rename, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { projectPath } from "../runtime/paths.mjs";

export const viewport = { width: 2560, height: 1440 };

// Stage on the destination filesystem and restore the first file if the second rename fails.
async function publish(work, files) {
  const target = projectPath("static/rhine");
  const stage = await mkdtemp(join(target, ".posters-"));
  try {
    for (const file of files) await copyFile(join(work, file), join(stage, file));
    const first = join(target, files[0]);
    const backup = join(stage, "original.webp");
    await copyFile(first, backup);
    await rename(join(stage, files[0]), first);
    try { await rename(join(stage, files[1]), join(target, files[1])); }
    catch (error) {
      await rename(backup, first);
      throw error;
    }
  } finally { await rm(stage, { recursive: true, force: true }); }
}

export async function run({ browser, server: { origin }, work, directory, output, cli }) {
  const files = [];
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1.5 });
    await context.addInitScript(t => {
      sessionStorage.setItem("rl-booted", "1");
      localStorage.setItem("rl-settings", JSON.stringify({ theme: t, quality: "high", antialias: "4x", transmission: "full" }));
    }, theme);
    const page = await context.newPage();
    // The perf flag exposes __rlScene.capture: one paused, fully settled frame instead of a wall-clock wait.
    await page.goto(origin + "/?rl-debug=perf");
    await page.waitForFunction(() => document.documentElement.classList.contains("rl-live"), null, { timeout: 600000 });
    await page.addStyleTag({ content: "body > :not(#rl-scene){visibility:hidden!important}" });
    const frame = await page.evaluate(t => window.__rlScene.capture({ dark: t === "dark", time: 60 }), theme);
    output.log({ theme, renderQuality: frame.renderQuality, msaa: frame.msaa });
    const png = join(work, `${theme}.png`);
    await page.locator("#rl-scene").screenshot({ path: png, timeout: 600000 });
    const file = `poster-${theme}.webp`;
    const out = join(work, file);
    try {
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", png, "-vf", "scale=2560:1440:flags=lanczos",
        "-c:v", "libwebp", "-preset", "picture", "-quality", "82", "-compression_level", "6", out], { stdio: "pipe" });
    } catch { throw Error("Poster conversion failed. Check ffmpeg and libwebp."); }
    const webp = await readFile(out);
    const valid = await page.evaluate(async data => {
      const image = new Image();
      image.src = "data:image/webp;base64," + data;
      await image.decode();
      return image.width === 2560 && image.height === 1440;
    }, webp.toString("base64"));
    if (!valid || webp.toString("ascii", 8, 12) !== "WEBP") throw Error("Invalid poster");
    files.push(file);
    await context.close();
  }
  if (cli.write) await publish(work, files);
  else for (const file of files) await copyFile(join(work, file), join(directory, file));
  await output.save("summary.json", { files, published: !!cli.write });
}
