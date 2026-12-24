import { execFileSync } from "node:child_process";
import { copyFile, readFile, rename, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { projectPath } from "../runtime/paths.mjs";

export const viewport = { width: 2560, height: 1440 };
const desktop = { width: 1280, height: 800 };
const tablet = { width: 760, height: 1024 };
const portrait = { width: 1440, height: 2560 };
const article = "/posts/docker-rootless/";
const timeout = 600000;

// Stage every replacement first. Roll back both overwrites and new files on failure.
async function publish(work, files) {
  const target = projectPath("static/rhine");
  const stage = await mkdtemp(join(target, ".posters-"));
  const installed = [];
  try {
    for (const file of files) await copyFile(join(work, file), join(stage, file));
    for (const file of files) {
      const dest = join(target, file);
      let backup = join(stage, file + ".bak");
      try { await copyFile(dest, backup); }
      catch (error) {
        if (error.code !== "ENOENT") throw error;
        backup = null;
      }
      await rename(join(stage, file), dest);
      installed.push({ dest, backup });
    }
  } catch (error) {
    for (const { dest, backup } of installed.reverse()) {
      if (backup) await rename(backup, dest);
      else await rm(dest);
    }
    throw error;
  } finally { await rm(stage, { recursive: true, force: true }); }
}

async function encode(page, png, out, width, height) {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", png, "-vf", `scale=${width}:${height}:flags=lanczos`,
    "-c:v", "libwebp", "-preset", "picture", "-quality", "82", "-compression_level", "6", out]);
  const webp = await readFile(out);
  const valid = await page.evaluate(async ({ data, width, height }) => {
    const image = new Image();
    image.src = "data:image/webp;base64," + data;
    await image.decode();
    return image.naturalWidth === width && image.naturalHeight === height;
  }, { data: webp.toString("base64"), width, height });
  if (!valid || webp.toString("ascii", 8, 12) !== "WEBP") throw Error("Invalid poster " + out);
}

async function capture(page, origin, prefix, theme, work, output) {
  const post = prefix !== "poster";
  const stacked = prefix === "poster-post-portrait";
  const size = stacked ? portrait : viewport;
  await page.goto(origin + (post ? article : "/") + "?rl-debug=perf");
  await page.waitForFunction(detail => document.documentElement.classList.contains("rl-live") &&
    (!detail || window.__rlScene.rotorsReady()), post, { timeout });
  let layout;
  if (post) {
    // Invert object-fit: cover at the reference viewport. Keep the stage
    // centre fixed as the extra edges crop around the CSS object-position.
    const reference = stacked ? tablet : desktop;
    const slot = await page.evaluate(() => window.__rlScene.showcase());
    const scale = Math.min(size.width / reference.width, size.height / reference.height);
    const x = stacked ? .5 : .22;
    const y = stacked ? .296 : .45;
    layout = { kind: "post", articleLayout: "cassette", showcase: {
      left: slot.left * scale + (size.width - reference.width * scale) * x,
      top: slot.top * scale + (size.height - reference.height * scale) * y,
      width: slot.width * scale, height: slot.height * scale,
    } };
    await page.setViewportSize(size);
    await page.waitForFunction(height => document.querySelector("#rl-scene canvas").height === height,
      size.height * 1.5, { timeout });
  }
  await page.addStyleTag({ content: "body > :not(#rl-scene){visibility:hidden!important}" });
  const frame = await page.evaluate(options => window.__rlScene.capture(options),
    { dark: theme === "dark", time: 60, blankLabel: post, layout });
  output.log({ prefix, theme, layout, renderQuality: frame.renderQuality, msaa: frame.msaa });
  const stem = prefix + "-" + theme;
  const png = join(work, stem + ".png");
  const pixels = await page.locator("#rl-scene").screenshot({ path: png, timeout });
  const width = size.width * 1.5, height = size.height * 1.5;
  if (pixels.readUInt32BE(16) !== width || pixels.readUInt32BE(20) !== height ||
      frame.msaa !== 4 || frame.captureScale !== 1) throw Error("Unexpected capture settings for " + stem);
  const files = [stem + "-4k.webp", stem + ".webp"];
  await encode(page, png, join(work, files[0]), width, height);
  await encode(page, png, join(work, files[1]), width / 2, height / 2);
  return files;
}

export async function run({ browser, server: { origin }, work, directory, output, cli }) {
  const files = [];
  for (const prefix of ["poster", "poster-post", "poster-post-portrait"]) {
    for (const theme of ["dark", "light"]) {
      const context = await browser.newContext({
        viewport: prefix.endsWith("portrait") ? tablet : prefix === "poster-post" ? desktop : viewport, deviceScaleFactor: 1.5,
      });
      try {
        await context.addInitScript(theme => {
          sessionStorage.setItem("rl-booted", "1");
          localStorage.setItem("rl-settings", JSON.stringify({ theme, quality: "high", antialias: "4x", transmission: "full" }));
        }, theme);
        files.push(...await capture(await context.newPage(), origin, prefix, theme, work, output));
      } finally { await context.close(); }
    }
  }
  if (cli.write) await publish(work, files);
  else for (const file of files) await copyFile(join(work, file), join(directory, file));
  await output.save("summary.json", { files, published: !!cli.write });
}
