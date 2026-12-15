import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { classifyRenderer } from "../runtime/gpu.mjs";
import { instrumentBoot } from "../instrumentation/boot-prepare.mjs";

const timingBundle = await build({
  entryPoints: ["src/boot/boot-timing.ts"], bundle: true, write: false, format: "esm",
});
const { BOOT_TIMING, BOOT_FRAMES, BOOT_PREPARE_FRAMES } = await import(
  `data:text/javascript;base64,${Buffer.from(timingBundle.outputFiles[0].text).toString("base64")}`
);

export const viewport = { width: 1920, height: 1080 };

export async function run({ server: hosted, browser, cli, output, info }) {
  const { source, intro = false, memory: memoryFile, "gl-calls": glCalls = false } = cli;
  let memory = {};
  if (memoryFile) {
    try {
      const data = JSON.parse(await readFile(memoryFile, "utf8"));
      memory = data.storage ?? data;
    } catch { throw Error("Cannot read --memory JSON"); }
    if (!memory || Array.isArray(memory) || typeof memory !== "object" || Object.values(memory).some(value => typeof value !== "string"))
      throw Error("--memory must contain a string map or a boot.json storage field");
  }
  const response = source ? await instrumentBoot(source, { intro, glCalls }) : null;
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "no-preference" });
  await context.addInitScript(({ storage, glCalls }) => {
    localStorage.clear(); sessionStorage.clear();
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
    const data = window.__bootMeasure = {
      bootStart: null, bootEnd: null, raf: [], longtasks: [], loaf: [], glCalls: {},
    };
    // Includes the shell's capability probe as well as the real scene context.
    const getContext = HTMLCanvasElement.prototype.getContext;
    let webglContexts = 0;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type !== "webgl2") return getContext.call(this, type, ...args);
      const name = `measure:webgl context ${++webglContexts}`;
      performance.mark(`${name} start`);
      try { return getContext.call(this, type, ...args); }
      finally { performance.mark(`${name} end`); }
    };
    if (glCalls) {
      for (const method of ["compileShader", "linkProgram", "getProgramParameter",
        "getActiveUniform", "getUniformLocation", "getAttribLocation", "getShaderParameter"]) {
        const original = WebGL2RenderingContext.prototype[method];
        const stats = data.glCalls[method] = { count: 0, totalMs: 0, maxMs: 0 };
        WebGL2RenderingContext.prototype[method] = function (...args) {
          const start = performance.now();
          try { return Reflect.apply(original, this, args); }
          finally {
            const end = performance.now();
            stats.count++;
            stats.totalMs += end - start;
            stats.maxMs = Math.max(stats.maxMs, end - start);
            if (end - start > 5) {
              const detail = { method, ms: end - start,
                parameter: typeof args[1] === "number" ? args[1] : null };
              performance.mark(`measure:gl ${method} start`, { startTime: start, detail });
              performance.mark(`measure:gl ${method} end`, { startTime: end, detail });
            }
          }
        };
      }
    }
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) data.longtasks.push(entry.toJSON());
    }).observe({ type: "longtask", buffered: true });
    if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) data.loaf.push(entry.toJSON());
      }).observe({ type: "long-animation-frame", buffered: true });
    }
    const observe = () => {
      const active = document.querySelector("#rl-boot[data-boot-frame]");
      if (active && data.bootStart === null) {
        data.bootStart = performance.now(); performance.mark("measure:boot DOM start");
      }
      if (!active && data.bootStart !== null && data.bootEnd === null) data.bootEnd = performance.now();
    };
    new MutationObserver(observe).observe(document, { childList: true, subtree: true });
    function tick(time) {
      data.raf.push({ t: time, frame: document.querySelector("#rl-boot[data-boot-frame]")?.dataset.bootFrame ?? null });
      if (data.bootEnd === null) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }, { storage: memory, glCalls });
  const page = await context.newPage();
  let scene;
  page.on("response", result => {
    if (/\/scene(?:\.[^/]+)?\.js(?:\?.*)?$/.test(result.url())) scene = result;
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (response) await page.route(/\/scene\.[^/]+\.js(?:\?.*)?$/, route => route.fulfill({ contentType: "text/javascript", body: response }));
  await page.goto(`${hosted.origin}/?rl-debug=perf`);
  await page.waitForFunction(() => document.documentElement.classList.contains("rl-live"), null, { timeout: 180000 });
  await page.waitForTimeout(6000);
  const boot = await page.evaluate(saveRaw => ({
    ...window.__bootMeasure, perf: window.__rlPerf?.(),
    marks: performance.getEntriesByType("mark").map(entry => ({ ...entry.toJSON(), detail: entry.detail })),
    resources: performance.getEntriesByType("resource").map(entry => entry.toJSON()),
    storage: saveRaw ? { ...localStorage } : undefined,
  }), output.saveRaw);
  const samples = boot.perf?.frames?.filter(frame => Number.isFinite(frame.gpu?.total) && frame.gpu.total > 0).length;
  if (!boot.perf?.gpuTimer || classifyRenderer(boot.perf.gpu) !== "hardware" || !samples)
    throw Error("Missing measured hardware GPU timer samples");
  if (!scene || source && !boot.marks.some(mark => mark.name === "measure:module eval start"))
    throw Error("Expected scene bundle was not observed");
  const bundleSha256 = createHash("sha256").update(await scene.body()).digest("hex");
  await output.save("manifest.json", { ...info, bundleSha256 });
  if (boot.bootStart === null) throw new Error("Boot DOM clock was not observed");
  const stats = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const at = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
    return { count: values.length, p50: at(.5), p75: at(.75), p95: at(.95), max: at(1), over33: values.filter(v => v > 33.4).length, over50: values.filter(v => v > 50).length };
  };
  const ms = frame => frame * 1000 / BOOT_TIMING.fps;
  const phases = [
    { name: "logo", start: 0, end: ms(BOOT_FRAMES.splitStart) },
    { name: "split / ID CONFIRMED", start: ms(BOOT_FRAMES.splitStart), end: ms(BOOT_FRAMES.splitEnd) },
    { name: "split hold", start: ms(BOOT_FRAMES.splitEnd), end: ms(BOOT_FRAMES.nameStart) },
    { name: "name typing", start: ms(BOOT_FRAMES.nameStart), end: ms(BOOT_FRAMES.nameEnd) },
    { name: "name hold", start: ms(BOOT_FRAMES.nameEnd), end: ms(BOOT_FRAMES.requestStart) },
    { name: "REQUEST blink", start: ms(BOOT_FRAMES.requestStart), end: ms(BOOT_FRAMES.requestStart + 9) },
    { name: "REQUEST hold", start: ms(BOOT_FRAMES.requestStart + 9), end: ms(BOOT_FRAMES.processingStart) },
    { name: "START blink", start: ms(BOOT_FRAMES.processingStart), end: ms(BOOT_FRAMES.dotsStart) },
    { name: "dots", start: ms(BOOT_FRAMES.dotsStart), end: ms(BOOT_PREPARE_FRAMES.warm) },
    { name: "dots / glitch", start: ms(BOOT_PREPARE_FRAMES.warm), end: ms(BOOT_FRAMES.scanStart) },
    { name: "scan", start: ms(BOOT_FRAMES.scanStart), end: ms(BOOT_FRAMES.welcomeStart) },
    { name: "welcome", start: ms(BOOT_FRAMES.welcomeStart), end: ms(BOOT_FRAMES.welcomeEnd) },
  ];
  const phase = time => phases.find(item => time >= item.start && time < item.end)?.name
    ?? (time < 0 ? "preboot" : "array/intro");
  const overlap = (start, duration, from, to) =>
    Math.max(0, Math.min(start + duration, to) - Math.max(start, from));
  const spans = [];
  const open = new Map();
  const addSpan = (name, start, end, detail) => spans.push({
    name, start: start - boot.bootStart, duration: end - start, detail,
  });
  for (const mark of boot.marks) {
    if (mark.name.endsWith(" start")) {
      const name = mark.name.slice(0, -6);
      if (!open.has(name)) open.set(name, []);
      open.get(name).push(mark);
    }
    if (mark.name.endsWith(" end")) {
      const name = mark.name.slice(0, -4), start = open.get(name)?.pop();
      if (start) addSpan(name, start.startTime, mark.startTime, { ...start.detail, ...mark.detail });
    }
    if (mark.name === "rl:prepare warm" && Number.isFinite(mark.detail?.ms))
      addSpan(mark.name, mark.startTime - mark.detail.ms, mark.startTime, mark.detail);
  }
  // Older production bundles use point marks rather than matching start/end.
  for (const [from, to, name] of [
    ["rl:model parse start", "rl:model parsed", "rl:model parse"],
    ["rl:model parsed", "rl:label texture start", "rl:model geometry/material setup"],
  ]) {
    const start = boot.marks.find(mark => mark.name === from);
    const end = boot.marks.find(mark => mark.name === to);
    if (start && end) addSpan(name, start.startTime, end.startTime, { derivedFrom: [from, to] });
  }
  const loaf = boot.loaf.map(frame => ({
    ...frame, start: frame.startTime - boot.bootStart,
    scripts: (frame.scripts ?? []).map(script => ({
      ...script, start: script.startTime - boot.bootStart,
      executionStartBoot: script.executionStart - boot.bootStart,
    })),
  }));
  const readyMark = boot.marks.find(mark => mark.name === "rl:scene ready");
  if (!readyMark) throw new Error("Scene ready production mark was not observed");
  const ready = readyMark.startTime - boot.bootStart;
  const tasks = boot.longtasks.map(task => {
    const start = task.startTime - boot.bootStart;
    return { start, duration: task.duration, phase: phase(start),
      animations: phases.filter(item => overlap(start, task.duration, item.start, item.end) > 0).map(item => item.name),
      attribution: task.attribution,
      spans: spans.filter(span => overlap(span.start, span.duration, start, start + task.duration) > 0)
        .map(span => ({ ...span, overlapMs: overlap(span.start, span.duration, start, start + task.duration) })),
      loaf: loaf.filter(frame => overlap(frame.start, frame.duration, start, start + task.duration) > 0),
    };
  });
  const gaps = boot.raf.slice(1).map((frame, index) => ({
    start: boot.raf[index].t - boot.bootStart, end: frame.t - boot.bootStart,
    ms: frame.t - boot.raf[index].t,
  }));
  const phaseStats = phases.map(item => {
    // A crossing gap is retained at full length in each affected animation.
    // Task count is by start; occupiedMs is clipped overlap to avoid double sums.
    const phaseGaps = gaps.filter(gap => gap.start < item.end && gap.end > item.start);
    const started = tasks.filter(task => task.start >= item.start && task.start < item.end);
    return { ...item, raf: stats(phaseGaps.map(gap => gap.ms)),
      longtasks: { count: started.length, totalMs: started.reduce((sum, task) => sum + task.duration, 0),
        occupiedMs: tasks.reduce((sum, task) => sum + overlap(task.start, task.duration, item.start, item.end), 0) } };
  });
  const logoTasks = tasks.filter(task => overlap(task.start, task.duration, 0, 2000) > 0);
  const logoGaps = gaps.filter(gap => gap.start < 2000 && gap.end > 0);
  const summary = {
    viewport, instrumented: !!source, glCalls, source: source ? "instrumented" : cli.site ? "external" : "temporary",
    memory: { mode: memoryFile ? "seeded" : "empty" },
    bundleSha256, samples,
    hardware: { gpuTimer: boot.perf.gpuTimer },
    glCallStats: boot.glCalls,
    bootStart: boot.bootStart, bootEnd: boot.bootEnd, ready, errors: errors.length,
    preparationGates: boot.marks.filter(mark => mark.name === "rl:boot prepare")
      .map(mark => ({ start: mark.startTime - boot.bootStart, detail: mark.detail })),
    measured: boot.marks.filter(mark => mark.name === "rl:prepare measured")
      .map(mark => ({ start: mark.startTime - boot.bootStart, detail: mark.detail })),
    phaseStats, post2sUntilReady: tasks.filter(task => overlap(task.start, task.duration, 2000, ready) > 0),
    logo: { raf: stats(logoGaps.map(gap => gap.ms)), gapsOver33: logoGaps.filter(gap => gap.ms > 33.4),
      longtasks: logoTasks, occupiedByLongtasks: phaseStats[0].longtasks.occupiedMs },
    bootRaf: stats(gaps.map(gap => gap.ms)), tasks, spans, loaf,
    timeline: boot.perf.timeline.map(mark => ({ ...mark, bootTime: mark.t - boot.bootStart })),
    governor: boot.perf.governor,
  };
  await output.raw("boot.json", { ...boot, errors });
  await output.save("summary.json", summary);
  output.log({ instrumented: !!source, memory: summary.memory.mode, ready, samples, errors: errors.length, bootRaf: summary.bootRaf });
  if (intro) {
    // A second context locks quality high/full at native size; auto baseline above stays untouched.
    const profile = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await profile.addInitScript(() => {
      sessionStorage.setItem("rl-booted", "1");
      localStorage.clear();
      localStorage.setItem("rl-settings", JSON.stringify({ quality: "high", transmission: "full", theme: "dark", motion: "full", antialias: "auto" }));
    });
    const shotsPage = await profile.newPage();
    await shotsPage.route(/\/scene\.[^/]+\.js(?:\?.*)?$/, route => route.fulfill({ contentType: "text/javascript", body: response }));
    await shotsPage.goto(`${hosted.origin}/?rl-debug=perf`);
    await shotsPage.waitForFunction(() => document.documentElement.classList.contains("rl-live"), null, { timeout: 180000 });
    const shots = [];
    for (const dark of [true, false]) for (let index = 0; index <= 17; index++) {
      const time = Number((21.9 + index * .3).toFixed(1));
      const frames = await shotsPage.evaluate(async options => {
        const captures = [];
        for (let sample = 0; sample < 9; sample++) captures.push(await window.__rlScene.capture(options));
        return captures;
      }, { time, dark, cinematic: true });
      const samples = frames.slice(1).filter(frame => frame.programsBefore === frame.programsAfter).map(frame => frame.frame?.gpu?.total).filter(value => value !== undefined);
      const shot = { time, dark, ...stats(samples), p75ms: stats(samples).p75, frames };
      shots.push(shot);
      console.log(`intro ${dark ? "dark" : "light"} ${time}: ${shot.p75ms.toFixed(3)}ms (${samples.length})`);
    }
    // Pick distinct shot times; both theme measurements remain in the table.
    const worst = [...shots].sort((a, b) => b.p75ms - a.p75ms)
      .filter((shot, index, sorted) => sorted.findIndex(other => other.time === shot.time) === index)
      .slice(0, 3).map(({ time, dark, p75ms }) => ({ time, dark, p75ms }));
    await output.raw("intro.json", { shots, worst });
    await output.save("intro.json", { viewport, quality: "high", transmission: "full", shots: shots.map(({ frames, ...shot }) => shot), worst });
    console.log(JSON.stringify({ worst }));
    await profile.close();
  }
  await context.close();
}
