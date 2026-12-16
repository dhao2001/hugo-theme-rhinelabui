import { projectRoot } from "../scripts/runtime/paths.mjs";
// Test-only clock control. Production boot exports no seeking hook.
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const bundle = build({
  stdin: { contents: `import runBoot from './src/boot/index.ts';
    import { BootSequence } from './src/boot/boot.ts';
    import { bootMotion } from './src/boot/boot-motion.ts';
    import { BOOT_TIMING, BOOT_FRAMES, BOOT_PREPARE_FRAMES, BOOT_LAYOUT } from './src/boot/boot-timing.ts';
    import { SceneManager } from './src/shell/scene.ts';
    import { Archive } from './src/shell/archive.ts';
    window.bootTest = { runBoot, BootSequence, bootMotion, BOOT_TIMING, BOOT_FRAMES, BOOT_PREPARE_FRAMES, BOOT_LAYOUT, SceneManager, Archive };`,
    resolveDir: projectRoot, loader: "ts" },
  bundle: true, write: false, format: "iife", target: "es2022",
});
const tokens = readFile(new URL("../assets/rhine/css/tokens.css", import.meta.url), "utf8");
const css = readFile(new URL("../assets/rhine/css/boot.css", import.meta.url), "utf8");

// Node cannot import the source TS directly; share the same timing exports with
// capture scripts and clock tests without adding any production test hooks.
const timingBundle = await build({
  stdin: { contents: `export { BOOT_TIMING, BOOT_FRAMES, BOOT_PREPARE_FRAMES } from './src/boot/boot-timing.ts';`,
    resolveDir: projectRoot, loader: "ts" },
  bundle: true, write: false, format: "esm", target: "es2022",
});
export const { BOOT_TIMING, BOOT_FRAMES, BOOT_PREPARE_FRAMES } = await import(
  `data:text/javascript;base64,${Buffer.from(timingBundle.outputFiles[0].text).toString("base64")}`);

export async function pauseBootClock(page) {
  const epoch = Date.UTC(2026, 0, 1);
  await page.clock.install({ time: epoch });
  // install() alone keeps advancing with real time during fixture setup and
  // assertions. Pause before creating the boot so only runFor() advances RAF.
  await page.clock.pauseAt(epoch + 1000);
}

export async function bootFixture(page, { artwork = true, operator = "JOYCE MOORE", theme = "light",
  reducedMotion = false, manual = true, logoOnly = false } = {}) {
  await page.setContent('<!doctype html><html><head></head><body><div id="rl-boot"></div></body></html>');
  await page.addStyleTag({ content: await tokens });
  await page.addStyleTag({ content: await css });
  await page.addScriptTag({ content: (await bundle).outputFiles[0].text });
  await page.evaluate(({ artwork, operator, theme, reducedMotion, manual, logoOnly }) => {
    document.documentElement.dataset.rlTheme = theme;
    const { runBoot, BootSequence } = window.bootTest;
    const host = document.getElementById("rl-boot");
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    window.bootState = { skips: 0, entries: 0, prepares: 0, phases: [], events: [], release };
    const options = { host, brand: { name: artwork ? "RHINE LAB" : "CUSTOM LAB", tagline: "BIOCHEMICAL TECHNOLOGY", system: "ANALYSIS", systemMark: "◈" },
      operator, useLetteringArt: artwork, reducedMotion, logoOnly,
      onSkip() { window.bootState.skips++; },
      onPrepare(phase) { window.bootState.prepares++; window.bootState.phases.push({ phase, time: performance.now() }); window.bootState.events.push(phase); },
      onArrayEntry() { window.bootState.entries++; return gate; } };
    if (manual) {
      // Suppress only this test instance's RAF, leaving its exact production DOM intact.
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = () => 0;
      const update = BootSequence.prototype.update;
      BootSequence.prototype.update = function (time) {
        window.bootState.sequence = this;
        return update.call(this, time);
      };
      window.bootState.handle = runBoot(options);
      window.requestAnimationFrame = raf;
      BootSequence.prototype.update = update;
      window.bootState.seek = seconds => window.bootState.sequence.update(seconds);
    } else window.bootState.handle = runBoot(options);
    window.bootState.events.push("returned");
  }, { artwork, operator, theme, reducedMotion, manual, logoOnly });
}

// Run the production boot and shell together; only the heavyweight scene module is a recording test double.
export async function sceneBootFixture(page, { boot = "always", kind = "home", reducedMotion = false, replay = false, holdModel = false, holdMount = false } = {}) {
  await page.route("https://boot.test/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><body>
      <div id="rl-swap" data-rl-kind="${kind}"></div><div id="rl-scene"></div><div id="rl-boot"></div></body></html>` });
    if (path === "/boot.js") return route.fulfill({ contentType: "text/javascript", body: `export default options => {
      const handle = window.bootTest.runBoot(options);
      window.sceneState.events.push(["boot-dom", performance.now()]);
      window.sceneState.resolveBootStarted();
      return handle;
    };` });
    if (path === "/scene.js") return route.fulfill({ contentType: "text/javascript", body: `
      window.sceneState.events.push(["module", performance.now()]);
      export default async (host, options) => {
        const state = window.sceneState;
        state.events.push(["mount", performance.now()]);
        state.resolveMounted();
        state.modelData = options.modelData ? Array.from(new Uint8Array(options.modelData)) : null;
        const ready = (async () => {
          await options.preparation?.("warm");
          state.events.push(["warm", performance.now()]);
          await options.preparation?.("settle");
          state.events.push(["target-warm", performance.now()]);
        })();
        if (state.holdMount) await state.mountGate;
        return {
          ready, waitUntilReady: () => ready,
          select() {}, setLayout() {}, setMode: async () => true, setTheme() {}, setQuality() {},
          cancelIntro() { this.reveal?.(false); this.reveal = undefined; state.resolveIntro(); state.events.push(["cancel-intro", performance.now()]); },
          setFrameRateCap() {}, setTransmission() {}, setAntialias() {}, setReducedMotion() {},
          getQuality: () => ({ level: "high", scale: 1, capture: 1, fps: 60, auto: false }),
          on: () => () => {}, pause() {}, resume() { state.events.push(["resume", performance.now()]); },
          holdIntro(reveal) { this.reveal = reveal; },
          playIntro() { state.events.push(["intro", performance.now()]); this.reveal?.(true); this.reveal = undefined; state.resolveIntro(); },
          dispose() { this.reveal?.(false); state.events.push(["dispose", performance.now()]); state.resolveDisposed(); }
        };
      };` });
    if (path.startsWith("/visit-")) return route.fulfill({ body: Buffer.from([1]) });
    if (path === "/model.glb") return route.fulfill({ contentType: "model/gltf-binary", body: Buffer.from([1, 2, 3, 4]) });
    if (path === "/archive.json") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ columns: [], records: [] }) });
    return route.abort();
  });
  await page.goto("https://boot.test/");
  await page.addStyleTag({ content: await css });
  await page.addScriptTag({ content: (await bundle).outputFiles[0].text });
  await page.evaluate(({ boot, reducedMotion, replay, holdModel, holdMount }) => {
    const state = window.sceneState = { events: [], marks: [], holdMount };
    state.bootStarted = new Promise(resolve => { state.resolveBootStarted = resolve; });
    state.modelGate = new Promise(resolve => { state.releaseModel = resolve; });
    state.mountGate = new Promise(resolve => { state.releaseMount = resolve; });
    state.mounted = new Promise(resolve => { state.resolveMounted = resolve; });
    state.intro = new Promise(resolve => { state.resolveIntro = resolve; });
    state.disposed = new Promise(resolve => { state.resolveDisposed = resolve; });
    // Playwright's clock stubs User Timing storage, so observe the real production
    // mark calls and timestamp them with the same controlled clock as RAF.
    const mark = performance.mark.bind(performance);
    performance.mark = (name, options) => {
      const startTime = options?.startTime ?? performance.now();
      state.marks.push({ name, startTime, detail: options?.detail });
      return mark(name, { ...options, startTime });
    };
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      state.events.push([`fetch:${new URL(url, location.href).pathname}`, performance.now()]);
      const response = await fetch(url, options);
      if (holdModel && new URL(url, location.href).pathname === "/model.glb") await state.modelGate;
      return response;
    };
    HTMLCanvasElement.prototype.getContext = function (type) {
      state.events.push([`context:${type}`, performance.now()]);
      return { getExtension: () => ({ loseContext() {} }) };
    };
    const settings = {
      config: { boot, liveBackground: "all", bootURL: "/boot.js", sceneURL: "/scene.js", modelURL: "/model.glb", archiveURL: "/archive.json",
        visitURL: { lighting: "/visit-lighting.bin", stock: "/visit-stock.json", hero: "/visit-hero.json" },
        brand: { name: "RHINE LAB", tagline: "SYNTHESIZE INFORMATION", system: "ANALYSIS", systemMark: "OS" }, operator: "JOYCE MOORE" },
      dark: false, quality: "high", fps: "max", transmission: "auto", antialias: "auto", reduced: reducedMotion, motionQuery: { matches: reducedMotion },
    };
    const archive = new window.bootTest.Archive(settings);
    state.manager = new window.bootTest.SceneManager(settings, archive);
    state.started = state.manager.start(replay).then(() => { state.finished = true; });
    return boot === "off" || document.querySelector("#rl-swap").dataset.rlKind !== "home" || (reducedMotion && !replay)
      ? state.started : state.bootStarted;
  }, { boot, reducedMotion, replay, holdModel, holdMount });
}

const seconds = frame => frame / BOOT_TIMING.fps;
export const captureMoments = {
  "01-logo-draw-mid": seconds(9),
  "02-split-20": seconds(BOOT_FRAMES.splitStart + BOOT_TIMING.splitFrames * .2),
  "03-identity-first": seconds(BOOT_FRAMES.identityStart),
  "04-split-complete": seconds(BOOT_FRAMES.splitEnd),
  "05-name-half": seconds((BOOT_FRAMES.nameStart + BOOT_FRAMES.nameEnd) / 2),
  "06-name-complete": seconds(BOOT_FRAMES.nameEnd),
  "07-request-first": seconds(BOOT_FRAMES.requestStart),
  "08-request-complete": seconds(BOOT_FRAMES.requestEnd),
  "09-clear": seconds(BOOT_FRAMES.clearStart),
  "10-processing-first": seconds(BOOT_FRAMES.processingStart),
  "11-processing-complete": seconds(BOOT_FRAMES.processingEnd),
  "12-three-dots": seconds(BOOT_PREPARE_FRAMES.warm),
  "13-glitch": seconds(BOOT_FRAMES.glitchStart),
  "14-restored": seconds(BOOT_FRAMES.scanStart - 3),
  "15-scan-start": seconds(BOOT_FRAMES.scanStart),
  "16-welcome": seconds(BOOT_FRAMES.welcomeStart + 66),
};
