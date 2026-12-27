import type { MountScene, RunBoot, SceneController, SceneMode, SceneQualityState, BootHandle, BootPreparePhase, SceneOptions } from "../shared/contract";
import type { Archive } from "./archive";
import { measureLayout, observeLayout } from "./scene-layout";
import { kind } from "./settings";
import type { Settings } from "./settings";
import { BOOT_SESSION_KEY, shouldPlayBoot } from "../shared/boot-policy";

export class SceneManager {
  controller?: SceneController;
  quality?: SceneQualityState;
  private rotorData?: SceneOptions["rotorData"];
  private visitData?: SceneOptions["visitData"];
  private prefetchVisit() {
    const urls = this.settings.config.visitURL;
    if (!urls) return;
    const bytes = async (url: string) => {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Visit asset unavailable");
      return response.arrayBuffer();
    };
    if (urls.rotors) this.rotorData ??= bytes(urls.rotors).catch(error => {
      console.warn("Using GLB reels", error);
      return undefined;
    });
    return this.visitData ??= Promise.all([bytes(urls.lighting), bytes(urls.stock), bytes(urls.hero)])
      .then(([lighting, stock, hero]) => ({ lighting, stock, hero })).catch(() => undefined);
  }
  private loading?: Promise<SceneController | undefined>;
  private boot?: BootHandle;
  private releasePrepare?: () => void;
  private modeRevision = 0;
  private bootRevision = 0;
  private failed = false;
  onActivate = () => {};
  onQuality = (_state: SceneQualityState) => {};
  constructor(private settings: Settings, private archive: Archive) {
    if (!settings.lite && settings.config.liveBackground !== "off") observeLayout(() => {
      if (this.controller && document.documentElement.classList.contains("rl-live")) this.controller.setLayout(measureLayout());
    });
    // Arm this on non-home routes too: PJAX can paint the home DOM before rl:navigate.
    this.setDossier(document.documentElement.hasAttribute("data-rl-dossier"));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        ++this.modeRevision;
        this.archive.resetHover();
        this.controller?.pause();
      } else void this.navigate();
    });
  }
  // Dossier owns a DOM stage, including on first paint. Park a warm canvas
  // for the return trip, without reserving a second reading showcase.
  private parked = false;
  private restoring = false;
  private get usesScene() {
    return kind() === "home" || kind() === "post" || this.settings.config.liveBackground === "all";
  }
  setDossier(dossier: boolean) {
    const html = document.documentElement;
    html.toggleAttribute("data-rl-dossier", dossier);
    if (dossier) {
      this.parked ||= html.classList.contains("rl-live");
      html.classList.remove("rl-live", "rl-scene-pending");
      this.controller?.pause();
    } else {
      this.restoring = this.parked && !!this.controller && this.usesScene;
      this.parked = false;
      if (this.restoring) html.classList.add("rl-live");
      html.classList.toggle("rl-scene-pending", !this.failed && !html.classList.contains("rl-live") &&
        !this.settings.lite && this.settings.config.liveBackground !== "off");
    }
  }
  async mount(awaitIntro = false, modelData?: ArrayBuffer, current?: () => boolean, preparation?: SceneOptions["preparation"]): Promise<SceneController | undefined> {
    if (this.controller) return this.controller;
    if (this.failed || this.settings.lite || this.settings.config.liveBackground === "off") return;
    if (this.loading) {
      await this.loading;
      return this.mount(awaitIntro, modelData, current, preparation);
    }
    if (current && !current()) return;
    this.loading = (async () => {
      try {
        // `rl:` marks are cheap User Timing entries; the scene's ?rl-debug=perf overlay and DevTools traces show them.
        performance.mark("rl:scene mount");
        const visitData = this.prefetchVisit();
        const [module, index] = await Promise.all([import(/* @vite-ignore */ this.settings.config.sceneURL) as Promise<{ default: MountScene }>, this.archive.load()]);
        if (current && !current()) return;
        performance.mark("rl:scene module + archive ready");
        const dark = this.settings.dark;
        const controller = await module.default(document.querySelector<HTMLElement>("#rl-scene")!, {
          visitData, rotorData: this.rotorData, modelUrl: this.settings.config.modelURL, modelData, preparation, labelBrand: this.settings.config.brand.name,
          index, dark, quality: this.settings.quality, fps: this.settings.fps,
          transmission: this.settings.transmission, antialias: this.settings.antialias, reducedMotion: this.settings.reduced,
          initialMode: this.mode, initialLayout: measureLayout(), initialSelection: this.archive.selection, awaitIntro,
        });
        if (current && !current()) { controller.dispose(); return; }
        this.visitData = this.rotorData = undefined;
        this.controller = controller;
        controller.on("hover", selection => this.archive.hover(selection));
        controller.on("select", selection => { if (!this.blocked && kind() === "home") this.archive.select(selection, false); });
        controller.on("activate", selection => { if (!this.blocked && kind() === "home") { this.archive.select(selection); this.onActivate(); } });
        controller.on("quality", state => { this.quality = state; this.onQuality(state); });
        this.quality = controller.getQuality(); this.onQuality(this.quality);
        if (dark !== this.settings.dark) this.updateTheme(true);
        this.updateSettings();
        return controller;
      } catch {
        if (current && !current()) return;
        this.fallback();
        return undefined;
      } finally {
        this.loading = undefined;
      }
    })();
    return this.loading;
  }
  private fallback() {
    this.archive.resetHover();
    this.failed = true;
    this.controller?.dispose();
    this.controller = undefined;
    document.documentElement.classList.remove("rl-live", "rl-scene-pending", "rl-poster-fade");
    document.querySelector("#rl-scene")?.replaceChildren();
  }
  private async waitUntilReady(controller: SceneController) {
    try {
      await controller.waitUntilReady();
      return this.controller === controller;
    } catch {
      if (this.controller === controller) this.fallback();
      return false;
    }
  }
  private reveal() {
    if (!document.documentElement.classList.contains("rl-live")) performance.mark("rl:scene live");
    document.documentElement.classList.add("rl-live");
    document.documentElement.classList.remove("rl-scene-pending");
  }
  get blocked() { return document.documentElement.classList.contains("rl-booting") || document.documentElement.classList.contains("rl-modal-open"); }
  private get mode(): SceneMode { return kind() === "home" ? "archive" : kind() === "post" ? "detail" : "ambient"; }
  async navigate() {
    if (document.documentElement.classList.contains("rl-booting")) return;
    const revision = ++this.modeRevision;
    this.archive.syncArticle();
    if (document.hidden || document.documentElement.hasAttribute("data-rl-dossier")) return;
    if (!this.controller) {
      if (this.usesScene) await this.mount();
      else await this.loading;
    }
    const controller = this.controller;
    if (revision !== this.modeRevision || !controller) return;
    const cold = !document.documentElement.classList.contains("rl-live");
    if (!cold) controller.resume();
    // Publish the latest route before preparation submits the first visible frame.
    controller.setLayout(measureLayout());
    const transition = controller.setMode(this.mode, cold || this.restoring, this.archive.selection);
    this.restoring = false;
    if (cold && !await this.waitUntilReady(controller)) return;
    if (!await transition || revision !== this.modeRevision) return;
    if (cold) {
      const reader = scrollY && kind() === "post" && document.querySelector(".rl-reader");
      const before = reader && reader.getBoundingClientRect().top;
      document.documentElement.classList.add("rl-poster-fade");
      this.reveal();
      if (reader && typeof before === "number") scrollBy({ top: reader.getBoundingClientRect().top - before, behavior: "instant" });
      controller.setLayout(measureLayout());
      controller.resume();
    }
    if (kind() !== "home" && this.settings.config.liveBackground !== "all") controller.pause();
  }
  private appliedReduced?: boolean;
  private get skipSeek() {
    return this.settings.reduced || this.settings.lite || this.settings.listView ||
      document.documentElement.classList.contains("rl-modal-open");
  }
  private hudFade?: AbortController;
  private revealHUD = (animate: boolean) => {
    document.documentElement.classList.remove("rl-intro-seeking");
    if (!animate || this.skipSeek || this.settings.motionQuery.matches) return;
    const fade = this.hudFade = new AbortController();
    const animations = Array.from(document.querySelectorAll(".rl-archive-hud,.rl-list-toggle"), element =>
      element.animate({ opacity: [0, 1], translate: ["0 6px", "0 0"] },
        { duration: 700, easing: "cubic-bezier(.22,1,.36,1)" }));
    fade.signal.addEventListener("abort", () => animations.forEach(animation => animation.cancel()), { once: true });
    for (const event of ["keydown", "pointerdown", "click", "wheel"]) {
      window.addEventListener(event, () => fade.abort(), { capture: true, passive: true, signal: fade.signal });
    }
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => fade.abort());
  };
  private updateMotion() {
    if (this.controller && this.appliedReduced !== this.settings.reduced) {
      this.appliedReduced = this.settings.reduced;
      this.controller.setReducedMotion(this.appliedReduced);
    }
  }
  updateTheme(immediate: boolean) {
    this.updateMotion();
    this.controller?.setTheme(this.settings.dark, immediate || !!this.boot || this.parked);
  }
  cancelSeek() {
    this.hudFade?.abort();
    if (document.documentElement.classList.contains("rl-live")) this.controller?.cancelIntro();
  }
  updateSettings() {
    if (this.skipSeek) {
      if (document.documentElement.classList.contains("rl-intro-seeking")) this.controller?.cancelIntro();
      this.hudFade?.abort();
    }
    this.updateMotion();
    this.controller?.setQuality(this.settings.quality);
    this.controller?.setFrameRateCap(this.settings.fps);
    this.controller?.setTransmission(this.settings.transmission);
    this.controller?.setAntialias(this.settings.antialias);
  }
  async start(replay = false) {
    if (kind() !== "home") { await this.navigate(); return; }
    const shouldBoot = replay || shouldPlayBoot(true, this.settings.config.boot, this.settings.reduced);
    if (!shouldBoot) { document.documentElement.classList.remove("rl-boot-pending"); await this.navigate(); return; }
    this.archive.resetHover();
    const revision = ++this.bootRevision;
    ++this.modeRevision;
    this.hudFade?.abort();
    this.boot?.cancel();
    this.controller?.cancelIntro();
    this.releasePrepare?.(); this.releasePrepare = undefined;
    document.documentElement.classList.add("rl-booting");
    performance.mark("rl:boot start");
    let releasePrepare: (() => void) | undefined;
    try {
      const module = await import(/* @vite-ignore */ this.settings.config.bootURL) as { default: RunBoot };
      if (revision !== this.bootRevision || kind() !== "home") return;
      const current = () => revision === this.bootRevision && kind() === "home";
      const logoOnly = this.settings.lite;
      let onPrepare: ((phase: BootPreparePhase) => void) | undefined;
      let prefetch: Promise<ArrayBuffer | undefined> | undefined;
      let mounting: Promise<SceneController | undefined> | undefined;
      if (!logoOnly) {
        let releaseContext!: () => void;
        let releaseWarm!: () => void;
        let releaseSettle!: () => void;
        const preparationReady: Record<BootPreparePhase, Promise<void>> = {
          context: new Promise<void>(resolve => { releaseContext = resolve; }),
          warm: new Promise<void>(resolve => { releaseWarm = resolve; }),
          settle: new Promise<void>(resolve => { releaseSettle = resolve; }),
        };
        const releases: Record<BootPreparePhase, () => void> = { context: releaseContext, warm: releaseWarm, settle: releaseSettle };
        releasePrepare = () => { releaseContext(); releaseWarm(); releaseSettle(); };
        this.releasePrepare = releasePrepare;
        onPrepare = phase => {
          performance.mark("rl:boot prepare", { detail: { phase } });
          releases[phase]();
        };
        // Install the wait before runBoot: reduced motion can release synchronously.
        mounting = (async () => {
          await preparationReady.context;
          if (!current()) return;
          const modelData = await prefetch;
          if (!current()) return;
          return this.mount(true, modelData, current, phase => preparationReady[phase]);
        })();
      }
      let skipped = this.settings.reduced;
      let prepared: SceneController | undefined;
      const onSkip = () => {
        skipped = true;
        prepared?.cancelIntro();
      };
      let entry: Promise<void> | undefined;
      const enterArray = () => {
        if (entry) return entry;
        performance.mark("rl:boot array entry");
        entry = (async () => {
          if (logoOnly) return;
          const controller = await mounting;
          if (revision !== this.bootRevision || kind() !== "home" || !controller) return;
          if (!await this.waitUntilReady(controller) || revision !== this.bootRevision || kind() !== "home") return;
          this.reveal();
          controller.resume();
          skipped ||= this.skipSeek;
          if (!skipped) document.documentElement.classList.add("rl-intro-seeking");
          controller.holdIntro(skipped ? undefined : this.revealHUD);
          await controller.setMode("archive", true, this.archive.selection);
          if (!current()) return;
          prepared = controller;
          if (skipped) controller.cancelIntro();
        })();
        return entry;
      };
      const brand = this.settings.config.brand;
      const isDefault = brand.name === "RHINE LAB" && brand.tagline === "SYNTHESIZE INFORMATION" && brand.system === "ANALYSIS" && brand.systemMark === "OS";
      this.boot = module.default({ host: document.querySelector<HTMLElement>("#rl-boot")!, brand, operator: this.settings.config.operator,
        useLetteringArt: isDefault, reducedMotion: this.settings.reduced, logoOnly,
        onPrepare, onSkip, onArrayEntry: enterArray });
      document.documentElement.classList.remove("rl-boot-pending");
      if (!logoOnly && !this.controller && !this.loading && this.settings.config.liveBackground !== "off") {
        // Warm HTTP cache without evaluating Three or retaining an unused ArrayBuffer.
        const sceneBytes = fetch(this.settings.config.sceneURL).then(async response => {
          const reader = response.body?.getReader();
          if (!reader) return;
          while (!(await reader.read()).done) { /* drain stream */ }
        }).catch(() => undefined);
        this.prefetchVisit();
        const modelBytes = fetch(this.settings.config.modelURL).then(response => {
          if (!response.ok) throw new Error("Model unavailable");
          return response.arrayBuffer();
        }).catch(() => undefined);
        prefetch = Promise.all([sceneBytes, modelBytes, this.archive.load().catch(() => undefined)]).then(([, modelData]) => modelData);
      }
      await this.boot.done;
      performance.mark("rl:boot done");
      if (revision === this.bootRevision) {
        await enterArray();
        if (current() && !skipped && document.documentElement.classList.contains("rl-intro-seeking")) prepared?.playIntro();
        try { sessionStorage.setItem(BOOT_SESSION_KEY, "1"); } catch { /* Private storage is optional. */ }
      }
    } catch {
      if (revision !== this.bootRevision || kind() !== "home") return;
      document.documentElement.classList.remove("rl-boot-pending");
      // A failed boot falls through to normal navigation without a cinematic handoff.
      this.controller?.cancelIntro();
    }
    finally {
      releasePrepare?.();
      if (revision === this.bootRevision) {
        this.boot = undefined;
        this.releasePrepare = undefined;
        document.documentElement.classList.remove("rl-booting", "rl-boot-pending");
        await this.navigate();
      }
    }
  }
  cancelBoot() {
    this.hudFade?.abort();
    ++this.bootRevision;
    ++this.modeRevision;
    this.boot?.cancel(); this.boot = undefined;
    this.controller?.cancelIntro();
    this.releasePrepare?.(); this.releasePrepare = undefined;
    document.documentElement.classList.remove("rl-booting", "rl-boot-pending");
  }
}
