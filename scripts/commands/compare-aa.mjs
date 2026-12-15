import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { join, relative, dirname, sep } from "node:path";
import { openPage } from "../runtime/page.mjs";
import { assertCamera, select } from "./tools.mjs";

const modes = ["off", "2x", "4x"];
export const viewport = { width: 1920, height: 1080 };
const initialViewport = { width: 480, height: 270 };
const timeout = 900000;
const time = 60;
const motionStep = 1 / 15;
// Coordinates are in original screenshot pixels; enlarged assets use no smoothing.
const scenes = [
  { name: "archive-dark", dark: true, crop: { name: "thin-ribs", x: 640, y: 300, width: 480, height: 360, scale: 3 } },
  { name: "archive-light", dark: false, crop: { name: "thin-ribs", x: 640, y: 300, width: 480, height: 360, scale: 3 } },
  { name: "archive-distant", dark: true, distant: true, crop: { name: "distance", x: 720, y: 16, width: 480, height: 300, scale: 4 } },
  { name: "idle-wave", dark: true, motion: true },
  { name: "post-detail", dark: true, detail: true, crop: { name: "card-edge", x: 20, y: 270, width: 780, height: 600, scale: 2 } },
];

export const choices = { scenes: scenes.map(scene => scene.name), modes };

export async function run({ browser, directory, server, output, cli, previous }) {
  const selectedScenes = select(cli.scenes, choices.scenes);
  const selectedModes = select(cli.modes, modes);
  const motionFrames = Number(cli["motion-frames"] ?? previous?.metadata.motion.frames ?? 8);
  assert.ok(Number.isSafeInteger(motionFrames) && motionFrames >= 0, "--motion-frames must be a nonnegative integer");
  const qualitySwitch = !cli["no-quality-switch"];
  const composeOnly = !!cli.input;
  if (previous && previous.metadata?.schema !== 2) throw Error("Incompatible AA summary");
  const metadata = {
    schema: 2, generatedAt: new Date().toISOString(), viewport, initialViewport,
    quality: "high", transmission: "full", modes, staticTime: time,
    motion: { startTime: time, stepSeconds: motionStep, frames: motionFrames },
    selectedScenes, selectedModes, qualitySwitch,
    timingNote: "SwiftShader timings are relative software-renderer measurements, not hardware GPU predictions.",
    crops: Object.fromEntries(scenes.filter(scene => scene.crop).map(scene => [scene.name, scene.crop])),
  };
  const captures = previous?.captures?.filter(result =>
    composeOnly || !selectedScenes.includes(result.scene) || !selectedModes.includes(result.aa)) ?? [];
  const warmups = previous?.warmups?.filter(result => composeOnly || !selectedModes.includes(result.aa)) ?? [];
  const sheets = composeOnly ? [] : previous?.sheets?.filter(result => !selectedScenes.includes(result.scene)) ?? [];
  for (const { file } of captures) {
    if (!/^(?:[a-z-]+-(?:off|[24]x)|idle-wave\/(?:off|[24]x)\/frame-\d+)\.png$/.test(file))
      throw Error("Invalid capture path");
    if (composeOnly) {
      await mkdir(dirname(join(directory, file)), { recursive: true });
      await copyFile(join(cli.input, file), join(directory, file));
    }
  }
  const localFile = file => relative(directory, file).split(sep).join("/");
  async function save() {
    const data = { metadata, warmups, captures, sheets };
    await output.save("summary.json", data);
    await output.raw("timings.json", data);
  }
  for (const aa of composeOnly ? [] : selectedModes) {
    const { context, page, errors } = await openPage(browser, { quality: "high", viewport: initialViewport });
    try {
      page.setDefaultTimeout(timeout);
      page.setDefaultNavigationTimeout(timeout);
      await context.addInitScript(() => {
        localStorage.setItem("rl-settings", JSON.stringify({
          quality: "high", theme: "dark", transmission: "full", motion: "full", antialias: "off",
        }));
      });
      const url = `${server.origin}/?rl-debug=perf`;
      await page.goto(url);
      await page.waitForFunction(() => {
        if (document.documentElement.classList.contains("rl-live")) return true;
        if (performance.getEntriesByName("rl:scene built").length && !document.querySelector("#rl-scene canvas"))
          throw new Error("Prepared scene was removed");
        return false;
      }, null, { timeout });
      const programsAtReveal = await page.evaluate(() => window.__rlPerf().programs);
      const initial = await page.evaluate(options => window.__rlScene.capture(options), { dark: true, time });
      assert.equal(initial.renderQuality.msaa, 0, `${aa}: start from off`);
      assert.equal(initial.programsAfter, programsAtReveal, `${aa}: prepared off baseline`);
      await page.locator('[data-rl-action="settings"]').click();
      await page.locator('select[name="antialias"]').selectOption(aa);
      await page.keyboard.press("Escape");
      const samples = aa === "off" ? 0 : Number(aa[0]);
      await page.waitForFunction(samples => window.__rlPerf().state.msaa === samples, samples, { timeout });
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("rl-settings")).antialias), aa);
      const warm = await page.evaluate(options => window.__rlScene.capture(options), { dark: true, time });
      assert.equal(warm.renderQuality.msaa, samples, `${aa}: setting applied`);
      assert.equal(warm.programsBefore, programsAtReveal, `${aa}: AA setting does not compile programs`);
      assert.equal(warm.programsAfter, programsAtReveal, `${aa}: warmed capture does not compile programs`);
      const warmup = { aa, url, programsAtReveal, baseline: initial, initial: warm, switches: [] };
      if (qualitySwitch) {
        // Compiling a new tier may add programs during its hidden preparation,
        // but its first visible deterministic capture must not compile any.
        for (const quality of ["medium", "high", "medium", "high"]) {
          await page.locator('[data-rl-action="settings"]').click();
          await page.locator('select[name="quality"]').selectOption(quality);
          await page.keyboard.press("Escape");
          await page.waitForFunction(quality => {
            const probe = window.__rlPerf();
            const render = JSON.parse(probe.state.renderQuality);
            return probe.state.quality === quality && render.shadows === (quality === "high" ? 2048 : 1024);
          }, quality, { timeout });
          const capture = await page.evaluate(options => window.__rlScene.capture(options), { dark: true, time });
          assert.equal(capture.renderQuality.msaa, samples, `${quality}: AA setting overrides tier default`);
          assert.equal(capture.programsBefore, capture.programsAfter, `${aa}/${quality}: no live shader compilation`);
          warmup.switches.push({ quality, ...capture });
        }
        assert.equal(warmup.switches[2].programsAfter, warmup.switches[1].programsAfter, `${aa}: repeated tier switch reuses programs`);
        assert.equal(warmup.switches[3].programsAfter, warmup.switches[1].programsAfter, `${aa}: high restoration reuses programs`);
      }
      const programs = await page.evaluate(() => window.__rlPerf().programs);
      warmup.programsAfterWarmup = programs;
      warmups.push(warmup);
      await save();
      await page.setViewportSize(viewport);
      await page.addStyleTag({ content: "#rl-perf { display:none!important } .rl-clock { visibility:hidden!important }" });
      for (const scene of scenes) {
        if (!selectedScenes.includes(scene.name) || scene.motion && !motionFrames) continue;
        if (scene.detail) {
          // The settings trigger retains keyboard focus after quality checks;
          // Enter would reopen settings rather than activate the archive.
          await page.locator(".rl-read-file").evaluate(link => link.click());
          await page.locator("article.rl-reader").waitFor();
        }
        await page.evaluate(dark => document.documentElement.dataset.rlTheme = dark ? "dark" : "light", scene.dark);
        const count = scene.motion ? motionFrames : 1;
        for (let phase = 0; phase < count; phase++) {
          const frozenTime = time + (scene.motion ? phase * motionStep : 0);
          const options = { dark: scene.dark, hover: false, time: frozenTime, distant: !!scene.distant };
          const started = performance.now();
          const capture = await page.evaluate(options => window.__rlScene.capture(options), options);
          const captureWallMs = performance.now() - started;
          const probe = await page.evaluate(() => window.__rlPerf());
          const label = `${scene.name}/${aa}/${phase}`;
          assert.equal(capture.renderQuality.msaa, samples, `${label}: capture samples`);
          assert.equal(probe.state.msaa, samples, `${label}: perf samples`);
          assert.equal(probe.state.mode, scene.detail ? "detail" : "archive", `${label}: scene mode`);
          assert.equal(probe.state.quality, "high", `${label}: high quality`);
          assert.equal(capture.hovered, false, `${label}: no hover`);
          assert.equal(capture.programsBefore, programs, `${label}: no programs since warmup`);
          assert.equal(capture.programsAfter, programs, `${label}: no live shader compilation`);
          assert.equal(capture.captureScale, 1, `${label}: full transmission`);
          assert.equal(capture.renderQuality.width, viewport.width, `${label}: actual render width`);
          assert.equal(capture.renderQuality.height, viewport.height, `${label}: actual render height`);
          assert.equal(capture.renderQuality.sceneSamples, samples, `${label}: scene samples`);
          assert.deepEqual(capture.renderQuality.composerSamples, [0, 0], `${label}: single-sampled composer`);
          assert.deepEqual(probe.viewport, { ...viewport, dpr: 1 }, `${label}: unscaled viewport`);
          const peers = captures.filter(result => result.scene === scene.name && result.phase === phase && result.time === frozenTime && result.aa !== aa);
          for (const peer of peers) assertCamera(capture.camera, peer.camera, `${label}: matched ${peer.aa} camera`);
          const file = scene.motion
            ? join(directory, "idle-wave", aa, `frame-${String(phase).padStart(3, "0")}.png`)
            : join(directory, `${scene.name}-${aa}.png`);
          if (scene.motion) await mkdir(join(directory, "idle-wave", aa), { recursive: true });
          await page.screenshot({ path: file, timeout, animations: "disabled" });
          const result = {
            scene: scene.name, aa, phase, time: frozenTime, kind: scene.motion ? "motion" : "static",
            file: localFile(file), url, options, ...capture, captureWallMs,
            gpuTimer: probe.gpuTimer, gpu: probe.gpu, viewport: probe.viewport,
          };
          const old = captures.findIndex(item => item.scene === scene.name && item.aa === aa && item.phase === phase);
          if (old < 0) captures.push(result); else captures[old] = result;
          await save();
          output.log({ scene: scene.name, aa, phase, time: frozenTime, frame: capture.frame, captureWallMs });
        }
      }
      assert.deepEqual(errors, [], `${aa}: browser errors`);
    } finally { await context.close(); }
  }

  // Canvas compositing uses the existing browser, without image dependencies.
  const composite = await browser.newPage();
  try {
    for (const scene of scenes) {
      if (!selectedScenes.includes(scene.name)) continue;
      const count = scene.motion ? motionFrames : 1;
      for (let phase = 0; phase < count; phase++) {
        const frozenTime = time + (scene.motion ? phase * motionStep : 0);
        const triple = modes.map(aa => captures.find(result => result.scene === scene.name && result.aa === aa && result.phase === phase && result.time === frozenTime));
        if (triple.some(result => !result)) {
          console.log(`Skipping incomplete triple ${scene.name}/${phase}. Resume with the missing --modes.`);
          continue;
        }
        for (const result of triple) assertCamera(result.camera, triple[0].camera, `${scene.name}/${phase}: contact sheet cameras match`);
        const images = await Promise.all(triple.map(async result => ({
          aa: result.aa, src: `data:image/png;base64,${(await readFile(join(directory, result.file))).toString("base64")}`,
        })));
        const rendered = await composite.evaluate(async ({ images, scene, phase, frozenTime }) => {
          const decoded = await Promise.all(images.map(async image => {
            const source = new Image(); source.src = image.src; await source.decode();
            if (source.width !== 1920 || source.height !== 1080) throw new Error("Expected 1920x1080 originals");
            return { ...image, source };
          }));
          function draw(crop) {
            const width = crop ? crop.width * crop.scale : 1920;
            const height = crop ? crop.height * crop.scale : 1080;
            const header = 48;
            const canvas = document.createElement("canvas");
            canvas.width = width * 3; canvas.height = height + header;
            const ctx = canvas.getContext("2d");
            ctx.imageSmoothingEnabled = false;
            ctx.fillStyle = "#16191e"; ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.font = "20px monospace"; ctx.fillStyle = "#ffffff";
            const crops = [];
            for (const [i, image] of decoded.entries()) {
              const caption = `${image.aa.toUpperCase()} | ${scene.name} | t=${frozenTime.toFixed(6)}s | phase ${phase}`;
              ctx.fillText(caption, i * width + 16, 31);
              if (crop) {
                ctx.drawImage(image.source, crop.x, crop.y, crop.width, crop.height, i * width, header, width, height);
                const detail = document.createElement("canvas"); detail.width = width; detail.height = height;
                const detailCtx = detail.getContext("2d"); detailCtx.imageSmoothingEnabled = false;
                detailCtx.drawImage(image.source, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
                crops.push({ aa: image.aa, png: detail.toDataURL("image/png").split(",")[1] });
              } else ctx.drawImage(image.source, i * width, header);
            }
            return { png: canvas.toDataURL("image/png").split(",")[1], crops };
          }
          return { original: draw(null), detail: scene.crop ? draw(scene.crop) : null };
        }, { images, scene, phase, frozenTime });
        const stem = scene.motion ? join(directory, "idle-wave", `frame-${String(phase).padStart(3, "0")}`) : join(directory, scene.name);
        const file = `${stem}-triple.png`;
        await writeFile(file, Buffer.from(rendered.original.png, "base64"));
        const sheet = { scene: scene.name, phase, time: frozenTime, file };
        if (rendered.detail) {
          sheet.crop = scene.crop;
          sheet.detail = `${stem}-${scene.crop.name}-${scene.crop.scale}x-triple.png`;
          await writeFile(sheet.detail, Buffer.from(rendered.detail.png, "base64"));
          for (const detail of rendered.detail.crops)
            await writeFile(`${stem}-${detail.aa}-${scene.crop.name}-${scene.crop.scale}x.png`, Buffer.from(detail.png, "base64"));
        }
        sheet.file = localFile(file);
        if (sheet.detail) sheet.detail = localFile(sheet.detail);
        sheets.push(sheet);
        await save();
      }
    }
  } finally { await composite.close(); }
  await save();
}
