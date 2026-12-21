// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import { liftMs } from "../shared/profile-timing";
import * as THREE from "three";
import { ArchiveVisibility } from "./archive-visibility";
import { ArchiveDrawCoverage, ArchiveShadowCoverage } from "./archive-draw-coverage";
import { InstanceUpdates } from "./instance-updates";
import { RenderState } from "./render-state";
import { SharedDepthAO, SharedDepthBokeh } from "./shared-depth";
import { disposeThreeTree } from "./three-resources";
import { ThemeWave } from "./theme-motion";
import { themeMaterial, themeEnvironment } from "./theme-material";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createArchiveLighting, type LightingLook } from "./archive-lighting";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { qualityPresets, renderDimensions, sceneSamples, type RenderQuality } from "./render-quality";
import { MSAAScenePass } from "./msaa-scene-pass";
import { applyTextureQuality, resizeQuality } from "./quality-renderer";
import { FROSTED_ROUGHNESS } from "./glass-reveal";
import { decodeRotors, loadVisit, type Visit } from "./visit";
import { CardAppearance } from "./appearance";
import { configureInternalOptics } from "./internal-optics";
import { PerfProbe, perfEnabled } from "./perf-probe";
import { GPUFrameTiming } from "./gpu-frame-timing";
import { QualityGovernor, RefreshClock, CALIBRATION_BUDGET, qualityMemoryKey, parseRememberedQuality, percentile, type GovernorState, type QualityResult, type CaptureScale } from "./quality-governor";
import { IntroOverlay } from "./intro-overlay";
import { InspectionOverlay } from "./inspection-overlay";
import { DecryptionController } from "./decryption";
import {
  cellKey,
  sameCell,
  ArchiveData,
  poolCell,
  LOOP_COLUMNS,
  LOOP_ROWS,
  COLUMN_SPACING,
  ROW_SPACING,
  type ArchiveCell,
  type ArchiveNavigation,
} from "./archive-loop";
import { labelMarkSvg } from "./brand";
import { archiveFraming, detailProjection, detailDirection, detailDistance, detailRotation } from "./viewport-layout";
import { ArchiveDrag, ArchivePlaneMomentum, type DragAxis, type DragProjection, type DragPosition } from "./archive-drag";
import type { MountScene, SceneController, SceneOptions, SceneLayoutInput, SceneRect, SceneMode, SceneSelection, SceneEvents, QualityLevel, QualityPreference, FrameRateCap, SceneQualityState, TransmissionPreference, AntialiasPreference } from "../shared/contract";
import { fullMotion, reducedMotion, type MotionPreferences } from "./motion-preferences";
import {
  baselineSelectionWave,
  settledHeight,
  damp,
  columnStrength,
  idleWave,
  INSPECTION_LIFT,
  returnStep,
} from "./motion";

import { filmField, filmLens, filmLift } from "./film-motion";

const firstFrame = 673, hudFrame = 762, previewFrame = 792, filmFPS = 25;
function poseCard(card: THREE.Group, pitch: number, yaw: number) {
  card.rotation.set(pitch, yaw, 0);
}
const calibrationShots = ["seek", "detail"] as const;

/** Resume in a fresh task after a paint; hidden tabs must not wait for a suspended RAF. */
function yieldPreparation() {
  // The supported ES2022 library has no Promise.withResolvers().
  return new Promise<void>(resolve => {
    if (document.hidden) setTimeout(resolve, 0);
    else {
      const resume = () => {
        cancelAnimationFrame(frame);
        document.removeEventListener("visibilitychange", resume);
        setTimeout(resolve, 0);
      };
      const frame = requestAnimationFrame(resume);
      document.addEventListener("visibilitychange", resume);
    }
  });
}

const ease = (t: number) => {
  t = THREE.MathUtils.clamp(t, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
class ArchiveScene implements SceneController {
  private readonly data: ArchiveData;
  private mode: SceneMode = "archive";
  private snap = false;
  private paused = true;
  private disposed = false;
  private raf = 0;
  // Cleared only after GPU admission, even if the last active tick was skipped.
  private themePending = false;
  private initialized = false;
  // Async setup completes before mount exposes the controller; dispose also handles partial setup.
  private gpu!: GPUFrameTiming;
  private governor!: QualityGovernor;
  private refresh = new RefreshClock();
  private wakeCadence = () => {
    this.governor.input();
    this.idleShadowFrames = 0;
  };
  private cameraSettled = false;
  private hoverSettled = true;
  private qualityPreference: QualityPreference;
  private qualityStorageKey!: string;
  private rememberedQuality = false;
  private activeLevel: QualityLevel = "high";
  private compiledTiers = new Set<string>();
  private pendingQuality?: ReturnType<QualityGovernor["state"]>;
  private rendererName = "";
  private replacingFrame = false;
  private tierCompile: Promise<void> | null = null;
  private aoVariants = new Map<number, SharedDepthAO>();
  private compileMaterials: THREE.Material[] = [];
  private warmFrame: Promise<void> | null = null;
  private targetWarm: Promise<number | undefined> | null = null;
  private preparing = true;
  private measuring = false;
  private liveSamples = 0;
  private prepareReleased = false;
  private gateDeadline = Infinity;
  private baselinePrepared = false;
  private baselineResolve!: () => void;
  private baselineReady = new Promise<void>(resolve => { this.baselineResolve = resolve; });
  private readyResolve!: () => void;
  private readyReject!: (reason: unknown) => void;
  readonly ready = new Promise<void>((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject; });
  private qualityScale = 1;
  private captureScale: CaptureScale = 1;
  private qualityNotification = "";
  private pendingDrawTimer = 0;
  private lastSubmittedFrame = 0;
  private introStart: number | null = null;
  private introReveal?: (animate: boolean) => void;
  private introOverlay?: IntroOverlay | null;
  private introMotion?: MediaQueryList;
  private awaitingIntro = false;
  private calibrating = false;
  private introRequested = false;
  private lastGPUFrameTime: number | null = null;
  private measureGPUFrame = (ms: number, now: number, excluded = false) => {
    if (this.preparing) {
      if (this.measuring && !excluded) this.lastGPUFrameTime = ms;
      return;
    }
    if (this.introStart !== null || this.awaitingIntro) return;
    if (this.governor.sample(ms, now, excluded)) {
      this.lastGPUFrameTime = ms;
      if (!this.preparing) this.liveSamples++;
    }
  };
  private observer?: ResizeObserver;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private resizePending = false;
  private showcase: SceneRect | null = null;
  private projectDetail!: ReturnType<typeof detailProjection>;
  private fit: ReturnType<ArchiveScene["projectDetail"]> | null = null;
  private resolveMode?: (settled: boolean) => void;
  private swap: {
    phase: "seal" | "handoff" | "decrypt";
    targetSlot: number;
    targetCell: ArchiveCell;
    age: number;
    peak: number;
    initial: number;
  } | null = null;
  // Other routes keep the physical selection until the old label returns.
  private pendingSlot: number | null = null;
  private seeking = false;
  private snapPending = false;
  private events: { [K in keyof SceneEvents]: Set<SceneEvents[K]> } = { select: new Set(), activate: new Set(), hover: new Set(), quality: new Set() };
  private inputEvents = new AbortController();
  select(selection: SceneSelection, immediate = false) {
    const index = this.data.find(selection);
    if (index < 0 || this.disposed) return;
    if (this.introStart !== null) this.cancelIntro();
    if (this.pendingSlot !== null || this.seeking || this.targetDetail || this.returnY !== null) {
      void this.setMode(this.mode, immediate, selection);
      return;
    }
    if (index === this.selectedSlot && !immediate) return;
    this.selectIndex(index);
    if (immediate || this.paused || !this.motion.selectionTransition) {
      this.pulses = [];
      this.drawImmediately();
    }
  }
  private chooseCell(cell: ArchiveCell) {
    const index = this.data.fileAtCell(cell);
    if (index < 0) return;
    this.selectIndex(index, { cell });
    for (const handler of this.events.select) handler(this.data.selection(index));
  }
  setLayout(layout: SceneLayoutInput | null) {
    if (this.disposed) return;
    this.introOverlay?.resize(this.viewportWidth, this.viewportHeight);
    const rect = layout?.kind === "post" ? layout.showcase : null;
    const next = rect && rect.width > 0 && rect.height > 0 ? rect : null;
    const prev = this.showcase;
    if (!prev && !next || prev && next && Math.max(
      Math.abs(prev.left - next.left), Math.abs(prev.top - next.top),
      Math.abs(prev.width - next.width), Math.abs(prev.height - next.height),
    ) < .5) return;
    this.showcase = next && { ...next };
    this.fit = null;
    if (this.mode !== "detail" || layout && layout.kind !== "post") return;
    this.wakeCadence();
    this.renderState.invalidate();
    if (this.paused) this.drawFrame(performance.now() / 1000);
  }
  setMode(mode: SceneMode, immediate = false, selection?: SceneSelection): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    this.governor.setSamplingEligible(false);
    this.resolveMode?.(false);
    // Cancelling may synchronously draw the archive endpoint. Never let that
    // replacement frame resolve the next route's transition.
    if (mode !== "archive" || immediate && this.introStart !== null) this.cancelIntro();
    const result = new Promise<boolean>(resolve => { this.resolveMode = resolve; });
    this.cancelDrawRetry();
    this.snapPending = false;
    this.wakeCadence();
    this.cancelPointer();
    this.setHover(null);
    const previous = this.mode;
    if (mode !== previous && this.profileStart !== undefined) this.setProfileLift(false);
    this.mode = mode;
    this.looping = true;
    this.targetReveal = 1;
    this.lastInteraction = this.clock;
    this.pointer.set(0, 0);
    this.renderer.domElement.style.cursor = mode === "archive" ? "grab" : "default";

    // The physical selection (including its label and projected rect) stays
    // on the source until handoff. Only detail inherits a deferred destination.
    const index = selection ? this.data.find(selection) :
      (mode === "detail" ? this.swap?.targetSlot : null) ?? this.pendingSlot ?? this.selectedSlot;
    const change = index >= 0 && index !== this.selectedSlot;
    const snap = immediate || this.paused || !this.motion.detailTransition || this.calibrating;
    const direct = previous === "detail" && mode === "detail" && change && !snap &&
      !this.data.empty && !!this.targetDetail;
    if (snap || mode !== "detail" || (this.swap?.phase === "seal" && !change)) this.swap = null;
    const withdraw = change && !snap && !direct && (this.pendingSlot !== null || this.targetDetail ||
      this.returnY !== null || this.detail > .001 || this.lift.value > .401);
    this.pendingSlot = withdraw ? index : null;
    this.seeking = !snap && mode === "detail" && !withdraw && !direct && (this.seeking || change);
    if (change && !withdraw) {
      if (direct) {
        // Measure from the actual tracks on retarget, using the nearest copy
        // of the destination in both axes of the looping rack.
        const cell = this.data.selectionCell(index, this.selectedCell);
        const travel = this.trackDistance(this.cellPosition(cell));
        const peak = .12 + .06 * ease((travel - ROW_SPACING) / 2.5);
        if (this.swap?.phase === "seal") {
          Object.assign(this.swap, { targetSlot: index, targetCell: cell, peak });
        } else {
          const gliding = this.swap?.phase === "handoff";
          const initial = this.swap ? this.camera.position.distanceTo(this.cameraAim) / detailDistance - 1 : 0;
          this.swap = { phase: gliding ? "handoff" : "seal", targetSlot: index, targetCell: cell,
            age: 0, initial, peak };
          if (gliding) this.selectIndex(index, { cell });
          else {
            this.returnY = this.model.position.y;
            this.decryption.leave();
          }
        }
      } else if (snap) this.replaceSelection(index);
      else this.selectIndex(index);
    }
    if (this.swap?.phase !== "seal") this.setExtraction(mode === "detail" && !withdraw && !this.seeking);
    if (snap) this.drawImmediately();
    return result;
  }
  private setExtraction(extract: boolean) {
    this.targetDetail = Number(extract && !this.data.empty);
    this.targetRotation = this.targetDetail ? detailRotation : 0;
    if (this.targetDetail) {
      this.returnY = null;
      this.decryption.enter();
    } else {
      if (this.rotation !== 0) this.returnY ??= this.model.position.y;
      this.decryption.leave();
    }
  }
  // No outgoing copy is needed at a physical handoff or on an immediate cut.
  private replaceSelection(index: number) {
    this.lift.value = this.lift.velocity = 0;
    this.selectIndex(index);
  }
  private advanceSelection() {
    if (this.pendingSlot !== null && this.returnY === null && this.lift.value <= .001) {
      this.replaceSelection(this.pendingSlot);
      this.pendingSlot = null;
      this.seeking = this.mode === "detail";
    }
    if (this.seeking && this.tracksAligned(.06)) {
      this.seeking = false;
      this.setExtraction(true);
    }
  }
  private trackDistance(position: THREE.Vector3) {
    return Math.hypot(position.x - this.columnCamera.value, position.z + 2.17 + this.rail.value);
  }
  private tracksAligned(tolerance: number) {
    const chosen = this.cellPosition(this.selectedCell);
    return Math.abs(this.columnCamera.value - chosen.x) < tolerance &&
      Math.abs(this.rail.value + 2.17 + chosen.z) < tolerance &&
      Math.abs(this.shoulder.value - this.selectedCell.row) < tolerance &&
      Math.abs(this.laneFocus.value - this.selectedCell.lane) < tolerance;
  }
  private settleMode() {
    this.resolveMode?.(true);
    this.resolveMode = undefined;
  }
  setReducedMotion(reduced: boolean) {
    this.setMotion(reduced ? reducedMotion() : fullMotion());
    if (reduced && this.introStart !== null) {
      this.introStart = null;
      this.releaseIntroHUD();
      this.reveal = this.targetReveal;
    }
    if (reduced && this.loaded) {
      if (this.themePending) this.theme.set(this.options.dark, performance.now() / 1000, this.selectedCell, true);
      this.drawImmediately();
    }
  }
  pause() {
    this.cancelFrame();
    this.paused = true;
    this.schedulePausedTheme();
    this.cancelPointer();
    if (this.governor) this.updateGovernor(performance.now());
  }
  private cancelFrame() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
  private schedulePausedTheme() {
    if (!this.themePending || this.disposed || document.hidden || this.raf || this.pendingDrawTimer) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.drawFrame(performance.now() / 1000);
    });
  }
  private cancelDrawRetry() {
    clearTimeout(this.pendingDrawTimer);
    this.pendingDrawTimer = 0;
  }
  resume() {
    if (this.disposed || !this.paused || this.calibrating) return;
    this.cancelFrame();
    this.cancelDrawRetry();
    this.paused = false;
    this.renderState.invalidate();
    this.wakeCadence();
    this.waking = true;
    this.refresh.reset(this.lastSubmittedFrame);
    this.raf = requestAnimationFrame(this.frame);
  }
  private drawIntroOverlay(frame: number) {
    // Diagnostic playIntro() without a shell handoff has no title.
    if (!this.introReveal || this.mode !== "archive" || !this.options.index.records.length) return;
    if (this.introOverlay === undefined) {
      try {
        this.introMotion ??= matchMedia("(prefers-reduced-motion: reduce)");
        this.introOverlay = new IntroOverlay(this.container, this.viewportWidth, this.viewportHeight);
      } catch {
        // Decorative setup must never block playback or retry on every draw.
        this.introOverlay = null;
      }
    }
    this.introOverlay?.render(frame, !!this.introMotion?.matches);
  }
  private clearIntroOverlay() {
    this.introOverlay?.dispose();
    this.introOverlay = undefined;
  }
  private releaseIntroHUD(animate = false) {
    this.clearIntroOverlay();
    const reveal = this.introReveal;
    this.introReveal = undefined;
    reveal?.(animate);
  }
  cancelIntro() {
    const playing = this.introStart !== null || this.awaitingIntro;
    this.introRequested = false;
    this.introStart = null;
    this.awaitingIntro = false;
    this.releaseIntroHUD();
    if (this.initialized && !this.calibrating) this.renderer.domElement.style.opacity = "1";
    if (playing && this.mode === "archive") {
      this.lastInteraction = performance.now() / 1000;
      this.drawImmediately();
    }
  }
  holdIntro(onReveal?: (animate: boolean) => void) {
    if (this.disposed) return;
    this.introStart = null;
    this.introRequested = false;
    this.releaseIntroHUD();
    this.cancelPointer();
    this.awaitingIntro = true;
    this.introReveal = onReveal;
  }
  playIntro() {
    if (this.disposed || this.mode !== "archive") return;
    this.clearIntroOverlay();
    if (this.calibrating) { this.introRequested = true; return; }
    this.awaitingIntro = false;
    this.renderer.domElement.style.opacity = "1";
    this.resetCopies();
    this.cancelPointer();
    this.hoverLifts.clear();
    this.pointer.set(0, 0);
    this.introStart = this.motion.selectionTransition ? performance.now() / 1000 : null;
    this.perf?.mark("intro start");
    if (this.introStart === null) {
      this.releaseIntroHUD();
      this.drawImmediately();
    }
    this.resume();
  }
  async waitUntilReady() {
    let timer = 0;
    this.gateDeadline = Math.min(this.gateDeadline, performance.now() + 2000);
    const timeout = new Promise<void>(resolve => { timer = window.setTimeout(() => {
      if (this.baselinePrepared) this.prepareReleased = true;
      resolve();
    }, 2000); });
    try {
      // Compilation cannot be preempted: never expose an unprepared baseline.
      await this.baselineReady;
      await Promise.race([this.ready, timeout]);
      this.prepareReleased = true;
      // Once a target warm-up starts, finish the entire replacement before revealing it.
      await this.targetWarm;
      await this.warmFrame;
      this.submitPreparedView();
      if (!this.awaitingIntro) this.renderer.domElement.style.opacity = "1";
    } finally { clearTimeout(timer); }
  }
  async initialize() {
    this.initialized = true;
    this.calibrating = true;
    this.clock = performance.now() / 1000;
    this.lastInteraction = this.clock;
    try {
      await yieldPreparation();
      await this.compileTier(this.activeLevel, this.quality);
      if (this.visit) {
        // Pre-link both the direct and composer programs while the logo
        // still masks the canvas. AA sample counts do not affect programs.
        for (const level of ["low", "medium", "high"] as const)
          await this.compileTier(level, qualityPresets[level]);
      }
      await this.options.preparation?.("warm");
      await yieldPreparation();
      await this.warmTier();
      this.baselinePrepared = true;
      if (performance.now() >= this.gateDeadline) this.prepareReleased = true;
      this.baselineResolve();
      if (this.qualityPreference === "auto" && !this.rememberedQuality && !this.prepareReleased) {
        const baseline = this.governor.memory();
        const baselineMs = await this.measureCapture();
        const candidate = this.governor.upgradeCandidate(baselineMs);
        let highMs: number | undefined;
        if (this.calibrationInterrupted()) this.governor.lockQuality(baseline);
        else if (candidate || this.governor.calibrate(performance.now(), baselineMs)) {
          const target = candidate ?? this.governor.state();
          await this.compileTier(target.level, target.quality);
          if (!this.calibrationInterrupted()) await this.options.preparation?.("settle");
          if (this.calibrationInterrupted()) this.governor.lockQuality(baseline);
          else {
            // The reveal gate must also wait for verification and any restoration.
            this.targetWarm = this.prepareTarget(target, baseline, baselineMs);
            highMs = await this.targetWarm;
            this.targetWarm = null;
          }
        }
        const measured = this.governor.state();
        this.perf?.mark("prepare measured", { level: measured.level, scale: measured.scale, capture: measured.capture,
          baselineMs, highMs, budget: CALIBRATION_BUDGET, shots: calibrationShots });
      } else if (this.qualityPreference === "auto") this.perf?.mark("prepare measured", {
        skipped: this.rememberedQuality ? "remembered locked quality" : "reveal deadline; using compiled warm baseline" });
      this.measuring = false;
      this.submitPreparedView();
      this.preparing = false;
      if (this.pendingQuality) this.applyGovernorQuality();
      else this.persistQuality();
      this.perf?.mark("scene ready", { level: this.activeLevel, programs: this.renderer.info.programs?.length ?? 0 });
      this.readyResolve();
      if (this.introRequested) { this.introRequested = false; this.playIntro(); }
    } catch (error) {
      this.baselineResolve();
      this.readyReject(error);
      this.dispose();
    }
  }
  private calibrationInterrupted() {
    return this.prepareReleased || document.hidden || !!this.pendingQuality || performance.now() >= this.gateDeadline;
  }
  private applyPreparedQuality(state: GovernorState) {
    this.qualityScale = state.scale;
    this.captureScale = state.capture;
    this.activeLevel = state.level;
    this.applyQuality(state.level, state.quality);
  }
  private async prepareTarget(target: GovernorState, baseline: QualityResult, baselineMs: number) {
    const previous = this.governor.state();
    this.applyPreparedQuality(target);
    await this.warmTier();
    if (target.level !== "high") return;
    const highMs = this.calibrationInterrupted() ? 0 : await this.measureCapture();
    if (this.calibrationInterrupted() || !this.governor.calibrate(performance.now(), baselineMs, highMs)) {
      this.governor.lockQuality(baseline);
      this.applyPreparedQuality(previous);
    }
    return highMs;
  }
  private async measureCapture() {
    this.measuring = true;
    const samples: number[] = [];
    try {
      // Live archive and inspection both use SSAO. Force shadow updates as during interaction.
      for (const shot of calibrationShots) {
        for (let frame = 0; frame < 3; frame++) {
          if (this.calibrationInterrupted()) return 0;
          await yieldPreparation();
          if (this.calibrationInterrupted()) return 0;
          const programs = this.renderer.info.programs?.length ?? 0;
          this.lastGPUFrameTime = null;
          this.warmFrame = this.hiddenFrame(shot);
          await this.warmFrame;
          this.warmFrame = null;
          const ms = this.lastGPUFrameTime;
          // Discard each shot's first frame, including target allocation and newly visible geometry.
          if (frame > 0 && ms !== null && ms > 0 && Number.isFinite(ms) && (this.renderer.info.programs?.length ?? 0) === programs)
            samples.push(ms);
        }
      }
    } finally { this.measuring = false; }
    return samples.length === calibrationShots.length * 2 ? percentile(samples, .75) : 0;
  }
  private async drainGPU() {
    do {
      if (this.disposed || this.renderer.getContext().isContextLost()) throw new Error("webgl-context-lost");
      await new Promise<void>(resolve => setTimeout(resolve, 4));
      this.gpu.poll(); this.perf?.poll();
    } while (!this.gpu.idle || this.gpu.hasPendingQueries || this.perf?.hasPendingQueries);
  }
  private async hiddenFrame(view: "entry" | "seek" | "lift" | "detail" | "rack", dark?: boolean) {
    const phase = this.measuring ? "prepare measure" : "prepare warm";
    const markDetail = { level: this.activeLevel, view, dark: dark ?? this.options.dark };
    performance.mark(`rl:${phase} draw start`, { detail: markDetail });
    const time = performance.now() / 1000;
    const detail = this.targetDetail;
    const mode = this.mode;
    this.snap = true;
    this.renderState.invalidate();
    if (dark !== undefined) this.theme.set(dark, time, this.selectedCell, true);
    const live = view === "seek" || view === "detail";
    const rotation = this.targetRotation;
    if (live) {
      this.mode = view === "detail" ? "detail" : "archive";
      this.targetDetail = Number(view === "detail");
      this.targetRotation = this.targetDetail ? detailRotation : 0;
      if (this.measuring) this.shadowState.invalidate();
    }
    this.perf?.beginTick(true);
    this.update(time, live ? undefined :
      { frame: view === "entry" ? 695 : view === "lift" ? 778 : 730 });
    this.perf?.endTick();
    this.snap = false;
    this.targetRotation = rotation;
    this.targetDetail = detail;
    this.mode = mode;
    performance.mark(`rl:${phase} draw end`, { detail: markDetail });
    performance.mark(`rl:${phase} drain start`, { detail: markDetail });
    try { await this.drainGPU(); }
    finally { performance.mark(`rl:${phase} drain end`, { detail: markDetail }); }
  }
  private async warmTier() {
    const start = performance.now();
    try {
      for (const [view, dark] of [["entry", true], ["rack", false], ["lift", !this.options.dark], ["detail", this.options.dark]] as const) {
        await yieldPreparation();
        this.warmFrame = this.hiddenFrame(view, dark);
        await this.warmFrame;
        this.warmFrame = null;
      }
    } finally {
      this.restorePreparedView();
    }
    this.perf?.mark("prepare warm", { level: this.activeLevel, ms: performance.now() - start });
  }
  private restorePreparedView() {
    this.theme.set(this.options.dark, performance.now() / 1000, this.selectedCell, true);
    this.renderState.invalidate();
    this.shadowState.invalidate();
    this.clock = performance.now() / 1000;
    this.lastInteraction = this.clock;
  }
  // Both normal completion and the optional-work deadline pass here. Hidden
  // draws have drained their fences, so submit one fresh frame before reveal.
  private submitPreparedView() {
    if (!this.calibrating || this.disposed) return;
    this.restorePreparedView();
    if (this.resizePending) { this.resizePending = false; this.resize(); }
    this.idleGain = 0;
    this.decryption.select();
    this.setExtraction(this.mode === "detail");
    this.resetCopies();
    this.snap = true;
    this.perf?.beginTick(true);
    try {
      this.update(this.clock, this.awaitingIntro ? { frame: firstFrame } : undefined);
    } finally {
      this.perf?.endTick();
      this.snap = false;
    }
    this.calibrating = false;
    // Start cold Home breathing on the next real tick, after the snapped pose.
    if (this.mode === "archive") this.lastInteraction = -Infinity;
    this.settleMode();
  }
  private frame = (milliseconds: number) => {
    if (this.paused || this.disposed) return;
    const ready = this.gpu.poll(milliseconds);
    this.perf?.poll();
    this.updateGovernor(milliseconds);
    const due = this.refresh.tick(milliseconds, this.governor.state().k);
    this.governor.setRefresh(this.refresh.period);
    this.perf?.beginTick(ready, !due);
    if (!ready && due) this.governor.gpuWait();
    if (ready && due) this.drawFrame(milliseconds / 1000);
    this.perf?.endTick();
    this.raf = requestAnimationFrame(this.frame);
  };
  private resetCopies() {
    this.swap = null;
    for (const old of this.outgoing) {
      this.scene.remove(old.group);
      this.appearance.dispose(old.group);
    }
    this.outgoing = [];
    this.pulses = [];
    this.returnY = null;
  }
  private drawImmediately() {
    if (!this.loaded || !this.initialized || this.calibrating) return;
    this.snapPending = true;
    this.renderState.invalidate();
    this.drawFrame(performance.now() / 1000);
  }
  private drawFrame(time: number) {
    if (this.disposed || !this.loaded || !this.initialized || this.calibrating) return;
    // Any admitted paused redraw also services the wave. On backpressure
    // the existing retry timer owns the next attempt instead of a second RAF.
    if (this.paused) {
      this.cancelFrame();
      if (this.themePending && document.hidden) return;
    }
    // Warm-up is not a policy sample. Until the first live result establishes
    // cadence, submit only one live frame rather than an unpaced two-frame burst.
    if (!this.gpu.poll() || !this.liveSamples && !this.gpu.idle) {
      this.renderState.invalidate();
      if (this.paused && !this.pendingDrawTimer) this.pendingDrawTimer = window.setTimeout(() => {
        this.pendingDrawTimer = 0;
        if (this.paused) this.drawFrame(performance.now() / 1000);
      }, 16);
      return;
    }
    // A resize clears the drawing buffer. Commit it only once a replacement
    // frame can be submitted, never between the DOM swap and a paced GPU tick.
    if (this.pendingDrawTimer) this.cancelDrawRetry();
    this.commitFrameSettings();
    const frozen = this.paused && this.themePending && !this.snapPending;
    let cinematic = this.awaitingIntro ? { frame: firstFrame } : undefined;
    if (this.introStart !== null) {
      const elapsed = Math.max(0, time - this.introStart) * filmFPS;
      // Preserve exact frame timestamps across subtraction of a large clock origin.
      const nearest = Math.round(elapsed);
      const frame = firstFrame + (time === this.introStart + nearest / filmFPS ? nearest : elapsed);
      // Even a late RAF commits the exact interactive endpoint before release.
      cinematic = { frame: Math.min(frame, previewFrame) };
      // Cinematic frames already suppress breathing. Only input restarts the quiet window.
      if (frame >= hudFrame) this.releaseIntroHUD(frame < previewFrame);
      else if (frame >= firstFrame + 1) this.drawIntroOverlay(frame);
      else if (this.introOverlay) this.clearIntroOverlay();
      if (frame >= previewFrame) this.introStart = null;
    }
    if (this.snapPending) {
      this.snapPending = false;
      const destination = this.swap?.targetSlot ?? this.pendingSlot;
      if (destination != null && destination !== this.selectedSlot) this.replaceSelection(destination);
      this.pendingSlot = null;
      this.seeking = false;
      this.resetCopies();
      this.setExtraction(this.mode === "detail");
      this.snap = true;
    } else if (!frozen) this.advanceSelection();
    // A short array can run out of visible changes before the wave ends.
    // Still submit its endpoint, including after a delayed GPU retry.
    if (this.themePending && !this.theme.isActive(time)) this.renderState.invalidate();
    try {
      this.update(frozen ? this.clock : time, cinematic, time, frozen);
    } finally { this.snap = false; }
    this.themePending = this.theme.isActive(time);
    if (this.paused) this.schedulePausedTheme();
    if (this.awaitingIntro) {
      this.renderer.domElement.style.opacity = "1";
      this.settleMode();
      return;
    }
    if (!this.resolveMode || this.swap || cinematic || this.pendingSlot !== null || this.seeking) return;
    const targetLift = this.targetDetail ? INSPECTION_LIFT : this.mode === "ambient" || this.data.empty ? 0 : .4;
    if ((this.cameraSettled && this.tracksAligned(.002) &&
        Math.abs(this.columnCamera.velocity) < .002 && Math.abs(this.rail.velocity) < .002 &&
        Math.abs(this.detail - this.targetDetail) < .001 && Math.abs(this.lift.value - targetLift) < .001 &&
        this.returnY === null && this.outgoing.length === 0 && (this.mode !== "ambient" || !this.model.visible) &&
        (!this.targetDetail || this.decryption.frame.phase === "clear"))) this.settleMode();
  }
  // Keep this short movement independent of the much longer detail-mode
  // springs. Cancelling a navigation leaves the archive at its original pose.
  private profileStart?: number;
  setProfileLift(active: boolean) {
    this.profileStart = active && this.mode === "archive" && this.motion.detailTransition
      ? performance.now() / 1000 : undefined;
    this.wakeCadence();
    this.renderState.invalidate();
  }
  selectedCardRect(): DOMRect | null {
    if (!this.loaded || this.data.empty || this.awaitingIntro || this.disposed) return null;
    this.model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(this.model);
    const host = this.renderer.domElement.getBoundingClientRect();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const point = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      point.set(i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z).project(this.camera);
      const x = host.left + (point.x + 1) * host.width / 2;
      const y = host.top + (1 - point.y) * host.height / 2;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return new DOMRect(left, top, right - left, bottom - top);
  }
  on<K extends keyof SceneEvents>(event: K, handler: SceneEvents[K]): () => void {
    this.events[event].add(handler);
    return () => this.events[event].delete(handler);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseIntroHUD();
    this.pause();
    this.perf?.dispose();
    this.gpu?.dispose();
    clearTimeout(this.pendingDrawTimer);
    this.observer?.disconnect();
    this.resolveMode?.(false);
    this.inputEvents.abort();
    this.cancelPointer();
    if (this.perf) delete window.__rlScene;
    disposeThreeTree(this.scene);
    (this.scene.userData.archiveEnvironment as THREE.WebGLRenderTarget | undefined)?.dispose();
    this.events.select.clear();
    this.events.activate.clear();
    this.events.hover.clear();
    this.events.quality.clear();
    this.visit?.dispose();
    this.appearance.disposeSources();
    this.model.clear();
    this.outgoing = [];
    this.instances = [];
    this.light?.shadow.map?.dispose();
    for (const pass of this.aoVariants.values()) if (pass !== this.ao) pass.dispose();
    this.aoVariants.clear();
    for (const material of this.compileMaterials) material.dispose();
    this.compileMaterials = [];
    this.releaseSMAA();
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.inspection.root.remove();
    this.renderer.domElement.remove();
    this.loaded = false;
  }
  private theme = new ThemeWave();
  private subduedIndex = { value: 0 };
  private superPerformance = false;
  setSuperPerformance(enabled: boolean) {
    if (this.superPerformance === enabled) return;
    this.renderState.invalidate();
    this.superPerformance = enabled;
    if (this.visit) return; // Film uses one opaque bank in all tiers.
    this.appearance.setFast(enabled);
    for (const inst of this.instances) {
      const original = (inst.userData.fullMaterial ??= inst.material) as THREE.MeshPhysicalMaterial;
      if (enabled && !inst.userData.fastMaterial) {
        const fast = original.clone();
        fast.onBeforeCompile = original.onBeforeCompile;
        fast.customProgramCacheKey = original.customProgramCacheKey.bind(original);
        fast.transmission = 0;
        fast.clearcoat = 0;
        fast.roughness = Math.max(.34, original.roughness);
        this.appearance.registerFast(original.name.replace(/\.\d+$/, ""), fast);
        inst.userData.fastMaterial = fast;
      }
      inst.material = enabled ? inst.userData.fastMaterial : original;
    }
  }
  private themeAttribute?: THREE.InstancedBufferAttribute;
  get themeAmount() { return this.theme.background(performance.now() / 1000); }
  setTheme(dark: boolean, immediate = false) {
    this.wakeCadence();
    this.renderState.invalidate();
    this.options.dark = dark;
    const time = performance.now() / 1000;
    const ready = this.loaded && this.initialized && !this.calibrating;
    this.theme.set(dark, time, this.selectedCell, immediate || !ready || document.hidden || !this.motion.surfaceTransitions);
    this.themePending = ready;
    if (ready && this.paused) this.drawFrame(time);
  }
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  // The reference uses a long lens 72–140 units from the cassette. A 0.1 near
  // plane quantizes adjacent optical layers to the same depth (visible shimmer).
  // All visible foreground geometry is beyond 5; retain the framing and lens.
  readonly camera = new THREE.PerspectiveCamera(34, 16 / 9, 5, 300);
  private composer!: EffectComposer;
  private floor!: THREE.Mesh;
  private floorFade = { value: 0 };
  private ao!: SharedDepthAO;
  private bokeh!: BokehPass;
  private instances: THREE.InstancedMesh[] = [];
  private matrixUpdates?: InstanceUpdates;
  private themeUpdates?: InstanceUpdates;
  private renderState = new RenderState();
  private shadowState = new RenderState();
  private shadowDirty = true;
  private idleShadowFrames = 0;
  private visibility = new ArchiveVisibility();
  private drawCoverage = new ArchiveDrawCoverage();
  private shadowCoverage?: ArchiveShadowCoverage;
  private instanceCapacity = LOOP_COLUMNS * LOOP_ROWS;
  private drawnCells: ArchiveCell[] = [];
  private model = new THREE.Group();
  private visit?: Visit;
  private appearance = new CardAppearance();
  private inspection = new InspectionOverlay();
  private projectCard = (x: number, y: number): [number, number] => {
    const p = this.model.localToWorld(new THREE.Vector3(x, y, .255)).project(this.camera);
    return [(1 + p.x) * this.viewportWidth / 2, (1 - p.y) * this.viewportHeight / 2];
  };
  private decryption = new DecryptionController();
  private cursor = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();
  private dummy = new THREE.Object3D();
  private readonly fixedCells = Array.from({ length: 160 }, (_, i) => poolCell(i));
  private selectedCell: ArchiveCell = { lane: 2, row: 12 };
  private looping = false;
  private lift = { value: 0, velocity: 0 };
  private rail = { value: 0, velocity: 0 };
  private shoulder = { value: 12, velocity: 0 };
  private laneFocus = { value: 2, velocity: 0 };
  private columnCamera = { value: 0, velocity: 0 };
  private returnY: number | null = null;
  private pulseGain = 1;
  private idleGain = 0;
  private lastInteraction = 0;
  private cameraAim = new THREE.Vector3();
  private outgoing: {
    group: THREE.Group;
    handoff: boolean;
    yaw: number;
    slot: number;
    cell: ArchiveCell;
    lift: { value: number; velocity: number };
    returnY: number | null;
    clarity: number;
  }[] = [];
  private pulses: { row: number; lane: number; time: number }[] = [];
  private selectedSlot = 76;
  private detail = 0;
  private targetDetail = 0;
  private reveal = 0;
  private targetReveal = 0;
  private waking = false;
  private last = 0;
  private pointer = new THREE.Vector2();
  private hoverCell: ArchiveCell | null = null;
  private hoverLifts = new Map<string, number>();
  private archiveDrag = new ArchiveDrag();
  private dragTrack: DragPosition | null = null;
  private navigatingDrag = false;
  private archiveMomentum: { motion: ArchivePlaneMomentum; time: number } | null = null;
  private holdingArchive = false;
  private cancelPointer = (_keepMouse = false) => {};
  private clearHover = (_keepMouse = false) => {};
  private flushHover = () => {};
  private rotation = 0;
  private targetRotation = 0;
  private light!: THREE.DirectionalLight;
  private clock = 0;
  private loaded = false;
  private labelCanvas = document.createElement("canvas");
  private labelTexture?: THREE.Texture;
  private labelMark = new Image();
  private motion: MotionPreferences = fullMotion();
  private quality = qualityPresets.high;
  private appliedQuality = "";
  private scenePass!: MSAAScenePass;
  private smaa?: SMAAPass;
  private pendingSMAA?: SMAAPass;
  private captureDistant = false;
  private aoKernelSize = 32;
  private perf?: PerfProbe;
  constructor(
    private container: HTMLElement,
    private readonly options: SceneOptions,
    private readonly lightingLook: LightingLook = "baseline",
  ) {
    this.viewportWidth = Math.max(1, container.clientWidth);
    this.viewportHeight = Math.max(1, container.clientHeight);
    this.data = new ArchiveData(options.index);
    this.awaitingIntro = options.awaitIntro;
    this.qualityPreference = options.quality;
    performance.mark("rl:renderer create start");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!context) throw new Error("webgl2-unavailable");
    this.renderer = new THREE.WebGLRenderer({
      canvas, context,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    performance.mark("rl:renderer create end");
  }
  private async setup() {
    const { options, container, lightingLook } = this;
    const canvas = this.renderer.domElement;
    const context = this.renderer.getContext() as WebGL2RenderingContext;
    performance.mark("rl:setup quality start");
    let start: QualityResult | undefined;
    const debug = context.getExtension("WEBGL_debug_renderer_info");
    this.rendererName = String(context.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : context.RENDERER));
    this.qualityStorageKey = this.memoryKey();
    try {
      const saved = parseRememberedQuality(localStorage.getItem(this.qualityStorageKey));
      if (saved) { start = saved; this.rememberedQuality = true; }
    } catch { /* GPU memory is optional when storage is unavailable. */ }
    this.governor = new QualityGovernor(options.quality, options.fps, start, options.transmission, options.antialias,
      !context.getExtension("EXT_disjoint_timer_query_webgl2"));
    const probe = perfEnabled();
    this.gpu = new GPUFrameTiming(context, this.measureGPUFrame, probe);
    performance.mark("rl:setup quality end");
    await yieldPreparation();
    performance.mark("rl:setup renderer start");
    this.renderer.setPixelRatio(
      Math.min(devicePixelRatio, 1.5) *
        Math.min(innerWidth / 1920, innerHeight / 1080),
    );
    this.renderer.setSize(this.viewportWidth, this.viewportHeight);
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = true;
    // All composer passes see the same geometry within one application frame.
    // Generate the shadow map in the beauty pass and reuse it in depth/normal passes.
    this.renderer.shadowMap.autoUpdate = false;
    // Three 0.183 normalizes deprecated PCFSoft to PCF on its first shadow draw.
    // Select that actual mode before compiling, not halfway through warm-up.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.setAttribute(
      "aria-label",
      "三维研究档案阵列，点击选择，左右拖动切列，上下拖动或滚轮切换列内档案",
    );
    Object.assign(canvas.style, { display: "block", width: "100%", height: "100%", touchAction: "none", opacity: "0" });
    container.append(canvas, this.inspection.root);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.renderState.invalidate();
      this.shadowState.invalidate();
      this.gpu.dispose();
      this.gpu = new GPUFrameTiming(context, this.measureGPUFrame, probe);
      this.refresh.reset();
      this.shadowDirty = true;
      if (this.paused) this.drawFrame(performance.now() / 1000);
    }, { signal: this.inputEvents.signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.baselinePrepared && this.preparing) this.prepareReleased = true;
      this.renderState.invalidate();
      this.governor.setSamplingEligible(false);
      this.refresh.reset();
      this.wakeCadence();
    }, { signal: this.inputEvents.signal });
    document.addEventListener("keydown", this.wakeCadence, { signal: this.inputEvents.signal });
    performance.mark("rl:setup renderer end");
    await yieldPreparation();
    performance.mark("rl:setup lighting start");
    this.scene.background = new THREE.Color("#eae5e1");
    // The frame updates world matrices once after simulation; subsequent
    // beauty, normal, depth and transmission renders reuse those same matrices.
    this.scene.matrixWorldAutoUpdate = false;
    this.scene.fog = new THREE.Fog("#eae5e1", 22, 47);
    // Keep a single linear color through theme waves and the Standard gate.
    this.scene.fog.color = this.scene.background;
    this.light = createArchiveLighting(this.renderer, this.scene, lightingLook);
    this.light.castShadow = true;
    Object.assign(this.light.shadow.camera, {
      left: -16,
      right: 16,
      top: 15,
      bottom: -15,
      near: 0.1,
      far: 45,
    });
    this.light.shadow.mapSize.set(2048, 2048);
    this.light.shadow.normalBias = lightingLook === "refined" ? 0.018 : 0.035;
    this.light.shadow.bias = lightingLook === "refined" ? -0.00012 : -0.0003;
    this.light.shadow.radius = 4;
    const floor = this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: "#d8c9b9", roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.material.onBeforeCompile = shader => {
      shader.uniforms.floorFade = this.floorFade;
      shader.fragmentShader = "uniform float floorFade;\n" + shader.fragmentShader.replace(
        "#include <fog_fragment>", `
          #include <fog_fragment>
          #ifdef USE_FOG
          gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,floorFade);
          #endif
        `);
    };
    floor.name = "archive-floor";
    floor.position.y = -4.63;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.camera.position.set(-62.26, 35.98, 43.28);
    this.cameraAim.set(-0.5, 1.1, 0.4);
    this.camera.fov = 6.15;
    this.camera.lookAt(this.cameraAim);
    performance.mark("rl:setup lighting end");
    await yieldPreparation();
    performance.mark("rl:setup composer start");
    this.composer = new EffectComposer(this.renderer);
    this.scenePass = new MSAAScenePass(this.scene, this.camera, this.composer.readBuffer);
    this.composer.addPass(this.scenePass);
    performance.mark("rl:setup composer end");
    await yieldPreparation();
    performance.mark("rl:setup ao start");
    this.ao = new SharedDepthAO(
      this.scene,
      this.camera,
      this.viewportWidth,
      this.viewportHeight,
    );
    this.ao.kernelRadius = lightingLook === "refined" ? 0.44 : 0.38;
    this.ao.minDistance = 0.001;
    this.ao.maxDistance = 0.09;
    this.composer.addPass(this.ao);
    performance.mark("rl:setup ao end");
    await yieldPreparation();
    performance.mark("rl:setup bokeh start");
    this.bokeh = new SharedDepthBokeh(this.scene, this.camera, {
      focus: 25,
      aperture: 0.0018,
      maxblur: 0.011,
    }, () => this.ao);
    this.composer.addPass(this.bokeh);
    this.composer.addPass(new OutputPass());
    if (options.antialias === "smaa" && this.governor.state().level !== "low") await this.prepareSMAA();
    performance.mark("rl:setup bokeh end");
    await yieldPreparation();
    performance.mark("rl:setup bindings start");
    this.bindPointer();
    // Capture before picking or shell shortcuts so the same input can browse the archive.
    const skipIntro = () => {
      if (this.introStart !== null) this.cancelIntro();
    };
    for (const event of ["keydown", "pointerdown", "click", "wheel"]) {
      window.addEventListener(event, skipIntro, { capture: true, passive: true, signal: this.inputEvents.signal });
    }
    this.observer = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
      if (w === this.viewportWidth && h === this.viewportHeight) return;
      this.viewportWidth = w; this.viewportHeight = h;
      this.cancelPointer();
      this.wakeCadence();
      this.resizePending = true;
      if (this.paused) this.drawFrame(performance.now() / 1000);
    });
    window.addEventListener("resize", () => {
      this.wakeCadence();
      this.resizePending = true; // Includes DPR changes with unchanged CSS size.
      if (this.paused) this.drawFrame(performance.now() / 1000);
    }, { signal: this.inputEvents.signal });
    this.observer.observe(container);
    performance.mark("rl:setup bindings end");
    await yieldPreparation();
    performance.mark("rl:setup probe start");
    if (probe) {
      this.perf = new PerfProbe(this.renderer, this.composer,
        pass => pass === this.ao ? "ssao" : pass === this.bokeh ? "dof" : pass === this.smaa ? "smaa" : pass instanceof RenderPass ? "scene" : pass instanceof OutputPass ? "output" : "pass",
        () => ({ mode: this.mode, paused: this.paused, quality: this.activeLevel, level: this.activeLevel, scale: this.qualityScale,
          antialias: this.antialias, capture: this.captureScale, renderQuality: this.container.dataset.renderQuality, fast: this.superPerformance, msaa: this.scenePass.samples, captureScale: this.renderer.transmissionResolutionScale, governor: this.governor.state() }),
        this.measureGPUFrame);
      window.__rlScene = {
        rotorsReady: () => !!this.visit?.rotors,
        showcase: () => this.showcase && { ...this.showcase },
        capture: async ({ blankLabel = false, layout, dark = this.options.dark, hover = false, time = 60, distant = false } = {}) => {
          await this.ready;
          if (blankLabel) {
            if (this.mode !== "detail" || !this.visit?.rotors) throw Error("Detail rotors unavailable");
            this.drawLabel(-1); // Missing record leaves only the stock brand strip.
          }
          if (layout) this.setLayout(layout);
          this.themePending = false;
          this.pause();
          this.cancelDrawRetry();
          await this.drainGPU();
          this.commitFrameSettings();
          this.introStart = null;
          this.awaitingIntro = false;
          this.releaseIntroHUD();
          this.looping = true;
          this.targetReveal = 1;
          this.reveal = 1;
          this.detail = this.targetDetail;
          this.returnY = null;
          this.pulses = [];
          this.hoverLifts.clear();
          this.setHover(hover ? { lane: this.selectedCell.lane + 1, row: this.selectedCell.row } : null);
          this.pointer.set(0, 0);
          this.idleGain = 1;
          this.captureDistant = distant;
          this.lastInteraction = time - 10;
          this.theme.set(dark, time, this.selectedCell, true);
          this.renderState.invalidate();
          const programs = this.renderer.info.programs?.length ?? 0;
          this.snap = true;
          // Keep hover eligibility during this synchronous debug draw, without
          // scheduling a RAF; leave the scene paused once the frame is submitted.
          this.paused = false;
          this.perf?.beginTick(true);
          try { this.update(time); }
          finally { this.paused = true; this.snap = false; this.perf?.endTick(); }
          await this.drainGPU();
          return { programsBefore: programs, programsAfter: this.renderer.info.programs?.length ?? 0,
            frame: this.perf?.snapshot().frames.at(-1), camera: this.camera.matrixWorld.toArray(),
            captureScale: this.renderer.transmissionResolutionScale, hovered: this.hoverCell !== null,
            antialias: this.antialias, msaa: this.scenePass.samples, renderQuality: JSON.parse(this.container.dataset.renderQuality!) };
        },
      };
    }
    performance.mark("rl:setup probe end");
  }
  async load() {
    await yieldPreparation();
    await this.setup();
    await yieldPreparation();
    this.perf?.mark("scene load start");
    this.labelMark.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(labelMarkSvg)}`;
    await this.labelMark.decode();
    const modelData = this.options.modelData ?? await (await fetch(this.options.modelUrl)).arrayBuffer();
    this.options.modelData = undefined;
    performance.mark("rl:model parse start");
    const [gltf, visit] = await Promise.all([
      new GLTFLoader().parseAsync(modelData, new URL(".", new URL(this.options.modelUrl, location.href)).href),
      loadVisit(this.options, this.renderer.capabilities.getMaxAnisotropy()),
    ]);
    this.visit = visit;
    // Usually resolves while the GLB is being prepared. A slow optional
    // response must never hold up the Film rack or the first detail frame.
    if (visit) void this.options.rotorData?.then(buffer => {
      if (!buffer || this.disposed) return;
      const rotors = visit.rotors = decodeRotors(buffer);
      if (!this.loaded) return;
      this.appearance.installRotors(this.model, rotors);
      for (const old of this.outgoing) this.appearance.installRotors(old.group, rotors);
      this.renderState.invalidate();
      if (this.paused) this.drawFrame(performance.now() / 1000);
    }).catch(error => console.warn("Using GLB reels", error));
    this.options.rotorData = undefined;
    if (visit) {
      this.appearance.stock = visit.stock;
      visit.installFocus(this.bokeh.materialBokeh);
      visit.lighting.finish.install(this.composer.passes.find(pass => pass instanceof OutputPass)!);
      this.scene.add(visit.lighting.finish.wall);
    }
    this.perf?.mark("model parsed");
    await yieldPreparation();
    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o);
    });
    const count = LOOP_COLUMNS * LOOP_ROWS;
    for (const mesh of meshes) {
      await yieldPreparation();
      // The cassette has one independent primitive per surface. Transfer
      // ownership to the scene and skip superseded artwork before setup.
      const mat = mesh.material as THREE.MeshPhysicalMaterial;
      const name = mat.name.replace(/\.\d+$/, "");
      if (name === "Carbon_Ink" || (visit && ["Printed_Label", "Case_Engraving", "Case_Engraving_Highlight", "Moulded_Lettering"].includes(name))) continue;
      const geom = mesh.geometry.applyMatrix4(mesh.matrixWorld);
      mat.envMapIntensity = 0.85;
      if (name === "Frosted_Polymer") {
        mat.color.set("#fffdfa");
        mat.transmission = 0.9;
        mat.thickness = 0.12;
        mat.roughness = FROSTED_ROUGHNESS;
        mat.ior = 1.46;
        mat.attenuationColor = new THREE.Color("#eee6df");
        mat.attenuationDistance = 2;
      }
      if (name === "Internal_Ceramic") {
        visit?.stock.stripRaisedInk(geom);
        mat.color.set(this.lightingLook === "refined" ? "#c4baae" : "#c7beb6");
        mat.roughness = 0.6;
      }
      if (name === "Printed_Label") mat.color.set("#eae5dc");
      if (name === "Ivory_Edges") {
        mat.color.set("#f0e7df");
        mat.roughness = 0.31;
        mat.transmission = 0.65;
        mat.thickness = 0.04;
      }
      if (name === "Optical_Diffuser") {
        mat.color.set("#e2dad4");
        mat.transmission = 0;
        mat.roughness = 0.7;
      }
      if (name === "Subsurface_Optics") {
        mat.color.set(this.lightingLook === "refined" ? "#b9a796" : "#b9aba1");
        mat.roughness = 0.36;
        mat.metalness = 0.08;
      }
      if (name === "Optical_Film_Edge") {
        mat.color.set("#9a897b");
        mat.roughness = 0.22;
        mat.metalness = 0.22;
      }
      if (name === "Optical_Edges") {
        // Internal refractive shoulders must be in the opaque capture: WebGL's
        // screen-space transmission cannot recursively sample another glass mesh.
        mat.transmission = 0;
        mat.color.set(this.lightingLook === "refined" ? "#d8c7b5" : "#d4c7be");
        mat.roughness = 0.18;
        mat.metalness = 0.14;
      }
      configureInternalOptics(name, mat);
      const selectedMesh = new THREE.Mesh(geom, mat);
      selectedMesh.userData.surface = name;
      selectedMesh.castShadow = name === "Optical_Diffuser";
      selectedMesh.receiveShadow = true;
      this.model.add(selectedMesh);
      // Only the shell, edge and fasteners remain visible within tightly packed rows.
      // Keep sub-millimetre optical/typographic geometry on the extracted cassette.
      if (
        ![
          "Frosted_Polymer",
          "Ivory_Edges",
          "Titanium_Fasteners",
          "Index_Inlay",
          "Optical_Diffuser",
        ].includes(name)
      ) {
        this.appearance.register(name, mat);
        continue;
      }
      const arrayMat = mat.clone();
      if (name === "Frosted_Polymer") {
        arrayMat.transmission = 0.78;
        if (this.lightingLook === "refined") {
          // Longer oblique paths pick up the warm body tint, while the thin
          // edges and the extracted clear cover retain a brighter response.
          arrayMat.thickness = 0.28;
          arrayMat.attenuationColor.set("#d4c7b4");
          arrayMat.attenuationDistance = 1.2;
        }
        arrayMat.transparent = false;
        arrayMat.color.set("#fff7ed");
        arrayMat.roughness = 0.28;
        arrayMat.clearcoat = 0.3;
        arrayMat.clearcoatRoughness = 0.25;
      }
      if (name === "Optical_Diffuser") arrayMat.color.set("#806447");
      if (name === "Ivory_Edges") {
        arrayMat.transmission = 0;
        arrayMat.color.set(
          this.lightingLook === "refined" ? "#dcc9b0" : "#fff5e9",
        );
        arrayMat.roughness = 0.38;
      }
      if (name === "Index_Inlay") {
        arrayMat.color.set("#e4d6c5");
        arrayMat.metalness = 0.05;
      }
      this.appearance.register(name, mat, arrayMat);
      this.themeAttribute ??= new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
      if (visit) continue;
      geom.setAttribute("archiveTheme", this.themeAttribute);
      themeMaterial(arrayMat, name, true, this.subduedIndex);
      const inst = new THREE.InstancedMesh(geom, arrayMat, count);
      // All surfaces move rigidly together; share the transform buffer on the GPU.
      inst.instanceMatrix = this.instances[0]?.instanceMatrix ?? inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.castShadow = name === "Optical_Diffuser";
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      this.instances.push(inst);
      this.scene.add(inst);
    }
    if (visit) {
      visit.lighting.attach(visit.tray, count);
      visit.tray.setAttribute("archiveTheme", this.themeAttribute!);
      const bank = new THREE.InstancedMesh(visit.tray, visit.material, count);
      bank.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Let the opaque rack occlude the PBR floor in both beauty and capture.
      bank.renderOrder = -1;
      bank.castShadow = true;
      bank.frustumCulled = false;
      this.instances.push(bank);
      this.scene.add(bank);
    }
    this.shadowCoverage = new ArchiveShadowCoverage(this.instances.find(mesh => mesh.castShadow)!);
    this.scene.add(this.shadowCoverage.mesh);
    await yieldPreparation();
    performance.mark("rl:label texture start");
    this.labelCanvas.width = 1536;
    this.labelCanvas.height = 660;
    const ink = this.labelMaterial(this.labelCanvas);
    this.labelTexture = ink.map!;
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.99, 0.46), ink);
    label.position.set(-1.36, 3.04, 0.255);
    visit?.stock.mount(label);
    this.model.add(label);
    this.appearance.prepare(this.model);
    if (visit?.rotors) this.appearance.installRotors(this.model, visit.rotors);
    this.appearance.apply(this.model, 0);
    this.drawLabel(0);
    performance.mark("rl:label texture end");
    // Match selectedCardRect's world bounds once in the final extraction pose.
    poseCard(this.model, 0, detailRotation);
    this.projectDetail = detailProjection(new THREE.Box3().setFromObject(this.model));
    poseCard(this.model, 0, 0);
    this.setLayout(this.options.initialLayout ?? null);
    this.scene.add(this.model);
    this.model.position.copy(this.cellPosition(poolCell(this.selectedSlot)));
    this.loaded = true;
    this.perf?.mark("scene built");
  }

  setMotion(value: MotionPreferences) {
    this.wakeCadence();
    if ((!value.pointerParallax || !value.dragMomentum) && (this.motion.pointerParallax || this.motion.dragMomentum)) this.cancelPointer();
    if (!value.dragMomentum) {
      this.archiveMomentum = null;
      this.columnCamera.velocity = 0;
      this.rail.velocity = 0;
    }
    if (!value.pointerParallax) this.pointer.set(0, 0);
    if (!value.selectionWave) this.pulses = [];
    if (!value.idleWave) this.idleGain = 0;
    this.motion = { ...value };
    if (!value.modelDecryption) {
      this.appearance.setClarity(this.model, this.modelClarity());
      for (const old of this.outgoing) {
        old.clarity = 0;
        this.appearance.setClarity(old.group, 0);
      }
    }
  }
  private modelClarity() {
    // Disabling the reveal animation preserves the material state of each mode.
    return this.motion.modelDecryption ? this.decryption.clarity : this.targetDetail;
  }
  getQuality(): SceneQualityState {
    const { fps, auto } = this.governor.state();
    return { level: this.activeLevel, scale: this.qualityScale, capture: this.captureScale, fps, auto };
  }
  setFrameRateCap(cap: FrameRateCap) {
    this.wakeCadence();
    this.governor.setCap(cap);
    this.notifyQuality();
  }
  setTransmission(preference: TransmissionPreference) {
    if (this.options.transmission === preference) return;
    this.options.transmission = preference;
    this.wakeCadence();
    this.governor.setTransmission(preference);
    this.applyGovernorQuality();
  }
  setAntialias(preference: AntialiasPreference) {
    if (this.options.antialias === preference) return;
    this.options.antialias = preference;
    this.wakeCadence();
    this.governor.setAntialias(preference);
    if (preference === "smaa" && this.governor.state().level !== "low" && !this.smaa) {
      this.requestSMAA();
      return;
    }
    this.applyGovernorQuality();
  }
  private get antialias() {
    if (this.superPerformance) return "native";
    if (this.smaa && this.composer.passes.includes(this.smaa)) return "smaa";
    return this.scenePass.samples ? `${this.scenePass.samples}x` : "off";
  }
  private releaseSMAA() {
    this.pendingSMAA?.dispose();
    this.pendingSMAA = undefined;
    if (!this.smaa) return;
    this.composer.removePass(this.smaa);
    this.smaa.dispose();
    this.smaa = undefined;
  }
  private requestSMAA() {
    if (this.pendingSMAA) return;
    void this.prepareSMAA().then(ready => {
      if (ready && !this.disposed && this.options.antialias === "smaa") this.applyGovernorQuality();
    });
  }
  private async prepareSMAA() {
    const pass = this.pendingSMAA = new SMAAPass();
    // Three loads the two embedded lookup images asynchronously. A paused
    // reader gets only one replacement draw, so wait for both before swapping.
    try {
      const lookups = Object.values(pass).filter(value => value instanceof THREE.Texture);
      await Promise.all(lookups.map(texture => (texture.image as HTMLImageElement).decode()));
      for (const texture of lookups) texture.needsUpdate = true;
    } catch {
      if (this.pendingSMAA === pass) this.releaseSMAA();
      return false;
    }
    if (this.pendingSMAA !== pass) return false;
    this.pendingSMAA = undefined;
    this.smaa = pass;
    return true;
  }
  private configureAA(quality: RenderQuality) {
    const preference = this.options.antialias;
    if (!this.superPerformance && preference === "smaa") {
      if (!this.smaa) {
        // Returning from direct low with a persisted override.
        this.requestSMAA();
        return;
      }
      this.scenePass.setSamples(0);
      if (!this.composer.passes.includes(this.smaa))
        this.composer.insertPass(this.smaa, this.composer.passes.indexOf(this.bokeh) + 1);
      return;
    }
    this.releaseSMAA();
    this.scenePass.setSamples(sceneSamples(quality, preference, this.superPerformance, this.renderer.capabilities.maxSamples));
  }
  setQuality(preference: QualityPreference) {
    // Shell reapplies quality on every settings change, including view switches.
    this.clearHover();
    if (this.initialized && preference === this.qualityPreference) return;
    this.wakeCadence();
    if (preference !== this.qualityPreference) {
      this.qualityPreference = preference;
      this.governor.setPreference(preference);
    }
    this.applyGovernorQuality();
  }
  private updateGovernor(now: number) {
    const archiveSettled = this.mode === "archive" && this.introStart === null && !this.targetDetail && this.detail < .002 &&
      this.outgoing.length === 0 && this.returnY === null && !this.dragTrack && !this.holdingArchive && !this.archiveMomentum &&
      !this.navigatingDrag && this.pulses.length === 0 && Math.abs(this.lift.value - .4) < .002 &&
      Math.abs(this.columnCamera.velocity) < .002 && Math.abs(this.rail.velocity) < .002 &&
      this.cameraSettled && this.hoverSettled;
    const settled = archiveSettled && !this.paused && !document.hidden &&
      !this.awaitingIntro && !this.preparing && !this.tierCompile;
    this.governor.updateCadence(now, settled, this.motion.idleWave);
    // Camera motion and dragging are real archive work. Only use settlement
    // to enter idle cadence, otherwise sustained interaction could never adapt.
    const active = !this.paused && !document.hidden && this.mode === "archive" &&
      this.introStart === null && !this.awaitingIntro && !this.resolveMode &&
      !this.preparing && !this.tierCompile && !this.pendingQuality && !this.resizePending &&
      !document.documentElement.classList.contains("rl-swapping");
    if (this.governor.update(now, active)) this.applyGovernorQuality();
    if (this.governor.consumeMemoryChange() && !this.pendingQuality && !this.tierCompile) this.persistQuality();
    this.notifyQuality();
  }
  private memoryKey() {
    // Bucket the full baseline backing store, independent of adaptive scale.
    const size = renderDimensions(qualityPresets.medium, this.viewportWidth, this.viewportHeight,
      1, devicePixelRatio, this.renderer.capabilities.maxTextureSize);
    return qualityMemoryKey(this.rendererName, size.width * size.height, devicePixelRatio);
  }
  private persistQuality() {
    if (this.qualityPreference !== "auto" || this.qualityStorageKey !== this.memoryKey()) return;
    try { localStorage.setItem(this.qualityStorageKey, JSON.stringify(this.governor.memory())); } catch { /* Optional. */ }
  }
  private notifyQuality() {
    const state = this.getQuality();
    const key = `${state.auto}:${state.level}:${state.scale}:${state.capture}:${Math.round(state.fps * 10)}`;
    if (key === this.qualityNotification) return;
    this.qualityNotification = key;
    for (const handler of this.events.quality) handler(state);
  }
  private applyGovernorQuality(redraw = true) {
    const state = this.governor.state();
    if (!this.initialized) {
      this.applyPreparedQuality(state);
      return;
    }
    this.governor.setSamplingEligible(false);
    this.pendingQuality = state;
    if (this.preparing || this.tierCompile) return;
    if (!this.compiledTiers.has(this.variantKey(state.level, state.quality))) {
      this.tierCompile = this.compileTier(state.level, state.quality).then(() => {
        this.tierCompile = null;
        if (!this.disposed) this.applyGovernorQuality();
      }).catch(() => { this.tierCompile = null; this.pendingQuality = undefined; });
      return;
    }
    if (redraw && this.paused) this.drawFrame(performance.now() / 1000);
  }
  private commitFrameSettings() {
    if (this.resizePending && !this.preparing) {
      const key = this.memoryKey();
      if (key !== this.qualityStorageKey) {
        this.qualityStorageKey = key;
        let saved: QualityResult | null = null;
        try { saved = parseRememberedQuality(localStorage.getItem(key)); } catch { /* Storage is optional. */ }
        this.governor.lockQuality(saved ?? { level: "medium", scale: 1, capture: .75 });
        if (this.qualityPreference === "auto") this.applyGovernorQuality(false);
      }
    }
    const pending = !this.tierCompile && this.pendingQuality;
    this.replacingFrame = !!pending || this.resizePending;
    if (this.replacingFrame) this.renderState.invalidate();
    if (pending) {
      this.pendingQuality = undefined;
      this.activeLevel = pending.level;
      this.qualityScale = pending.scale;
      this.captureScale = pending.capture;
      this.applyQuality(pending.level, pending.quality);
    }
    if (this.resizePending) {
      this.resizePending = false;
      this.resize();
    }
    if (pending) {
      this.persistQuality();
      this.notifyQuality();
    }
  }
  private variantKey(level: QualityLevel, quality: RenderQuality) {
    return [level, quality.shadows > 0, quality.aoSamples, quality.depthOfField].join(":");
  }
  /** Freeze material variants for compileAsync: live renders must not replace
   * the currentProgram that Three polls while an asynchronous compile is pending. */
  private async compileTier(level: QualityLevel, quality: RenderQuality) {
    const key = this.variantKey(level, quality);
    if (this.compiledTiers.has(key)) return;
    const started = performance.now();
    const parallelShaderCompile = this.renderer.extensions.has("KHR_parallel_shader_compile");
    performance.mark("rl:prepare compile start", { detail: { level, parallelShaderCompile } });
    const direct = level === "low";
    // Three r183 chooses ACES and display encoding only for the default
    // framebuffer or a display target. Mirror the latter in a 1px scratch
    // target, keeping both program submissions off the live buffers.
    const linear = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const display = Object.assign(new THREE.WebGLRenderTarget(1, 1), { isXRRenderTarget: true });
    display.texture.colorSpace = this.renderer.outputColorSpace;
    const work: { scene: THREE.Scene; camera: THREE.Camera; target: THREE.WebGLRenderTarget; lighting?: THREE.Scene }[] = [];
    const geometry = new THREE.PlaneGeometry(2, 2);
    const post = new THREE.Scene();
    const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const variants = new THREE.Scene();
    const snapshot = (source: THREE.Scene, transmissionBackfaces = false) => {
      // Object3D.clone JSON-serializes userData, including our environment target.
      // Compile snapshots need none of that application state.
      const userData = new Map<THREE.Object3D, THREE.Object3D["userData"]>();
      source.traverse(object => { userData.set(object, object.userData); object.userData = {}; });
      let copy: THREE.Scene;
      try { copy = source.clone(true); }
      finally { for (const [object, value] of userData) object.userData = value; }
      const materials = new Map<THREE.Material, THREE.Material>();
      copy.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        const cloneMaterial = (material: THREE.Material) => {
          let clone = materials.get(material);
          if (!clone) {
            if (material instanceof THREE.ShaderMaterial) {
              const uniforms = material.uniforms;
              material.uniforms = {};
              try { clone = material.clone(); }
              finally { material.uniforms = uniforms; }
              const shaderClone = clone as THREE.ShaderMaterial;
              shaderClone.uniforms = uniforms;
            } else clone = material.clone();
            // PhysicalMaterial.copy resets custom defines such as RHINE_RACK.
            if (material instanceof THREE.MeshStandardMaterial && clone instanceof THREE.MeshStandardMaterial)
              clone.defines = { ...material.defines };
            clone.onBeforeCompile = material.onBeforeCompile;
            clone.customProgramCacheKey = material.customProgramCacheKey.bind(material);
            // Opaque DoubleSide glass is also drawn BackSide into the linear
            // transmission capture; Three.compile only handles transparent sides.
            if (transmissionBackfaces && clone instanceof THREE.MeshPhysicalMaterial &&
                clone.transmission > 0 && clone.side === THREE.DoubleSide) clone.side = THREE.BackSide;
            materials.set(material, clone);
            this.compileMaterials.push(clone);
          }
          return clone;
        };
        object.material = Array.isArray(object.material) ? object.material.map(cloneMaterial) : cloneMaterial(object.material);
      });
      return copy;
    };
    const addOverride = (material: THREE.Material) => {
      this.scene.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        const mesh = object instanceof THREE.InstancedMesh ?
          new THREE.InstancedMesh(object.geometry, material, object.count) : new THREE.Mesh(object.geometry, material);
        variants.add(mesh);
      });
    };
    try {
      this.setSuperPerformance(direct);
      for (const amount of [0, 1]) {
        this.appearance.apply(this.model, amount);
        this.appearance.setClarity(this.model, amount);
        const renderTargets = direct ? [linear, display] : [linear];
        for (const renderTarget of renderTargets) {
          work.push({ scene: snapshot(this.scene), camera: this.camera, target: renderTarget });
        }
        work.push({ scene: snapshot(this.scene, true), camera: this.camera, target: linear });
      }
      if (quality.aoSamples) {
        // This temporary pass has its own packed-depth define. Changing
        // sharing on the live pass would dispose its MRT during compilation.
        const ao = new SharedDepthAO(this.scene, this.camera, 1, 1, quality.aoSamples);
        ao.setSharing(quality.aoResolution === 1 && quality.depthOfField > 0);
        addOverride(ao.normalMaterial);
        for (const material of [ao.ssaoMaterial, ao.blurMaterial, ao.copyMaterial])
          post.add(new THREE.Mesh(geometry, material));
        ao.dispose();
      }
      if (!direct) {
        addOverride(this.bokeh.materialDepth);
        post.add(new THREE.Mesh(geometry, this.bokeh.materialBokeh));
      }
      if (quality.shadows) {
        this.scene.traverse(object => {
          if (!(object instanceof THREE.Mesh) || !object.castShadow) return;
          object.customDepthMaterial ??= new THREE.MeshDepthMaterial();
          const material = object.material as THREE.Material;
          object.customDepthMaterial.side = material.shadowSide ?? (material.side === THREE.FrontSide ? THREE.BackSide : THREE.FrontSide);
          const mesh = object instanceof THREE.InstancedMesh ?
            new THREE.InstancedMesh(object.geometry, object.customDepthMaterial, object.count) :
            new THREE.Mesh(object.geometry, object.customDepthMaterial);
          variants.add(mesh);
        });
      }
      for (const pass of this.composer.passes) {
        if (pass instanceof OutputPass && !direct) {
          post.add(new THREE.Mesh(geometry, pass.material));
        }
      }
      work.push({ scene: snapshot(variants), camera: this.camera, target: linear, lighting: this.scene });
      const fullscreen = snapshot(post);
      fullscreen.traverse(mesh => {
        if (mesh instanceof THREE.Mesh && mesh.material instanceof THREE.RawShaderMaterial)
          mesh.material.defines = { SRGB_TRANSFER: "", ACES_FILMIC_TONE_MAPPING: "" };
      });
      work.push({ scene: fullscreen, camera: postCamera, target: linear });
    } finally {
      this.setSuperPerformance(this.activeLevel === "low");
      this.appearance.apply(this.model, ease(this.lift.value / .4));
      this.appearance.setClarity(this.model, this.modelClarity());
    }
    try {
      for (let index = 0; index < work.length; index++) {
        const item = work[index];
        await yieldPreparation();
        let compiling: Promise<unknown>;
        // Only KHR completion polling is asynchronous. Scene traversal, shader
        // submission/linking and drivers without KHR can still block this task.
        // Restore the visible tier before awaiting the returned Promise.
        const detail = { level, index, parallelShaderCompile };
        performance.mark("rl:prepare compile submit start", { detail });
        if (this.disposed) return;
        const target = this.renderer.getRenderTarget();
        const shadows = this.renderer.shadowMap.enabled;
        try {
          this.renderer.shadowMap.enabled = quality.shadows > 0;
          this.renderer.setRenderTarget(item.target);
          compiling = this.renderer.compileAsync(item.scene, item.camera, item.lighting);
        } finally {
          this.renderer.shadowMap.enabled = shadows;
          this.renderer.setRenderTarget(target);
          performance.mark("rl:prepare compile submit end", { detail });
        }
        await compiling;
      }
      this.compiledTiers.add(key);
    }
    finally { linear.dispose(); display.dispose(); geometry.dispose(); variants.clear(); post.clear(); }
    performance.mark("rl:prepare compile end", { detail: {
      level, ms: performance.now() - started, programs: this.renderer.info.programs?.length ?? 0 } });
  }
  private configureTier(level: QualityLevel, quality: RenderQuality) {
    const changedShadows = this.renderer.shadowMap.enabled !== (quality.shadows > 0);
    this.setSuperPerformance(level === "low");
    if (quality.aoSamples && quality.aoSamples !== this.aoKernelSize) {
      const old = this.ao;
      this.aoVariants.set(this.aoKernelSize, old);
      let next = this.aoVariants.get(quality.aoSamples);
      if (!next) {
        next = new SharedDepthAO(this.scene, this.camera, 1, 1, quality.aoSamples);
        next.kernelRadius = old.kernelRadius;
        next.minDistance = old.minDistance;
        next.maxDistance = old.maxDistance;
        this.aoVariants.set(quality.aoSamples, next);
      }
      const index = this.composer.passes.indexOf(old);
      this.composer.removePass(old);
      this.composer.insertPass(next, index);
      this.ao = next;
      this.aoKernelSize = quality.aoSamples;
    }
    this.ao.enabled = quality.aoSamples > 0;
    this.ao.setSharing(quality.aoResolution === 1 && quality.depthOfField > 0);
    this.bokeh.enabled = quality.depthOfField > 0;
    this.renderer.shadowMap.enabled = quality.shadows > 0;
    if (changedShadows) this.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.needsUpdate = true;
    });
  }
  private applyQuality(level: QualityLevel, quality: RenderQuality) {
    this.configureTier(level, quality);
    this.configureAA(quality);
    const key = [level, this.qualityScale, this.antialias, quality.shadows, quality.aoSamples,
      quality.depthOfField, quality.transmission, quality.pixelRatio].join(":");
    if (this.appliedQuality === key) {
      this.renderState.invalidate();
      return;
    }
    this.appliedQuality = key;
    this.quality = quality;
    this.ao.enabled = quality.aoSamples > 0;
    const size = Math.min(
      quality.shadows || 1024,
      this.renderer.capabilities.maxTextureSize,
    );
    if (this.light.shadow.mapSize.x !== size || !quality.shadows) {
      this.light.shadow.map?.dispose();
      this.light.shadow.map = null;
      this.light.shadow.mapSize.set(size, size);
    }
    this.light.shadow.needsUpdate = true;
    this.shadowDirty = true;
    applyTextureQuality(this.scene, this.renderer, quality);
    // A runtime quality resize must share the next GPU-admitted replacement
    // frame, including explicit quality changes while paused.
    if (this.initialized && !this.preparing) this.resizePending = true;
    else this.resize();
    this.renderState.invalidate();
  }
  private cellPosition(cell: ArchiveCell) {
    return new THREE.Vector3(
      (cell.lane - 2) * COLUMN_SPACING,
      -4.6,
      (cell.row - 15.5) * ROW_SPACING,
    );
  }
  private selectIndex(index: number, navigation?: ArchiveNavigation) {
    if (index < 0 || !this.options.index.records[index]) return;
    this.wakeCadence();
    if (!this.navigatingDrag) this.cancelPointer(true);
    else this.clearHover(true);
    this.lastInteraction = this.clock;
    const next = index;
    const canonical = this.data.fileLocation(index);
    const cell = this.looping
      ? this.data.selectionCell(index, this.selectedCell, navigation)
      : { lane: canonical.lane, row: canonical.row };
    const changed = !sameCell(cell, this.selectedCell);
    if (this.looping && changed && this.loaded && this.lift.value > 0.0001) {
      const group = this.model.clone(true);
      const label = group.children[group.children.length - 1] as THREE.Mesh;
      const canvas = document.createElement("canvas");
      canvas.width = this.labelCanvas.width / 3;
      canvas.height = this.labelCanvas.height / 3;
      canvas.getContext("2d", { alpha: !!this.visit })!.drawImage(this.labelCanvas, 0, 0, canvas.width, canvas.height);
      label.material = this.labelMaterial(canvas);
      // Clone carries the selected label material by reference. Replace it
      // before installing appearance shaders, so theme hooks are not appended
      // to the original label a second time on every selection.
      this.appearance.prepare(group);
      this.appearance.apply(group, ease(this.lift.value / 0.4));
      this.appearance.setClarity(group, this.modelClarity());
      this.scene.add(group);
      this.outgoing.push({
        group,
        handoff: !!this.swap,
        slot: this.selectedSlot,
        cell: { ...this.selectedCell },
        lift: { ...this.lift },
        yaw: this.rotation,
        returnY: this.rotation !== 0 ? group.position.y : null,
        clarity: this.modelClarity(),
      });
      this.lift.value = 0;
      this.lift.velocity = 0;
    }
    this.selectedSlot = next;
    this.selectedCell = cell;
    if (changed) {
      this.decryption.select();
      this.rotation = 0;
      this.returnY = null;
    }
    const returning = this.outgoing.findIndex((o) => sameCell(o.cell, cell));
    if (returning >= 0) {
      const o = this.outgoing[returning];
      this.lift = { ...o.lift };
      this.rotation = o.yaw;
      this.returnY = o.returnY;
      this.decryption.select(o.clarity);
      this.scene.remove(o.group);
      this.appearance.dispose(o.group);
      this.outgoing.splice(returning, 1);
    }
    if (this.motion.selectionWave) this.emitPulse(cell);
    this.targetRotation = this.targetDetail ? detailRotation : 0;
    this.drawLabel(index);
    if (this.swap) this.decryption.enter(false, 2.5, true);
    else if (this.targetDetail) this.decryption.enter();
  }
  private emitPulse(cell: ArchiveCell) {
    this.pulses.push({ ...cell, time: this.swap ? this.last : this.clock });
    this.pulses = this.pulses.slice(-6);
  }
  private labelMaterial(canvas: HTMLCanvasElement) {
    const map = new THREE.CanvasTexture(canvas);
    // Film filters premultiplied ink before compositing it over lit paper.
    if (this.visit) map.premultiplyAlpha = true;
    else map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = Math.min(this.quality.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    // Three premultiplies the final paper after theme and withdrawal opacity.
    return new THREE.MeshBasicMaterial({
      map, toneMapped: false, transparent: true, premultipliedAlpha: true, depthWrite: false,
    });
  }
  private drawLabel(index: number) {
    if (!this.labelTexture) return;
    const c = this.labelCanvas.getContext("2d", { alpha: !!this.visit })!;
    if (this.visit) {
      this.visit.stock.draw(c, this.options.labelBrand, this.options.index.records[index]?.id ?? "");
      this.labelTexture.needsUpdate = true;
      return;
    }
    c.setTransform(1.5, 0, 0, 1.5, 0, 0);
    const paper = "#eeeae1", ink = "#171713";
    c.fillStyle = paper;
    c.fillRect(0, 0, 1024, 440);
    c.fillStyle = c.strokeStyle = ink;
    c.lineWidth = 6;
    c.strokeRect(15, 15, 994, 410);
    c.fillRect(764, 16, 4, 406);
    c.fillRect(16, 194, 992, 4);
    c.font = "800 88px system-ui, sans-serif";
    c.fillText(this.options.labelBrand, 36, 112, 706);
    c.font = "600 38px system-ui, sans-serif";
    c.fillText("INTERNAL DATABASE", 38, 168, 706);
    c.font = "800 148px system-ui, sans-serif";
    const id = this.options.index.records[index]?.id ?? "";
    c.fillText("NO." + (id.replace(/\D/g, "") || id || "—"), 32, 352, 710);
    c.fillRect(38, 374, 704, 6);
    for (let i = 0; i <= 32; i++) c.fillRect(38 + i * 22, 380, 4, i % 4 ? 10 : 22);
    c.fillRect(766, 16, 244, 62);
    c.fillStyle = paper;
    c.font = "bold 32px system-ui, sans-serif";
    c.fillText("R L / I S", 820, 58, 182);
    c.fillStyle = ink;
    c.font = "bold 76px system-ui, sans-serif";
    c.fillText("INFO", 788, 164, 200);
    c.drawImage(this.labelMark, 784, 260, 210, 98);
    this.labelTexture.needsUpdate = true;
  }
  private ensureInstanceCapacity(required: number) {
    if (required <= this.instanceCapacity) return;
    const capacity = Math.max(required, this.instanceCapacity * 2);
    const matrix = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16).setUsage(THREE.DynamicDrawUsage);
    matrix.array.set(this.instances[0].instanceMatrix.array);
    for (const inst of this.instances) {
      inst.dispose();
      inst.instanceMatrix = matrix;
    }
    const previousTheme = this.themeAttribute;
    this.themeAttribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    if (previousTheme) this.themeAttribute.array.set(previousTheme.array);
    for (const inst of this.instances) inst.geometry.setAttribute("archiveTheme", this.themeAttribute);
    this.visit?.lighting.attach(this.visit.tray, capacity);
    this.matrixUpdates = new InstanceUpdates(matrix);
    this.themeUpdates = new InstanceUpdates(this.themeAttribute);
    this.instanceCapacity = capacity;
  }
  resize() {
    this.fit = null;
    this.renderState.invalidate();
    const w = this.viewportWidth, h = this.viewportHeight;
    this.introOverlay?.resize(w, h);
    const dimensions = resizeQuality(
      this.renderer,
      this.composer,
      this.container,
      w, h,
      this.quality,
      this.superPerformance,
      this.qualityScale,
      this.superPerformance && this.qualityPreference === "auto",
    );
    this.ao.setSize(
      Math.max(1, Math.floor(dimensions.width * this.quality.aoResolution)),
      Math.max(1, Math.floor(dimensions.height * this.quality.aoResolution)),
    );
    this.ao.setSharing(this.ao.enabled && this.quality.depthOfField > 0 && this.quality.aoResolution === 1 && !this.superPerformance);
    this.container.dataset.renderQuality = JSON.stringify({
      ...JSON.parse(this.container.dataset.renderQuality!),
      msaa: this.scenePass.samples,
      antialias: this.antialias,
      sceneSamples: this.scenePass.samples,
      composerSamples: [this.composer.readBuffer.samples, this.composer.writeBuffer.samples],
      aoSamples: this.ao.enabled ? this.aoKernelSize : 0,
      aoWidth: this.ao.width,
      aoHeight: this.ao.height,
      shadows: this.renderer.shadowMap.enabled
        ? this.light.shadow.mapSize.x
        : 0,
      depthOfField: this.bokeh.enabled ? this.quality.depthOfField : 0,
    });
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  private canBrowse() {
    return (
      !this.paused && this.mode === "archive" && !this.data.empty && !this.awaitingIntro && this.introStart === null &&
      this.looping &&
      this.pendingSlot === null && !this.targetDetail &&
      this.detail < 0.2 &&
      this.reveal >= 0.8 &&
      this.loaded &&
      !this.container.closest("[inert]")
    );
  }
  private setHover(cell: ArchiveCell | null) {
    if (
      (!cell && !this.hoverCell) ||
      (cell && this.hoverCell && sameCell(cell, this.hoverCell))
    )
      return;
    this.wakeCadence();
    this.hoverCell = cell ? { ...cell } : null;
    const index = cell ? this.data.fileAtCell(cell) : -1;
    for (const handler of this.events.hover) handler(index >= 0 ? this.data.selection(index) : null);
  }
  private pickCell(x: number, y: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.cursor.set(
      ((x - r.left) / r.width) * 2 - 1,
      (-(y - r.top) / r.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.cursor, this.camera);
    const hit = this.raycaster.intersectObjects(
      [this.instances[0], this.model, ...this.outgoing.filter(o => o.group.visible).map(o => o.group)],
      true,
    )[0];
    if (!hit) return null;
    if (hit.instanceId !== undefined) return { ...this.drawnCells[hit.instanceId] };
    let object: THREE.Object3D | null = hit.object;
    while (object) {
      const copy = this.outgoing.find((o) => o.group === object);
      if (copy) return { ...copy.cell };
      object = object.parent;
    }
    return { ...this.selectedCell };
  }
  private trackCoordinate(axis: DragAxis, value: number) {
    return axis === "lane"
      ? value / COLUMN_SPACING + 2
      : (-value - 2.17) / ROW_SPACING + 15.5;
  }
  private dragProjection(): DragProjection {
    this.model.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const center = this.model.localToWorld(new THREE.Vector3(0, 1.85, 0));
    const rect = this.renderer.domElement.getBoundingClientRect();
    const project = (motion: THREE.Vector3) => {
      const from = center
        .clone()
        .addScaledVector(motion, -0.5)
        .project(this.camera);
      const to = center
        .clone()
        .addScaledVector(motion, 0.5)
        .project(this.camera);
      return {
        x: ((to.x - from.x) * rect.width) / 2,
        y: (-(to.y - from.y) * rect.height) / 2,
      };
    };
    // Positive navigation moves the array along -X for columns and -Z for rows.
    return {
      lane: project(new THREE.Vector3(-COLUMN_SPACING, 0, 0)),
      row: project(new THREE.Vector3(0, 0, -ROW_SPACING)),
    };
  }
  private trackPosition(axis: DragAxis, coordinate: number) {
    return axis === "lane"
      ? (coordinate - 2) * COLUMN_SPACING
      : -2.17 - (coordinate - 15.5) * ROW_SPACING;
  }
  private navigatePlane(coordinate: DragPosition) {
    const goal = { lane: Math.round(coordinate.lane), row: Math.round(coordinate.row) };
    if (sameCell(goal, this.selectedCell)) return;
    const from = { ...this.selectedCell };
    const steps = Math.min(64, Math.max(Math.abs(goal.lane - from.lane), Math.abs(goal.row - from.row)));
    this.navigatingDrag = true;
    try {
      // Select physical cells along the travelled segment in one update per cell.
      // Column memory is updated by onSelect, but never pulls a held plane away.
      for (let i = 1; i <= steps; i++) {
        const cell = {
          lane: Math.round(from.lane + (goal.lane - from.lane) * i / steps),
          row: Math.round(from.row + (goal.row - from.row) * i / steps),
        };
        if (!sameCell(cell, this.selectedCell)) this.chooseCell(cell);
      }
    } finally {
      this.navigatingDrag = false;
    }
  }
  private stopMomentum() {
    if (this.archiveMomentum) {
      this.columnCamera.velocity = 0;
      this.rail.velocity = 0;
    }
    this.archiveMomentum = null;
  }
  private bindPointer() {
    const canvas = this.renderer.domElement;
    let activePointer: number | null = null;
    let startX = 0, startY = 0, moved = false;
    let browse = false,
      cancelled = false;
    let startTrack = { lane: 0, row: 0 };
    let wheelTotal = 0,
      wheelTime = 0;
    const pointers = new Set<number>();
    let mouse: Pick<PointerEvent, "clientX" | "clientY"> | null = null;
    let pendingHover = false;
    let lastPick = -Infinity;
    this.clearHover = (keepMouse = false) => {
      if (!keepMouse) mouse = null;
      pendingHover = false;
      lastPick = -Infinity;
      this.setHover(null);
      canvas.style.cursor = this.canBrowse() ? "grab" : "default";
    };
    this.flushHover = () => {
      if (!mouse) return;
      if (document.hidden || this.paused || activePointer !== null || this.archiveMomentum ||
          canvas.closest("[inert]") || document.documentElement.matches(
            ".rl-modal-open,.rl-booting,.rl-boot-pending,.rl-swapping,[data-rl-view-change]")) {
        this.clearHover();
        return;
      }
      if (pendingHover) {
        const r = canvas.getBoundingClientRect();
        this.pointer.set(
          (mouse.clientX - r.left) / r.width - 0.5,
          (mouse.clientY - r.top) / r.height - 0.5,
        );
      }
      // Detail still uses the mouse for parallax. Only archive tracks need a hit.
      if (!this.canBrowse() || document.documentElement.classList.contains("rl-listview")) {
        this.clearHover();
        return;
      }
      if (this.seeking || !this.tracksAligned(.06)) {
        if (pendingHover || this.hoverCell || Number.isFinite(lastPick)) this.clearHover(true);
        return;
      }
      // Pick against the last presented matrices once after settlement, then
      // sample breathing at most 10 Hz, skipping empty space above the rack.
      if (!pendingHover && Number.isFinite(lastPick) &&
          (!this.idleGain || this.clock - lastPick < .1 || (!this.hoverCell && this.pointer.y < -.4))) return;
      pendingHover = false;
      lastPick = this.clock;
      const cell = this.pickCell(mouse.clientX, mouse.clientY);
      this.setHover(cell);
      canvas.style.cursor = cell ? "pointer" : "grab";
    };
    const reset = (keepMouse = false) => {
      this.clearHover(keepMouse);
      const id = activePointer;
      activePointer = null;
      this.dragTrack = null;
      this.holdingArchive = false;
      browse = false;
      if (id !== null && canvas.hasPointerCapture(id))
        canvas.releasePointerCapture(id);
    };
    this.cancelPointer = (keepMouse = false) => {
      cancelled = true;
      this.stopMomentum();
      pointers.clear();
      wheelTotal = 0;
      reset(keepMouse);
    };
    const moveArchive = (e: PointerEvent) => {
      const pending = !this.archiveDrag.active;
      for (const sample of e.getCoalescedEvents?.() ?? []) {
        this.archiveDrag.move(sample.clientX, sample.clientY, sample.timeStamp);
      }
      this.archiveDrag.move(e.clientX, e.clientY, e.timeStamp);
      moved ||= this.archiveDrag.moved;
      if (!this.archiveDrag.active) return;
      if (pending) {
        startTrack = { lane: this.columnCamera.value, row: this.rail.value };
      }
      this.setHover(null);
      this.lastInteraction = this.clock;
      canvas.style.cursor = "grabbing";
      this.dragTrack = {
        lane: startTrack.lane + this.archiveDrag.value.lane * COLUMN_SPACING,
        row: startTrack.row - this.archiveDrag.value.row * ROW_SPACING,
      };
      this.columnCamera.value = this.dragTrack.lane;
      this.rail.value = this.dragTrack.row;
      this.columnCamera.velocity = this.rail.velocity = 0;
      this.navigatePlane({
        lane: this.trackCoordinate("lane", this.columnCamera.value),
        row: this.trackCoordinate("row", this.rail.value),
      });
    };
    canvas.addEventListener("pointerdown", (e) => {
      this.wakeCadence();
      this.clearHover();
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!this.canBrowse()) return;
      this.lastInteraction = this.clock;
      pointers.add(e.pointerId);
      if (pointers.size > 1) {
        cancelled = true;
        reset();
        return;
      }
      activePointer = e.pointerId;
      cancelled = false;
      moved = this.archiveMomentum !== null;
      startX = e.clientX;
      startY = e.clientY;
      browse = this.canBrowse();
      this.stopMomentum();
      if (browse) {
        this.columnCamera.velocity = 0;
        this.rail.velocity = 0;
      }
      this.holdingArchive = browse;
      startTrack = { lane: this.columnCamera.value, row: this.rail.value };
      this.archiveDrag.start(e.clientX, e.clientY, this.dragProjection(), e.timeStamp);
      canvas.setPointerCapture(e.pointerId);
    }, { signal: this.inputEvents.signal });
    canvas.addEventListener("pointermove", (e) => {
      this.wakeCadence();
      if (activePointer !== null && e.pointerId !== activePointer) return;
      if (activePointer === null) {
        // Coalesce uncaptured hover only; dragging and release velocity stay immediate.
        if (e.pointerType !== "mouse" || e.buttons || pointers.size || this.archiveMomentum) {
          this.clearHover();
          return;
        }
        if (this.canBrowse()) this.lastInteraction = this.clock;
        mouse = { clientX: e.clientX, clientY: e.clientY };
        pendingHover = true;
        return;
      }
      if (cancelled) return;
      moved ||= Math.hypot(e.clientX - startX, e.clientY - startY) > 7;
      if (browse) {
        if (!this.canBrowse()) {
          this.cancelPointer();
          return;
        }
        moveArchive(e);
        return;
      }
    }, { signal: this.inputEvents.signal });
    canvas.addEventListener("pointerup", (e) => {
      this.wakeCadence();
      pointers.delete(e.pointerId);
      if (e.pointerId !== activePointer) return;
      if (!cancelled && browse && this.canBrowse()) {
        moveArchive(e);
        if (this.archiveDrag.active) {
          if (this.motion.dragMomentum) {
            this.archiveMomentum = {
              time: performance.now() / 1000,
              motion: new ArchivePlaneMomentum(
                { lane: this.trackCoordinate("lane", this.columnCamera.value), row: this.trackCoordinate("row", this.rail.value) },
                this.archiveDrag.releaseVelocity(e.timeStamp, false),
              ),
            };
          }
        } else if (!moved) {
          const cell = this.pickCell(e.clientX, e.clientY);
          if (cell) {
            if (sameCell(cell, this.selectedCell)) { for (const handler of this.events.activate) handler(this.data.selection(this.selectedSlot)); }
            else this.chooseCell(cell);
          }
        }
      }
      reset();
    }, { signal: this.inputEvents.signal });
    canvas.addEventListener("pointercancel", (e) => {
      this.clearHover();
      pointers.delete(e.pointerId);
      if (e.pointerId === activePointer) {
        cancelled = true;
        reset();
      }
    }, { signal: this.inputEvents.signal });
    canvas.addEventListener("lostpointercapture", (e) => {
      pointers.delete(e.pointerId);
      if (e.pointerId === activePointer) {
        cancelled = true;
        reset();
      }
    }, { signal: this.inputEvents.signal });
    canvas.addEventListener("pointerleave", () => {
      this.wakeCadence();
      this.clearHover();
      this.pointer.set(0, 0);
    }, { signal: this.inputEvents.signal });
    canvas.addEventListener(
      "wheel",
      (e) => {
        this.wakeCadence();
        if (
          !this.canBrowse() ||
          activePointer !== null ||
          e.ctrlKey ||
          Math.abs(e.deltaX) > Math.abs(e.deltaY)
        )
          return;
        e.preventDefault();
        if (this.archiveMomentum) this.stopMomentum();
        const now = performance.now();
        const delta = THREE.MathUtils.clamp(
          e.deltaY *
            (e.deltaMode === 1
              ? 40
              : e.deltaMode === 2
                ? canvas.clientHeight
                : 1),
          -300,
          300,
        );
        if (now - wheelTime > 180 || Math.sign(delta) !== Math.sign(wheelTotal))
          wheelTotal = 0;
        wheelTime = now;
        wheelTotal += delta;
        const steps = Math.min(3, Math.floor(Math.abs(wheelTotal) / 100));
        if (!steps) return;
        const direction = Math.sign(wheelTotal);
        wheelTotal -= direction * steps * 100;
        this.navigatingDrag = true;
        try {
          for (let i = 0; i < steps; i++) this.chooseCell({ lane: this.selectedCell.lane, row: this.selectedCell.row + direction });
        } finally {
          this.navigatingDrag = false;
        }
      },
      { ...{ passive: false }, signal: this.inputEvents.signal },
    );
    matchMedia("screen and (hover: hover) and (pointer: fine) and (orientation: landscape) and (min-width: 1200px) and (min-height: 700px)")
      .addEventListener("change", () => this.clearHover(), { signal: this.inputEvents.signal });
    window.addEventListener("blur", () => this.cancelPointer(), { signal: this.inputEvents.signal });
    document.addEventListener("visibilitychange", () => {
      this.governor.setSamplingEligible(false);
      if (document.hidden) {
        this.cancelPointer();
        if (this.themePending) {
          if (this.paused) this.cancelFrame();
          this.cancelDrawRetry();
          this.theme.set(this.options.dark, performance.now() / 1000, this.selectedCell, true);
        }
      } else if (this.paused && this.themePending) this.drawFrame(performance.now() / 1000);
    }, { signal: this.inputEvents.signal });
    window.addEventListener("resize", () => this.cancelPointer(), { signal: this.inputEvents.signal });
    // After multi-touch cancels capture, a finger can finish outside the canvas.
    window.addEventListener("pointerup", (e) => pointers.delete(e.pointerId), { signal: this.inputEvents.signal });
    window.addEventListener("pointercancel", (e) =>
      pointers.delete(e.pointerId), { signal: this.inputEvents.signal }
    );
  }
  update(
    time: number,
    cinematic?: { frame: number },
    themeTime = time,
    frozen = false,
  ) {
    const elapsed = Math.max(0, time - this.last || 0.016);
    // Consume wake-up only on an admitted frame. Keep the wall clock for
    // cinematic playback and ordinary analytic springs on slow renderers.
    const dt = frozen ? 0 : this.snap ? 10 : this.waking ? Math.min(elapsed, 1 / 60)
      : this.swap ? Math.min(elapsed, .05) : elapsed;
    if (!frozen) this.waking = false;
    this.last = time;
    this.clock = time;
    if (!this.loaded) return;
    this.flushHover();
    this.theme.beginFrame();
    const dark = this.theme.background(themeTime);
    themeEnvironment(this.scene, this.renderer, dark);
    const frame = cinematic?.frame ?? previewFrame;
    const opening = 1 - ease((frame - 756) / (previewFrame - 756));
    const blend = this.snap ? 1 : 1 - Math.exp(-dt * (this.motion.selectionTransition ? 2.8 : 35));
    const swap = this.swap;
    if (swap && !frozen) {
      swap.age += dt;
      if (swap.phase === "seal" && swap.age >= .46) {
        // Finish the sub-degree tail of returnStep at a bounded deadline.
        this.rotation = 0;
        swap.phase = "handoff";
        swap.age -= .46;
        swap.initial = swap.peak;
        this.selectIndex(swap.targetSlot, { cell: swap.targetCell });
      }
    }
    const sealing = swap?.phase === "seal";
    // Integrate only the part of a GPU-paced frame after the stagger.
    const riseDt = sealing ? 0 : swap ? THREE.MathUtils.clamp(swap.age - .4, 0, dt) : dt;
    const detailBlend = this.snap ? 1 : 1 - Math.exp(-dt * (this.motion.detailTransition ? 2.8 : 35));
    this.reveal = cinematic
      ? 1
      : THREE.MathUtils.lerp(this.reveal, this.targetReveal, blend);
    if (!frozen) this.rotation = this.targetDetail && !sealing
      ? THREE.MathUtils.lerp(this.rotation, this.targetRotation, swap ? 1 - Math.exp(-riseDt * 5) : detailBlend)
      : returnStep(this.rotation, dt, !this.motion.detailTransition);
    if (!this.canBrowse()) {
      this.setHover(null);
      if (this.holdingArchive || this.archiveMomentum) this.cancelPointer();
    }
    const momentum = !cinematic ? this.archiveMomentum : null;
    if (momentum) {
      momentum.motion.step(Math.max(time - momentum.time, 0));
      momentum.time = time;
      this.navigatePlane(momentum.motion.value);
      this.lastInteraction = time;
    }
    const hoverKey = !cinematic && this.hoverCell ? cellKey(this.hoverCell) : null;
    if (hoverKey && !this.hoverLifts.has(hoverKey)) this.hoverLifts.set(hoverKey, 0);
    this.hoverSettled = true;
    for (const [key, value] of this.hoverLifts) {
      const target = key === hoverKey ? 0.28 : 0;
      const next = cinematic ? 0 : !this.motion.selectionTransition ? target : THREE.MathUtils.lerp(value, target, 1 - Math.exp(-dt * 14));
      if (Math.abs(next - target) >= .0001) this.hoverSettled = false;
      if (target === 0 && next < 0.0001) this.hoverLifts.delete(key);
      else this.hoverLifts.set(key, next);
    }
    const hoverLift = (cell: ArchiveCell) => this.hoverLifts.size ? this.hoverLifts.get(cellKey(cell)) ?? 0 : 0;
    const chosen = this.cellPosition(this.selectedCell);
    const selectedRow = this.selectedCell.row;
    const selectedLane = this.selectedCell.lane;
    // Even a zero-duration spring step can round a position when it
    // subtracts and re-adds a distant target.
    if (!frozen) {
      const panRate = swap ? 4.2 : this.motion.selectionTransition ? 3.7 : 35;
      damp(this.shoulder, selectedRow, swap ? panRate : this.motion.selectionTransition ? 5 : 35, dt);
      damp(this.laneFocus, selectedLane, swap ? panRate : this.motion.selectionTransition ? 4 : 35, dt);
      // A held or freely coasting plane owns both tracks; selection cannot pull it.
      if (!this.holdingArchive && !momentum) {
        damp(this.columnCamera, chosen.x, panRate, dt);
        damp(this.rail, -2.17 - chosen.z, panRate, dt);
      }
    }
    if (momentum) {
      this.columnCamera.value = this.trackPosition("lane", momentum.motion.lane.value);
      this.rail.value = this.trackPosition("row", momentum.motion.row.value);
      this.columnCamera.velocity = momentum.motion.lane.velocity * COLUMN_SPACING;
      this.rail.velocity = -momentum.motion.row.velocity * ROW_SPACING;
      if (momentum.motion.phase === "idle") this.archiveMomentum = null;
    }
    if (this.dragTrack && !cinematic) {
      this.columnCamera.value = this.dragTrack.lane;
      this.rail.value = this.dragTrack.row;
      this.columnCamera.velocity = this.rail.velocity = 0;
    }
    if (cinematic) {
      this.rail.value = -2.17 - chosen.z;
      this.rail.velocity = this.shoulder.velocity = 0;
      this.lift.value = this.data.empty ? 0 : filmLift(frame);
      this.lift.velocity = 0;
      this.shoulder.value = selectedRow;
      this.laneFocus.value = selectedLane;
      this.laneFocus.velocity = 0;
      this.columnCamera.value = chosen.x;
      this.columnCamera.velocity = 0;
    }
    // Cinematic and live views share the same track-space origin. Switching
    // origins at intro completion moves every card before the camera can follow.
    const trackX = this.columnCamera.value;
    this.pulses = this.pulses.filter((p) => time - p.time < 3.2);
    const aligningCopy = this.outgoing.some((o) => o.returnY !== null);
    const idle =
      !cinematic &&
      this.motion.idleWave &&
      this.targetReveal > 0 &&
      !this.targetDetail &&
      this.detail < 0.01 &&
      this.returnY === null &&
      !aligningCopy &&
      time - this.lastInteraction > 2.5;
    this.idleGain = cinematic
      ? 0
      : THREE.MathUtils.lerp(
          this.idleGain,
          idle ? 1 : 0,
          1 - Math.exp(-dt * (idle ? 0.8 : 4)),
        );
    this.pulseGain = THREE.MathUtils.lerp(
      this.pulseGain,
      sealing ? 0 : swap ? .68 * (1 - ease((swap.age - .55) / .65)) :
        this.targetDetail || this.returnY !== null || aligningCopy ? 0 : 1,
      1 - Math.exp(-dt * 8),
    );
    if (cinematic) this.visit?.update(opening ? frame : null, 0, dark);
    const rack = this.visit?.lighting;
    const fieldCache = new Map<number, Map<number, number>>();
    const calculateField = (row: number, lane: number) => {
      const distance = row - this.shoulder.value;
      const settled = settledHeight(distance) * columnStrength(lane, this.laneFocus.value);
      if (cinematic) {
        const r = row - selectedRow, l = lane - selectedLane;
        const wave = filmField(r, l, frame);
        // Integer rows have sampled heights. Half rows only determine the lean
        // of a web tray, which fades in as the authored transforms recede.
        const height = this.visit && rack?.blend && Number.isInteger(r)
          ? THREE.MathUtils.lerp(wave, this.visit.height(l, r), rack.blend) : wave;
        return THREE.MathUtils.lerp(settled, height, opening);
      }
      const breathing = idleWave(
          row,
          lane,
          time,
        ) *
          this.idleGain;
      let pulseHeight = 0;
      if (this.motion.selectionWave) {
        let ripple = 0;
        for (const p of this.pulses) {
          const distance = Math.hypot(row - p.row, (lane - p.lane) * 2.2);
          const age = time - p.time;
          ripple += baselineSelectionWave(distance, age);
        }
        pulseHeight = THREE.MathUtils.clamp(ripple, -0.6, 0.6) * this.pulseGain;
      }
      return settled + breathing + pulseHeight;
    };
    const field = (row: number, lane: number): number => {
      let values = fieldCache.get(lane);
      if (!values) { values = new Map(); fieldCache.set(lane, values); }
      const previous = values.get(row);
      if (previous !== undefined) return previous;
      const value = calculateField(row, lane);
      values.set(row, value);
      return value;
    };
    const selectedBase = chosen.y + field(selectedRow, selectedLane);
    if (!cinematic && !frozen) {
      if (this.returnY !== null && (sealing || this.rotation !== 0)) {
        this.lift.value = this.returnY - selectedBase;
        this.lift.velocity = 0;
      } else {
        this.returnY = null;
        damp(
          this.lift,
          this.targetDetail
            ? INSPECTION_LIFT
            : this.outgoing.some(
                  (o) =>
                    o.returnY !== null &&
                    o.cell.lane === selectedLane &&
                    Math.abs(o.cell.row - selectedRow) < 5,
                )
              ? 0
              : this.pendingSlot !== null || this.seeking || this.mode === "ambient" || this.data.empty ? 0 : 0.4 * this.targetReveal,
          swap ? 5.3 : this.motion.detailTransition ? 4.2 : 35,
          riseDt,
        );
      }
    }
    const cameraTarget = swap ? 1 : this.targetDetail
      ? ease((this.lift.value - 0.8) / 2.4)
      : this.returnY !== null
        ? this.detail
        : ease((this.lift.value - 0.4) / (INSPECTION_LIFT - 0.4));
    this.detail = cinematic
      ? 0
      : THREE.MathUtils.lerp(this.detail, cameraTarget, detailBlend);
    const detail = this.detail;
    if (!cinematic) this.visit?.update(null, detail, dark);
    // Clear the frosted shell only after the cassette clears its neighbors.
    if (swap?.phase === "handoff" && swap.age >= 1.38 && this.trackDistance(chosen) < .35)
      swap.phase = "decrypt";
    const ready = detail > .78 && this.lift.value > 3.3 && (!swap || swap.phase === "decrypt");
    this.decryption.update(dt, ready, this.snap || !this.motion.modelDecryption);
    if (swap?.phase === "decrypt" && this.decryption.frame.phase === "clear") this.swap = null;
    this.appearance.apply(this.model, ease(this.lift.value / 0.4));
    this.appearance.setClarity(this.model, this.modelClarity());
    const entryZ = -28 * (1 - this.reveal);
    for (let i = this.outgoing.length - 1; i >= 0; i--) {
      const o = this.outgoing[i];
      const p = this.cellPosition(o.cell);
      const baseY = p.y + field(o.cell.row, o.cell.lane);
      if (!frozen) o.yaw = returnStep(o.yaw, dt, !this.motion.detailTransition);
      if (o.returnY !== null) {
        o.lift.value = o.returnY - baseY;
        o.lift.velocity = 0;
        if (o.yaw === 0) o.returnY = null;
      } else if (!frozen) damp(o.lift, 0, o.handoff ? 7 : this.motion.detailTransition ? 4.5 : 35, dt);
      o.group.position.set(
        p.x - trackX,
        baseY + o.lift.value + hoverLift(o.cell),
        p.z + entryZ + this.rail.value,
      );
      const quality = ease(o.lift.value / 0.4);
      // Once the Film laminate contributes at least 98%, let the rack
      // draw the remaining spring travel. Keep the exact pose for reselect.
      o.group.visible = !this.visit || o.handoff || o.yaw !== 0 || quality > .02;
      this.appearance.apply(o.group, quality);
      this.appearance.setTheme(o.group, this.theme.sample(o.cell, themeTime), 0);
      o.clarity = this.motion.modelDecryption ? o.clarity * Math.exp(-dt * 9) : 0;
      this.appearance.setClarity(o.group, o.clarity);
      const { row, lane } = o.cell;
      poseCard(o.group,
        (field(row + 0.5, lane) - field(row - 0.5, lane)) *
        0.024 *
        (1 - detail) *
        (1 - quality), o.yaw);
      if (o.lift.value < 0.0001 && Math.abs(o.yaw) < 0.0001) {
        this.scene.remove(o.group);
        this.appearance.dispose(o.group);
        this.outgoing.splice(i, 1);
      }
    }
    this.appearance.setTheme(this.model, this.theme.sample(this.selectedCell, themeTime), 0);
    const profileLift = this.profileStart === undefined ? 0 : 2.3 * ease((time - this.profileStart) * 1000 / liftMs);
    this.model.position.set(
      chosen.x - trackX,
      chosen.y + field(selectedRow, selectedLane) + this.lift.value + hoverLift(this.selectedCell) + profileLift,
      chosen.z + entryZ + this.rail.value,
    );
    // Extraction only changes elevation. Reframing belongs to the camera.
    poseCard(this.model,
      (field(selectedRow + 0.5, selectedLane) -
        field(selectedRow - 0.5, selectedLane)) *
        0.024 *
        (1 - detail) *
        (1 - ease(this.lift.value / 0.4)) * (1 - opening),
      cinematic ? 0 : this.rotation,
    );
    // Always solve the same responsive interactive view. The film converges
    // towards this exact pose, including the portrait preview offset.
    const yaw = THREE.MathUtils.degToRad(59);
    const elevation = THREE.MathUtils.degToRad(19);
    const refit = this.showcase && !this.fit;
    const span = 7.33;
    let distance = THREE.MathUtils.lerp(140, detailDistance, detail);
    const cameraAim = new THREE.Vector3(-1.091, -.045, .481);
    const viewDirection = new THREE.Vector3(
      -Math.sin(yaw) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(yaw) * Math.cos(elevation),
    ).lerp(detailDirection, detail).normalize();
    const framing = archiveFraming(this.viewportWidth, this.viewportHeight, span, detail,
      this.viewportWidth < 1100);
    if (this.captureDistant) framing.span *= 1.6;
    {
      const right = new THREE.Vector3()
        .crossVectors(new THREE.Vector3(0, 1, 0), viewDirection)
        .normalize();
      const up = new THREE.Vector3()
        .crossVectors(viewDirection, right)
        .normalize();
      const width = this.viewportWidth, height = this.viewportHeight;
      const pixelScale = height / framing.span;
      if (framing.portrait) {
        // Keep the preview camera independent of the live lift, wave and rail.
        // Following model.position here would visually cancel those motions.
        const previewAim = new THREE.Vector3(0, -4.6 + settledHeight(0) + 0.4 + 1.85, -2.17);
        previewAim.addScaledVector(up, (framing.previewY - 0.5) * height / pixelScale);
        cameraAim.copy(previewAim);
      }
      // The rack already moves with the tracks. Aim at the extraction slot
      // until arrival so a distant new model cannot drag the lens across it.
      const detailAim = this.model.position.clone();
      if (swap && !sealing) detailAim.set(0, chosen.y + settledHeight(0) + INSPECTION_LIFT, -2.17)
        .lerp(this.model.position, ease((swap.age - .75) / .65));
      if (this.showcase && detail > 0) {
        const fit = this.fit ??= this.projectDetail(width, height, this.showcase);
        framing.span = THREE.MathUtils.lerp(framing.span, fit.span, detail);
        detailAim.addScaledVector(right, fit.panX).addScaledVector(up, fit.panY);
      } else {
        detailAim.y += 1.85;
        detailAim.addScaledVector(right, (0.5 - framing.detailX) * width / pixelScale);
        detailAim.addScaledVector(up, (framing.detailY - 0.5) * height / pixelScale);
      }
      cameraAim.lerp(detailAim, detail);
    }
    const aspect = this.camera.aspect / (16 / 9);
    const gate = Math.min(1, Math.max(1 - .31 * ease((frame - 746) / 32), aspect));
    if (opening) {
      const lens = filmLens(frame);
      const direction = new THREE.Vector3(
        -Math.sin(lens.yaw) * Math.cos(lens.elevation),
        Math.sin(lens.elevation),
        Math.cos(lens.yaw) * Math.cos(lens.elevation),
      );
      const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction).normalize();
      const up = new THREE.Vector3().crossVectors(direction, right);
      const filmSpan = lens.span / gate;
      const aim = this.model.position.clone();
      aim.y = chosen.y + 1.85 + (aim.y - chosen.y) * ease((frame - 732) / 11);
      aim.z += .206;
      aim.addScaledVector(right, (960 - lens.x) * Math.min(1, aspect) * filmSpan / 1080);
      aim.addScaledVector(up, (lens.y - 540 - 31 * ease((frame - 763) / 22)) * filmSpan / 1080);
      cameraAim.lerp(aim, opening);
      viewDirection.lerp(direction, opening).normalize();
      // Interpolate gate size and distance together before deriving FOV.
      distance = THREE.MathUtils.lerp(distance, lens.distance, opening);
      framing.span = THREE.MathUtils.lerp(framing.span, filmSpan, opening);
    }
    if (swap) {
      // Scale both together to keep the lens angle fixed during pullback.
      const pullback = THREE.MathUtils.lerp(swap.initial, swap.peak, ease(swap.age / .46));
      const scale = 1 + pullback * (sealing ? 1 : 1 - ease((swap.age - .38) / .94));
      distance *= scale;
      framing.span *= scale;
    }
    const cameraPosition = cameraAim
      .clone()
      .addScaledVector(viewDirection, distance);
    if (this.motion.pointerParallax) {
      cameraPosition.x += this.pointer.x * 0.12 * (1 - opening);
      cameraPosition.y -= this.pointer.y * 0.12 * (1 - opening);
    }
    const cameraTransition = this.targetDetail || this.detail > 0.01
      ? this.motion.detailTransition
      : this.motion.selectionTransition;
    // A frozen detail gets only one GPU-admitted replacement frame. Snap just
    // the camera, preserving selection, extraction and decryption state.
    const frozenDetail = this.paused && this.mode === "detail" && !this.resolveMode;
    const cameraBlend = frozen && !refit && !this.replacingFrame ? 0
      : cinematic || this.snap || frozenDetail || !cameraTransition ? 1
      : 1 - Math.exp(-dt * (swap ? 7 : 5));
    this.camera.position.lerp(cameraPosition, cameraBlend);
    this.cameraAim.lerp(cameraAim, cameraBlend);
    this.cameraSettled = this.camera.position.distanceToSquared(cameraPosition) < .000004 &&
      this.cameraAim.distanceToSquared(cameraAim) < .000004;
    this.camera.lookAt(this.cameraAim);
    this.camera.fov = THREE.MathUtils.lerp(
      this.camera.fov,
      THREE.MathUtils.radToDeg(
        2 * Math.atan(framing.span / (2 * distance)),
      ),
      cameraBlend,
    );
    const gateZ = this.model.position.z + .206;
    if (rack) {
      const { standard, wall } = rack.finish;
      standard.value = frame < 756 && dark === 0 && !this.superPerformance;
      if (standard.value) (this.scene.background as THREE.Color).copy(rack.finish.background);
      wall.visible = standard.value && frame < 738;
      // The first sweep dissolves the rack into the light well. A physical
      // floor would still show through between the faded silhouettes.
      this.floorFade.value = THREE.MathUtils.smoothstep(frame, 673, 681)
        * (1 - THREE.MathUtils.smoothstep(frame, 738, 744));
      this.floor.visible = this.floorFade.value < 1;
      if (rack.blend) {
        this.camera.fov = rack.camera(this.camera.position, this.cameraAim, this.camera.fov, gate, gateZ);
        this.camera.lookAt(this.cameraAim);
      }
      if (wall.visible) rack.finish.frameWall(this.camera);
    }
    const fog = this.scene.fog as THREE.Fog;
    // The camera position is damped after its target distance changes. Anchor
    // fog to the rendered camera, or entry puts the array behind the far plane
    // until the camera catches up (a brief white wash that exit never showed).
    const renderedDistance = this.camera.position.distanceTo(this.cameraAim);
    fog.near = renderedDistance + THREE.MathUtils.lerp(5 - 2 * dark, 5, detail);
    // Use five of the existing eight units of overscan for the detail
    // fade. The pool stays the same size with three units left in reserve.
    const visibilityDepth = renderedDistance + THREE.MathUtils.lerp(25 - 9 * dark, 12, detail);
    fog.far = visibilityDepth + 5 * detail;

    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    // Build and compact the instance set only after the actual damped camera
    // is final for this frame. Picking uses the same packed index-to-cell map.
    const fixed = !this.looping && !cinematic;
    let cells: ArchiveCell[];
    if (rack?.blend) {
      // The data contains five measured rails around the selected cell. They
      // are unrelated to the number of Hugo sections. Continue their outer
      // rows beyond the authored gate and into the looping camera frustum.
      cells = [];
      const extraRows = Math.ceil(Math.max(0, aspect / gate - 1) * 22);
      for (let l = -2; l <= 2; l++) {
        for (let r = 20 + extraRows; r >= (l > 0 ? -39 : -19) - extraRows; r--)
          cells.push({ lane: selectedLane + l, row: selectedRow + r });
      }
    } else cells = fixed ? this.fixedCells
      : this.visibility.update(this.camera, visibilityDepth, trackX, entryZ + this.rail.value, false);
    const showSelected = !rack?.blend && !this.data.empty &&
      (this.mode !== "ambient" || this.lift.value > .001 || this.detail > .001);
    this.model.visible = showSelected;
    if (this.motion.modelDecryption && this.mode === "detail" && !this.snap && !cinematic && showSelected) {
      this.model.updateMatrixWorld(true);
      this.inspection.update(this.decryption.frame, dark, this.projectCard);
    } else this.inspection.hide();
    this.drawnCells = [];
    this.drawCoverage.update(this.camera);
    // The Film laminate is unlit. During the light-wall sweep only the
    // hidden floor and lifted cards could have received a shadow.
    const casters = this.renderer.shadowMap.enabled && (this.floor.visible || showSelected || this.outgoing.length)
      ? this.shadowCoverage : undefined;
    casters?.begin();
    this.matrixUpdates ??= new InstanceUpdates(this.instances[0].instanceMatrix);
    if (this.themeAttribute) this.themeUpdates ??= new InstanceUpdates(this.themeAttribute);
    for (const cell of cells) {
      const { row, lane } = cell;
      if (showSelected && sameCell(cell, this.selectedCell)) continue;
      const returning = this.outgoing.find(o => sameCell(cell, o.cell));
      if (returning?.group.visible) continue;
      const x = (lane - 2) * COLUMN_SPACING - trackX;
      const y = returning?.group.position.y ?? -4.6 + field(row, lane) + hoverLift(cell);
      const z = (row - 15.5) * ROW_SPACING + entryZ + this.rail.value;
      if (!fixed && !rack?.blend && !this.visibility.intersects(x, y, z)) continue;

      const slope = opening === 1 ? 0 : field(row + .5, lane) - field(row - .5, lane);
      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(slope * .024 * (1 - detail) * (1 - opening), 0, 0);
      this.dummy.scale.setScalar(1);
      if (rack?.blend && !rack.pose(this.dummy, lane - selectedLane, row - selectedRow, gateZ)) continue;
      this.dummy.updateMatrix();
      casters?.add(this.dummy.matrix);
      if (!this.drawCoverage.contains(this.dummy.position.x, y, this.dummy.position.z)) continue;
      const i = this.drawnCells.length;
      this.ensureInstanceCapacity(i + 1);
      this.drawnCells.push(cell);
      rack?.index(i, lane - selectedLane, row - selectedRow);
      this.themeUpdates?.scalar(i, this.theme.sample(cell, themeTime));
      this.matrixUpdates!.set(i * 16, this.dummy.matrix.elements);
    }
    const countChanged = this.instances[0].count !== this.drawnCells.length;
    const visibleMatricesChanged = this.matrixUpdates!.commit();
    const shadowMatricesChanged = casters?.commit() ?? false;
    const indicesChanged = rack?.commit() ?? false;
    const matricesChanged = visibleMatricesChanged || shadowMatricesChanged || indicesChanged;
    for (const inst of this.instances) {
      inst.count = this.drawnCells.length;
    }
    // Picking uses only the first instanced surface. The other batches disable
    // renderer culling and do not need an O(n) bound recomputation each frame.
    if (matricesChanged || countChanged || !this.instances[0].boundingSphere) this.instances[0].computeBoundingSphere();
    this.themeUpdates?.commit();
    const focalPoint = this.model.position
      .clone()
      .add(new THREE.Vector3(0, 1.85, 0))
      .applyMatrix4(this.camera.matrixWorldInverse);
    const bokehUniforms = this.bokeh.uniforms as Record<
      string,
      { value: number }
    >;
    // Bring in the full-resolution depth pass late in extraction on tiers
    // where archive DOF is disabled. Re-evaluate on every paused replacement.
    const inspection = !this.superPerformance && (this.mode === "detail" || this.resolveMode)
      ? THREE.MathUtils.smoothstep(detail, .78, .98) : 0;
    const lens = Math.max(this.quality.depthOfField / 100, inspection);
    if (this.bokeh.enabled !== (lens > 0)) {
      this.bokeh.enabled = lens > 0;
      this.container.dataset.renderQuality = JSON.stringify({
        ...JSON.parse(this.container.dataset.renderQuality!), depthOfField: this.bokeh.enabled ? 100 : 0,
      });
    }
    bokehUniforms.focus.value = -focalPoint.z;
    bokehUniforms.focusRange.value = 1.15 * detail;
    bokehUniforms.aperture.value =
      THREE.MathUtils.lerp(0.0003, 0.0012, detail) * lens;
    if (rack?.blend) {
      bokehUniforms.focus.value = THREE.MathUtils.lerp(-focalPoint.z, rack.focus, rack.blend);
      bokehUniforms.aperture.value = THREE.MathUtils.lerp(bokehUniforms.aperture.value,
        rack.aperture * this.quality.depthOfField / 100, rack.blend);
    }
    this.renderer.info.reset();
    // Keep all simulation and picking current. Reuse the composited canvas only
    // when its actual inputs are identical, including late textures and materials.
    const state = this.renderState;
    this.scene.updateMatrixWorld();
    const shadow = this.shadowState;
    shadow.begin();
    shadow.add(this.light.shadow.mapSize.x, Number(this.renderer.shadowMap.enabled), Number(this.model.visible));
    const shadowCamera = this.light.shadow.camera;
    shadow.floats(...this.light.matrixWorld.elements, ...this.light.target.matrixWorld.elements,
      shadowCamera.left, shadowCamera.right, shadowCamera.top, shadowCamera.bottom,
      shadowCamera.near, shadowCamera.far, shadowCamera.zoom);
    // Child geometry/transforms are fixed; only these card roots animate.
    shadow.floats(...this.model.matrixWorld.elements);
    for (const old of this.outgoing) {
      shadow.add(old.group.id);
      shadow.floats(...old.group.matrixWorld.elements);
    }
    this.shadowDirty = shadow.end() || shadowMatricesChanged || this.light.shadow.needsUpdate || this.shadowDirty;
    // A changed instance buffer already proves the image changed. Avoid a
    // material/matrix snapshot on those busy frames; capture when it settles.
    if (cinematic || matricesChanged && !this.snap) {
      state.invalidate();
    } else {
      state.begin();
      // Every animated Film frame invalidates above. Interactive Film uniforms
      // derive entirely from detail, theme and the tracked model matrices.
      if (this.visit) state.floats(detail, Number(this.visit.lighting.finish.standard.value), this.visit.pitch.value);
      state.floats(...this.camera.projectionMatrix.elements, ...this.camera.matrixWorldInverse.elements,
        ...this.camera.position.toArray(),
        fog.near, fog.far, dark, this.subduedIndex.value,
        bokehUniforms.focus.value, bokehUniforms.focusRange.value, bokehUniforms.aperture.value);
      this.scene.traverse(object => {
        state.add(object.id, Number(object.visible));
        if (!(object instanceof THREE.Mesh)) return;
        object.modelViewMatrix.multiplyMatrices(this.camera.matrixWorldInverse, object.matrixWorld);
        object.normalMatrix.getNormalMatrix(object.modelViewMatrix);
        state.floats(...object.modelViewMatrix.elements, ...object.normalMatrix.elements, ...object.matrixWorld.elements);
        const mat = object.material as THREE.MeshPhysicalMaterial;
        // Three increments material.version for its own double-sided transmission
        // passes. Track application-controlled inputs, not that render-side counter.
        state.add(object.geometry.id, mat.uuid, mat.map?.uuid, mat.map?.version ?? 0);
        state.floats(
          mat.opacity, mat.roughness, mat.metalness, mat.transmission, mat.thickness,
          mat.attenuationDistance, mat.clearcoat, mat.clearcoatRoughness,
          mat.color?.r, mat.color?.g, mat.color?.b,
          mat.attenuationColor?.r ?? 0, mat.attenuationColor?.g ?? 0, mat.attenuationColor?.b ?? 0);
        for (const name of ['appearance', 'glassClarity', 'themeAmount', 'subduedIndex'])
          state.floats(object.userData[name]?.value ?? 0);
        if (object instanceof THREE.InstancedMesh)
          state.add(object.count, object.instanceMatrix.version, this.themeAttribute?.version ?? 0);
      });
      if (!state.end() && !this.replacingFrame && !(this.renderer.shadowMap.enabled && this.shadowDirty)) return;
    }
    const idleCadence = this.governor.state().cadence === "idle";
    if (!idleCadence) this.idleShadowFrames = 0;
    const shadowDue = this.replacingFrame || !this.light.shadow.map || !idleCadence || ++this.idleShadowFrames % 2 === 0;
    const updateShadow = !!casters && this.shadowDirty && shadowDue;
    this.renderer.shadowMap.needsUpdate = updateShadow;
    this.renderer.transmissionResolutionScale = this.captureScale;
    this.gpu.begin();
    const programs = this.renderer.info.programs?.length ?? 0;
    try {
      // Both paths start with the default target, even after a pending
      // compile, transmission capture or restored context.
      this.renderer.setRenderTarget(null);
      if (this.superPerformance) this.renderer.render(this.scene, this.camera);
      else if (rack?.blend === 1 && this.ao.enabled) {
        // The sampled rack includes contact occlusion. The bokeh pass uses
        // its own depth target while the shared AO normal pass is bypassed.
        this.ao.enabled = false;
        try { this.composer.render(); } finally { this.ao.enabled = true; }
      } else {
        // Ease back into live contact shading while the sampled poses recede.
        this.ao.copyMaterial.uniforms.opacity.value = 1 - (rack?.blend ?? 0);
        this.composer.render();
      }
      if (updateShadow) this.shadowDirty = false;
    } finally {
      const excluded = (this.renderer.info.programs?.length ?? 0) > programs ||
        !this.preparing && (this.introStart !== null || this.awaitingIntro || this.replacingFrame || this.tierCompile !== null);
      if (excluded) this.perf?.excludeCurrentFrame();
      this.gpu.end(excluded);
      this.lastSubmittedFrame = themeTime * 1000;
    }
  }
}

const mountScene: MountScene = async (host, options) => {
  await yieldPreparation();
  const scene = new ArchiveScene(host, options);
  try {
    await scene.load();
    scene.setReducedMotion(options.reducedMotion);
    scene.setQuality(options.quality);
    scene.setTheme(options.dark, true);
    scene.select(options.initialSelection, true);
    void scene.setMode(options.initialMode, true);
    void scene.initialize();
    return scene;
  } catch (error) {
    scene.dispose();
    throw error;
  }
};
export default mountScene;
