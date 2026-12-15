import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPage } from "../runtime/page.mjs";
import { assertCamera, select } from "./tools.mjs";

export const viewport = { width: 1920, height: 1080 };
const scenes = [
  ["archive-dark", true, false], ["archive-light", false, false],
  ["selected-hover", true, true], ["post-detail", true, false],
];

export const choices = { scenes: scenes.map(([scene]) => scene), modes: ["full", "half"] };

export async function run({ browser, directory, server, cli, output, previous = [] }) {
  const selectedScenes = select(cli.scenes, choices.scenes);
  const selectedModes = select(cli.modes, choices.modes);
  const results = previous.filter(item => !selectedScenes.includes(item.scene) || !selectedModes.includes(item.glass));
  const { context, page, errors } = await openPage(browser, {
    quality: "high", viewport: { width: 480, height: 270 },
  });
  page.setDefaultTimeout(900000);
  await context.addInitScript(() => {
    localStorage.setItem("rl-settings", JSON.stringify({ quality: "high", theme: "dark" }));
  });
  await page.goto(server.origin + "/?rl-debug=perf", { timeout: 900000 });
  await page.waitForFunction(() => {
    if (document.documentElement.classList.contains("rl-live")) return true;
    if (performance.getEntriesByName("rl:scene built").length && !document.querySelector("#rl-scene canvas"))
      throw new Error("Prepared scene was removed");
    return false;
  }, null, { timeout: 900000 });
  await page.setViewportSize(viewport);
  await page.addStyleTag({ content: "#rl-perf { display:none!important } .rl-clock { visibility:hidden!important }" });
  const composite = await context.newPage();
  for (const [scene, dark, hover] of scenes) {
    if (!selectedScenes.includes(scene)) continue;
    if (scene === "post-detail") {
      await page.keyboard.press("Enter");
      await page.locator("article.rl-reader").waitFor();
      // The debug capture snaps the existing detail target; no timed sleeps.
    }
    await page.evaluate(dark => document.documentElement.dataset.rlTheme = dark ? "dark" : "light", dark);
    let camera = results.find(result => result.scene === scene)?.camera;
    for (const glass of choices.modes) {
      if (!selectedModes.includes(glass)) continue;
      await page.locator('[data-rl-action="settings"]').click();
      await page.locator('select[name="transmission"]').selectOption(glass);
      await page.keyboard.press("Escape");
      const result = await page.evaluate(options => window.__rlScene.capture(options), { dark, hover, time: 60 });
      assert.equal(result.hovered, hover, `${scene}: requested hover is present`);
      assert.equal(result.programsBefore, result.programsAfter, `${scene}/${glass}: no live shader compilation`);
      if (camera) assertCamera(result.camera, camera, `${scene}: matched camera`);
      camera = result.camera;
      const file = join(directory, `${scene}-${glass}.png`);
      await page.screenshot({ path: file, timeout: 900000, animations: "disabled" });
      const probe = await page.evaluate(() => window.__rlPerf());
      results.push({ scene, glass, file: `${scene}-${glass}.png`, ...result, gpuTimer: probe.gpuTimer, gpu: probe.gpu, viewport: probe.viewport });
      output.log({ scene, glass, captureScale: result.captureScale });
    }
    if (!choices.modes.every(mode => results.some(item => item.scene === scene && item.glass === mode))) continue;
    const images = await Promise.all(choices.modes.map(async glass =>
      `data:image/png;base64,${(await readFile(join(directory, `${scene}-${glass}.png`))).toString("base64")}`));
    const png = await composite.evaluate(async images => {
      const canvas = document.createElement("canvas");
      canvas.width = 3840; canvas.height = 1080;
      const ctx = canvas.getContext("2d");
      for (const [i, src] of images.entries()) {
        const image = new Image(); image.src = src; await image.decode();
        ctx.drawImage(image, i * 1920, 0);
      }
      return canvas.toDataURL("image/png").split(",")[1];
    }, images);
    await writeFile(join(directory, `${scene}-pair.png`), Buffer.from(png, "base64"));
  }
  assert.deepEqual(errors, []);
  await output.save("summary.json", results);
  await output.raw("timings.json", results);
  await context.close();
}
