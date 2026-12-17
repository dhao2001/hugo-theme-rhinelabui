// Debug-only render profiler: `?rl-debug=perf` (persists for the browser session; `?rl-debug=off` clears).
// GPU time per pass via EXT_disjoint_timer_query_webgl2, CPU frame cost, RAF pacing, load timeline
// and long frames. Nothing here is constructed unless the flag is set.
import type * as THREE from "three";
import type { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import type { Pass } from "three/addons/postprocessing/Pass.js";
import type { GovernorState } from "./quality-governor";
declare global {
  interface Window {
    __rlScene?: {
      rotorsReady(): boolean;
      showcase(): import("../shared/contract").SceneRect | null;
      capture(options?: { dark?: boolean; hover?: boolean; time?: number; distant?: boolean; blankLabel?: boolean; layout?: import("../shared/contract").SceneLayoutInput }): Promise<unknown> };
  }
}

const FLAG = "rl-debug";
export function perfEnabled() {
  try {
    const value = new URLSearchParams(location.search).get(FLAG);
    if (value === "perf") sessionStorage.setItem(FLAG, "perf");
    else if (value !== null) sessionStorage.removeItem(FLAG);
    return sessionStorage.getItem(FLAG) === "perf";
  } catch { return new URLSearchParams(location.search).get(FLAG) === "perf"; }
}

type TimerExt = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
declare global { interface Window { __rlPerf?: () => ReturnType<PerfProbe["snapshot"]> } }
/** Drawn frames are separate from deliberately paced ticks and GPU backpressure. */
type Outcome = "drawn" | "reused" | "gpu-wait" | "paced";
interface FrameRecord { t: number; interval: number; cpu: number; cpuStages?: Record<string, number>; outcome: Outcome; calls: number; triangles: number; shadow: boolean; gpu?: Record<string, number> }
interface Pending { frame: FrameRecord; queries: { label: string; query: WebGLQuery }[]; excluded?: boolean }
export interface PerfInfo { mode: string; paused: boolean; quality: string; level: string; scale: number; antialias: string; capture: number; renderQuality?: string; fast: boolean; msaa: number; captureScale: number; governor: GovernorState }

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const percentile = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
};

export class PerfProbe {
  private gl: WebGL2RenderingContext;
  private ext: TimerExt | null;
  private gpuName = "unknown";
  /** Labels whose timer is currently paused (outer) or running (top). Only one GL query may be active. */
  private stack: string[] = [];
  private active: { label: string; query: WebGLQuery } | null = null;
  private cpuStageStarted = 0;
  private current: Pending | null = null;
  private pending: Pending[] = [];
  private frames: FrameRecord[] = [];
  private lastTick = 0;
  private frameStart = 0;
  private shadowRendered = false;
  private longFrames: { start: number; duration: number; blocking: number; scripts?: string[] }[] = [];
  private longCount = 0;
  private longTotal = 0;
  private observer?: PerformanceObserver;
  private panel = document.createElement("div");
  private text = document.createElement("pre");
  private timer = 0;
  private collapsed = false;
  private wrapped = new WeakSet<object>();

  constructor(
    private renderer: THREE.WebGLRenderer,
    private composer: EffectComposer,
    private labelPass: (pass: Pass) => string,
    private info: () => PerfInfo,
    private frameTotal: (ms: number, now: number, excluded?: boolean) => void,
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ext = this.gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExt | null;
    const debugInfo = this.gl.getExtension("WEBGL_debug_renderer_info");
    this.gpuName = String(this.gl.getParameter(debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : this.gl.RENDERER));
    this.instrument();
    this.observeLongFrames();
    this.mount();
  }

  /** User Timing entry, so the same mark also appears in DevTools/Perfetto traces. */
  mark(name: string, detail?: Record<string, unknown>) { performance.mark(`rl:${name}`, { detail }); }
  get hasPendingQueries() { return this.pending.length > 0; }
  excludeCurrentFrame() { if (this.current) this.current.excluded = true; }

  /** Called once per RAF tick; paced ticks deliberately preserve the last canvas. */
  beginTick(submit: boolean, paced = false) {
    const t = performance.now();
    const interval = this.lastTick ? t - this.lastTick : 0;
    this.lastTick = t;
    this.frameStart = t;
    this.shadowRendered = false;
    const frame: FrameRecord = { t: round(t, 1), interval: round(interval), cpu: 0, outcome: paced ? "paced" : submit ? "reused" : "gpu-wait", calls: 0, triangles: 0, shadow: false };
    this.push(frame);
    this.current = { frame, queries: [] };
    this.poll();
  }

  endTick() {
    const pending = this.current;
    if (!pending) return;
    this.current = null;
    pending.frame.cpu = round(performance.now() - this.frameStart);
    pending.frame.shadow = this.shadowRendered;
    if (pending.frame.outcome === "drawn") {
      pending.frame.calls = this.renderer.info.render.calls;
      pending.frame.triangles = this.renderer.info.render.triangles;
    }
    if (pending.queries.length) {
      this.pending.push(pending);
      // Timer results normally arrive within a few frames; drop stale ones rather than grow.
      while (this.pending.length > 30) this.discard(this.pending.shift()!);
    }
  }

  private push(frame: FrameRecord) {
    this.frames.push(frame);
    if (this.frames.length > 1200) this.frames.splice(0, this.frames.length - 1200);
  }

  private instrument() {
    const renderer = this.renderer;
    const render = renderer.render.bind(renderer);
    renderer.render = (scene, camera) => {
      // Composer passes re-render the scene for depth/normals; attribute those to the pass.
      const top = this.stack.length === 0;
      if (top) this.begin("scene");
      try { render(scene, camera); } finally { if (top) this.end(); }
    };
    const shadowMap = renderer.shadowMap;
    const renderShadow = shadowMap.render.bind(shadowMap);
    shadowMap.render = (lights, scene, camera) => {
      // Mirror WebGLShadowMap's early return so skipped updates do not open a timer.
      if (!shadowMap.enabled || (!shadowMap.autoUpdate && !shadowMap.needsUpdate)) return renderShadow(lights, scene, camera);
      this.shadowRendered = true;
      this.begin("shadow");
      try { renderShadow(lights, scene, camera); } finally { this.end(); }
    };
    // Three's transmission capture is multisampled AND mipmapped; the isolated
    // scene MSAA target has generateMipmaps=false and remains in the scene timer.
    const setRenderTarget = renderer.setRenderTarget.bind(renderer);
    let transmission = false;
    renderer.setRenderTarget = (target, face, level) => {
      const texture = target && !Array.isArray(target.texture) ? target.texture : null;
      const isTransmission = !!texture && target!.samples > 0 && texture.generateMipmaps;
      if (isTransmission && !transmission) { transmission = true; this.begin("transmission"); }
      else if (!isTransmission && transmission) { transmission = false; this.end(); }
      setRenderTarget(target, face, level);
    };
    const renderBuffer = renderer.renderBufferDirect.bind(renderer);
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      const physical = material as THREE.MeshPhysicalMaterial;
      const sampling = physical.transmission > 0 && !transmission && !scene?.overrideMaterial;
      if (sampling) this.begin("glass-sampling");
      try { renderBuffer(camera, scene, geometry, material, object, group); }
      finally { if (sampling) this.end(); }
    };
    const composerRender = this.composer.render.bind(this.composer);
    this.composer.render = (delta?: number) => {
      for (const pass of this.composer.passes) this.wrapPass(pass);
      this.begin("composer");
      try { composerRender(delta); } finally { this.end(); }
    };
  }

  private wrapPass(pass: Pass) {
    if (this.wrapped.has(pass)) return;
    this.wrapped.add(pass);
    const render = pass.render.bind(pass);
    pass.render = (...args: Parameters<Pass["render"]>) => {
      this.begin(this.labelPass(pass));
      try { render(...args); } finally { this.end(); }
    };
  }

  private begin(label: string) {
    if (this.current) this.current.frame.outcome = "drawn";
    else {
      // Draws outside the RAF loop (resize, theme or quality change while paused).
      const frame: FrameRecord = { t: round(performance.now(), 1), interval: 0, cpu: 0, outcome: "drawn", calls: 0, triangles: 0, shadow: false };
      this.push(frame);
      this.current = { frame, queries: [] };
      this.frameStart = performance.now();
      queueMicrotask(() => this.endTick());
    }
    this.pauseCPUStage();
    this.pauseActive();
    this.stack.push(label);
    this.startQuery(label);
  }

  private end() {
    this.pauseCPUStage();
    this.pauseActive();
    this.stack.pop();
    const outer = this.stack.at(-1);
    if (outer) this.startQuery(outer);
  }
  private pauseCPUStage() {
    const label = this.stack.at(-1);
    if (!label || !this.current) return;
    const stages = this.current.frame.cpuStages ??= {};
    stages[label] = (stages[label] ?? 0) + performance.now() - this.cpuStageStarted;
  }

  private startQuery(label: string) {
    this.cpuStageStarted = performance.now();
    if (!this.ext || !this.current) return;
    const query = this.gl.createQuery();
    if (!query) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.active = { label, query };
  }

  private pauseActive() {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.current?.queries.push(this.active);
    this.active = null;
  }

  poll() {
    if (!this.ext) return;
    const gl = this.gl;
    if (gl.isContextLost()) { this.pending = []; return; }
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    if (disjoint) { for (const pending of this.pending) this.discard(pending); this.pending = []; return; }
    while (this.pending.length) {
      const head = this.pending[0];
      const last = head.queries.at(-1)!.query;
      if (!gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      if (disjoint) { this.discard(head); continue; }
      const gpu: Record<string, number> = {};
      let total = 0;
      for (const { label, query } of head.queries) {
        const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        gpu[label] = (gpu[label] ?? 0) + ms;
        total += ms;
        gl.deleteQuery(query);
      }
      for (const key of Object.keys(gpu)) gpu[key] = round(gpu[key], 3);
      gpu.total = round(total, 3);
      head.frame.gpu = gpu;
      this.frameTotal(total, performance.now(), head.excluded);
    }
  }

  private discard(pending: Pending) { for (const { query } of pending.queries) this.gl.deleteQuery(query); }

  private observeLongFrames() {
    // LoAF entries (Chrome 123+) add blockingDuration and per-script attribution; longtask entries lack both.
    type LongFrame = PerformanceEntry & { blockingDuration?: number; scripts?: { sourceURL?: string; invoker?: string; duration: number }[] };
    const record = (entry: LongFrame) => {
      this.longCount++;
      this.longTotal += entry.duration;
      const item = {
        start: round(entry.startTime, 1), duration: round(entry.duration, 1), blocking: round(entry.blockingDuration ?? Math.max(0, entry.duration - 50), 1),
        scripts: entry.scripts?.slice().sort((a, b) => b.duration - a.duration).slice(0, 3)
          .map(s => `${round(s.duration, 0)}ms ${s.invoker ?? ""} ${(s.sourceURL ?? "").split("/").pop()}`.trim()),
      };
      this.longFrames.push(item);
      this.longFrames.sort((a, b) => b.duration - a.duration);
      this.longFrames.length = Math.min(this.longFrames.length, 25);
    };
    const type = PerformanceObserver.supportedEntryTypes.includes("long-animation-frame") ? "long-animation-frame" : "longtask";
    try {
      this.observer = new PerformanceObserver(list => list.getEntries().forEach(record));
      this.observer.observe({ type, buffered: true });
    } catch { /* Long frame entries are optional diagnostics. */ }
  }

  snapshot() {
    const recent = this.frames.filter(f => f.t > performance.now() - 2000);
    const ticks = recent.filter(f => f.interval > 0);
    const intervals = ticks.map(f => f.interval);
    const drawn = this.frames.filter(f => f.outcome === "drawn").slice(-120);
    const timed = drawn.filter(f => f.gpu).slice(-120);
    const gpu: Record<string, { avg: number; p95: number; max: number }> = {};
    for (const label of new Set(timed.flatMap(f => Object.keys(f.gpu!)))) {
      const values = timed.map(f => f.gpu![label] ?? 0);
      gpu[label] = { avg: round(values.reduce((a, b) => a + b, 0) / values.length), p95: round(percentile(values, .95)), max: round(Math.max(...values)) };
    }
    const cpu = drawn.map(f => f.cpu);
    const resources = performance.getEntriesByType("resource")
      .filter(e => /\.(?:m?js|glb|webp|png|css)(?:$|\?)/.test(e.name))
      .map(e => { const r = e as PerformanceResourceTiming; return { name: r.name.split("/").pop(), start: round(r.startTime, 1), duration: round(r.duration, 1), kb: round(r.transferSize / 1024, 1) }; });
    return {
      url: location.href, userAgent: navigator.userAgent, gpu: this.gpuName, gpuTimer: !!this.ext,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, state: this.info(),
      governor: this.info().governor,
      recent2s: {
        ticks: ticks.length, fps: round(ticks.length / 2, 1),
        intervalAvg: round(intervals.reduce((a, b) => a + b, 0) / Math.max(1, intervals.length)), intervalP95: round(percentile(intervals, .95)), intervalMax: round(Math.max(0, ...intervals)),
        over33ms: intervals.filter(v => v > 33.4).length, over50ms: intervals.filter(v => v > 50).length,
        drawn: recent.filter(f => f.outcome === "drawn").length, reused: recent.filter(f => f.outcome === "reused").length,
        gpuWait: recent.filter(f => f.outcome === "gpu-wait").length, shadowUpdates: recent.filter(f => f.shadow).length,
        paced: recent.filter(f => f.outcome === "paced").length,
      },
      cpuMs: { avg: round(cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length)), p95: round(percentile(cpu, .95)), max: round(Math.max(0, ...cpu)) },
      gpuMs: gpu, lastDraw: drawn.at(-1) ? { calls: drawn.at(-1)!.calls, triangles: drawn.at(-1)!.triangles } : null,
      programs: this.renderer.info.programs?.length ?? 0, memory: { ...this.renderer.info.memory },
      timeline: performance.getEntriesByType("mark").filter(m => m.name.startsWith("rl:"))
        .map(m => { const mark = m as PerformanceMark; return { name: m.name.slice(3), t: round(m.startTime, 1), detail: mark.detail }; }), resources,
      longFrames: { count: this.longCount, totalMs: round(this.longTotal, 0), worst: this.longFrames },
      frames: this.frames,
    };
  }

  private format() {
    const s = this.snapshot();
    const r = s.recent2s;
    const lines = [
      `RL PERF  ${s.state.mode}${s.state.paused ? " (paused)" : ""}  quality ${s.state.quality}${s.state.fast ? " fast" : ""}`,
      `governor ${s.governor.auto ? "auto" : "locked"} ${s.governor.level} ${Math.round(s.governor.scale * 100)}% capture ${s.governor.capture} (${s.state.captureScale})  ${round(s.governor.refreshHz, 1)}Hz ${s.governor.cadence} k=${s.governor.k} target ${round(s.governor.fps, 1)}fps budget ${round(s.governor.budget)}ms`,
      `auto-v2  p75 ${round(s.governor.windowP75)} p95 ${round(s.governor.windowP95)} wait ${round(100 * s.governor.gpuWaitRatio)}%  over ${s.governor.overloadWindows}/2 spare ${s.governor.headroomWindows}/10 trial ${s.governor.observationRemaining}`,
      `         ${s.governor.decision}: ${s.governor.reason}`,
      `${s.gpu}`,
      ...(() => {
        // renderQuality is the scene's own dataset JSON; show the cost-relevant fields on two lines.
        const q: Record<string, unknown> = s.state.renderQuality ? JSON.parse(s.state.renderQuality) : {};
        return [`render ${q.width}x${q.height} ratio ${round(Number(q.ratio), 3)} aa ${s.state.antialias} msaa ${s.state.msaa} transmission ${s.state.captureScale}`,
          `       ao ${q.aoSamples} @${q.aoWidth}x${q.aoHeight}  shadows ${q.shadows}  dof ${q.depthOfField}`];
      })(),
      `viewport ${s.viewport.width}x${s.viewport.height} @${s.viewport.dpr}`,
      ``,
      `RAF 2s  ${r.fps} fps  int avg ${r.intervalAvg} p95 ${r.intervalP95} max ${r.intervalMax} ms`,
      `        >33ms ${r.over33ms}  >50ms ${r.over50ms}`,
      `frames  drawn ${r.drawn}  reused ${r.reused}  paced ${r.paced}  gpu-wait ${r.gpuWait}  shadow ${r.shadowUpdates}`,
      `CPU/draw avg ${s.cpuMs.avg}  p95 ${s.cpuMs.p95}  max ${s.cpuMs.max} ms`,
      ``,
      s.gpuTimer ? `GPU ms (last 120 drawn)   avg    p95    max` : `GPU timer unavailable (EXT_disjoint_timer_query_webgl2)`,
      ...Object.entries(s.gpuMs).sort(([a], [b]) => (a === "total" ? 1 : b === "total" ? -1 : 0))
        .map(([label, v]) => `  ${label.padEnd(22)}${String(v.avg).padStart(6)} ${String(v.p95).padStart(6)} ${String(v.max).padStart(6)}`),
      s.lastDraw ? `draw calls ${s.lastDraw.calls}  tris ${(s.lastDraw.triangles / 1000).toFixed(0)}k  programs ${s.programs}` : `programs ${s.programs}`,
      ``,
      `timeline (ms since navigation)`,
      ...s.timeline.filter(m => m.name.startsWith("prepare") || m.name === "scene ready").map(m => `  rl:${m.name} @${m.t}ms ${JSON.stringify(m.detail ?? {})}`),
      ...s.timeline.filter(m => !m.name.startsWith("prepare") && m.name !== "scene ready").slice(-5).map(m => `  ${String(m.t).padStart(9)}  ${m.name}`),
      `long frames ${s.longFrames.count}  total ${s.longFrames.totalMs} ms`,
      ...s.longFrames.worst.slice(0, 4).map(f => `  @${f.start} ${f.duration}ms${f.scripts?.[0] ? "  " + f.scripts[0] : ""}`),
    ];
    return lines.join("\n");
  }

  private mount() {
    const panel = this.panel;
    panel.id = "rl-perf";
    panel.setAttribute("role", "status");
    Object.assign(panel.style, {
      // Left edge between the brand block and the bottom HUD; nav and callout stay clickable.
      position: "fixed", left: "12px", top: "190px", zIndex: "2147483000", maxWidth: "min(470px, calc(100vw - 24px))",
      maxHeight: "calc(100vh - 300px)", overflow: "auto", background: "rgba(8,10,12,.86)", color: "#d8f3dc",
      font: "11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", padding: "8px 10px",
      border: "1px solid rgba(216,243,220,.35)", pointerEvents: "auto",
    });
    const bar = document.createElement("div");
    Object.assign(bar.style, { display: "flex", gap: "6px", marginBottom: "6px" });
    const button = (label: string, action: () => void) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label;
      Object.assign(b.style, { font: "inherit", color: "inherit", background: "transparent", border: "1px solid rgba(216,243,220,.4)", padding: "2px 6px", cursor: "pointer" });
      b.addEventListener("click", event => { event.stopPropagation(); action(); });
      bar.append(b);
      return b;
    };
    button("Download JSON", () => this.download());
    button("Reset", () => { this.frames = []; this.longFrames = []; this.longCount = 0; this.longTotal = 0; });
    const toggle = button("Hide", () => {
      this.collapsed = !this.collapsed;
      this.text.hidden = this.collapsed;
      toggle.textContent = this.collapsed ? "Show" : "Hide";
    });
    Object.assign(this.text.style, { margin: "0", whiteSpace: "pre" });
    panel.append(bar, this.text);
    // Keep pointer/keyboard input on the panel from reaching the archive scene and shell shortcuts.
    for (const type of ["pointerdown", "wheel", "keydown"]) panel.addEventListener(type, event => event.stopPropagation());
    document.body.append(panel);
    const update = () => { if (!this.collapsed) this.text.textContent = this.format(); };
    update();
    this.timer = window.setInterval(update, 500);
    window.__rlPerf = () => this.snapshot();
  }

  private download() {
    const blob = new Blob([JSON.stringify(this.snapshot(), null, 1)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `rl-perf-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  dispose() {
    clearInterval(this.timer);
    this.observer?.disconnect();
    this.panel.remove();
    for (const pending of this.pending) this.discard(pending);
    this.pending = [];
    delete window.__rlPerf;
  }
}
