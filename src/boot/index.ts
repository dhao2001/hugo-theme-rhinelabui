import type { BootHandle, BootPreparePhase, RunBoot } from "../shared/contract";
import { BootSequence } from "./boot";
import { brandHeading, escapeHTML, logo } from "./brand";
import { BOOT_FRAMES, BOOT_PREPARE_FRAMES, BOOT_TIMING } from "./boot-timing";

const START = 0;
const LOGO_END = BOOT_TIMING.logoFrames / BOOT_TIMING.fps;
// Corner-brand ink starts interpolating after the frame before the split.
const LOGO_HOLD = (BOOT_TIMING.logoFrames - 1) / BOOT_TIMING.fps;
const ARRAY_ENTRY = BOOT_FRAMES.arrayEntry / BOOT_TIMING.fps;
const WELCOME_END = BOOT_FRAMES.welcomeEnd / BOOT_TIMING.fps;

/** A self-contained opening: the persistent shell and its scene stay mounted. */
const runBoot: RunBoot = (options) => {
  const { host } = options;
  const mark = logo(options.brand);
  host.innerHTML = `
    <div class="rl-boot-background"><svg viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="#fff" stroke-width="3"><path d="M-210 705C-45 705 182 704 247 567C337 377 99 306 4 435S27 680 169 631C309 584 227 314 279 111S568-113 568-113"/><path d="M1560-80C1374 114 1671 168 1601 323S1371 367 1431 480S1692 666 1559 787S1329 886 1498 1130"/><circle cx="1450" cy="648" r="346"/><circle cx="1450" cy="648" r="348"/></g></svg><div class="rl-boot-boot-white"></div></div>
    <div class="rl-boot-corner-brand" aria-hidden="true"><header class="rl-boot-brand">${brandHeading(options.brand)}</header></div>
    <div class="rl-boot-stage" aria-hidden="true">
      <div class="rl-boot-boot-logo">${mark}</div>
      <div class="rl-boot-auth-status"><div class="rl-boot-auth-line"><span class="rl-boot-auth-bullet">▪</span><span class="rl-boot-auth-message"></span></div></div>
      <div class="rl-boot-scan"><svg viewBox="0 0 1920 1080"><g fill="none" stroke="var(--rl-ink)" stroke-width="2" stroke-linecap="round"><path/><path stroke="#fff"/><path/><path/><path/><path/><circle class="rl-boot-orbit-dot" fill="var(--rl-accent)" stroke="none"/><circle class="rl-boot-orbit-dot" fill="var(--rl-accent)" stroke="none"/><circle class="rl-boot-scan-core" fill="var(--rl-ink)" stroke="none"/></g></svg><span></span></div>
      <div class="rl-boot-welcome"><div class="rl-boot-welcome-panel"></div><div class="rl-boot-welcome-heading"></div><div class="rl-boot-welcome-company"><strong>${escapeHTML(options.brand.name)}</strong><strong class="rl-boot-welcome-highlight">${escapeHTML(options.brand.name)}</strong></div><div class="rl-boot-welcome-database"></div><div class="rl-boot-welcome-logo">${mark}</div></div>
    </div>
    <div class="rl-boot-corner-powered" aria-hidden="true"><div class="rl-boot-powered">POWERED BY <b>${escapeHTML(options.brand.name)}</b><i></i></div></div>
    <button class="rl-boot-skip" type="button" aria-label="Skip opening animation">SKIP ›</button>`;
  host.dataset.running = "true";
  if (options.logoOnly) host.dataset.logoOnly = "true";
  else delete host.dataset.logoOnly;
  host.style.opacity = "1";
  host.setAttribute("role", "region");
  host.setAttribute("aria-label", "Archive terminal opening");
  const sequence = new BootSequence(host, options);
  let fitRaf = 0;
  let finished = false;
  const scheduleFitAuth = () => {
    if (fitRaf || finished) return;
    fitRaf = requestAnimationFrame(() => {
      fitRaf = 0;
      if (!finished) sequence.fitAuth();
    });
  };
  if (!options.logoOnly && !options.reducedMotion) {
    sequence.fitAuth();
    window.addEventListener("resize", scheduleFitAuth);
  }
  const button = host.querySelector<HTMLButtonElement>(".rl-boot-skip")!;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  const started = performance.now();
  let raf = 0;
  let arrayEntered = false;
  const prepared: Record<BootPreparePhase, boolean> = { context: false, warm: false, settle: false };
  let entryReadyAt: number | undefined;
  let skipRequestedAt: number | undefined;
  let fadeStarted: number | undefined;
  let fadeSecond: number | undefined;
  let fadeFrom = 1;

  function prepare(phase: BootPreparePhase) {
    if (options.logoOnly || prepared[phase]) return;
    prepared[phase] = true;
    options.onPrepare?.(phase);
  }

  function enterArray() {
    if (arrayEntered) return;
    arrayEntered = true;
    try {
      Promise.resolve(options.onArrayEntry()).then(() => {
        if (!finished) entryReadyAt = performance.now();
      }, finish);
    } catch {
      finish();
    }
  }

  function finish() {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    cancelAnimationFrame(fitRaf);
    fitRaf = 0;
    window.removeEventListener("resize", scheduleFitAuth);
    window.removeEventListener("keydown", onKey, true);
    button.removeEventListener("click", skip);
    const restoreFocus = host.contains(document.activeElement);
    host.replaceChildren();
    delete host.dataset.running;
    delete host.dataset.bootFrame;
    delete host.dataset.reducedMotion;
    delete host.dataset.logoOnly;
    host.style.removeProperty("opacity");
    host.removeAttribute("role");
    host.removeAttribute("aria-label");
    if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    resolveDone();
  }

  function skip() {
    if (finished || skipRequestedAt !== undefined) return;
    options.onSkip?.();
    if (fadeStarted !== undefined) return;
    skipRequestedAt = performance.now();
    prepare("context");
    prepare("warm");
    prepare("settle");
    enterArray();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape" && event.key !== "Enter") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    skip();
  }

  function frame(now: number) {
    if (finished) return;
    const elapsed = (now - started) / 1000;
    if (fadeStarted === undefined) {
      if (skipRequestedAt !== undefined) {
        // Freeze the existing authored frame while the same final gate handles skip.
        if (entryReadyAt !== undefined) {
          fadeStarted = Math.max(skipRequestedAt, entryReadyAt);
          fadeFrom = Number(host.style.opacity || 1);
        }
      } else if (options.reducedMotion) {
        if (elapsed >= BOOT_TIMING.reducedHoldSeconds) {
          enterArray();
          if (entryReadyAt !== undefined) { finish(); return; }
        }
      } else {
        const appTime = START + elapsed;
        const end = options.logoOnly ? LOGO_END : WELCOME_END;
        // Hold the authored final frame until the entry gate resolves.
        sequence.update(Math.min(appTime, options.logoOnly ? LOGO_HOLD : WELCOME_END - 0.0001));
        if (!options.logoOnly) {
          if (appTime * BOOT_TIMING.fps >= BOOT_PREPARE_FRAMES.context) prepare("context");
          if (appTime * BOOT_TIMING.fps >= BOOT_PREPARE_FRAMES.warm) prepare("warm");
          if (appTime * BOOT_TIMING.fps >= BOOT_PREPARE_FRAMES.settle) prepare("settle");
        }
        if (appTime >= (options.logoOnly ? LOGO_END : ARRAY_ENTRY)) enterArray();
        if (appTime >= end && entryReadyAt !== undefined) {
          fadeStarted = Math.max(started + (end - START) * 1000, entryReadyAt);
        }
      }
    }
    if (finished) return;
    if (fadeStarted !== undefined) {
      // Refresh before the first translucent frame and any second boundary it crosses.
      const second = Math.floor(Date.now() / 1000);
      if (second !== fadeSecond) {
        fadeSecond = second;
        host.dispatchEvent(new Event("rl:bootfade"));
      }
      const fade = Math.min(1, (now - fadeStarted) / (BOOT_TIMING.fadeSeconds * 1000));
      host.style.opacity = String(fadeFrom * (1 - fade));
      if (fade >= 1) { finish(); return; }
    }
    raf = requestAnimationFrame(frame);
  }

  if (options.reducedMotion) {
    host.dataset.reducedMotion = "true";
    sequence.update(BOOT_TIMING.reducedStaticFrame / BOOT_TIMING.fps);
  } else {
    delete host.dataset.reducedMotion;
    sequence.update(START);
  }
  window.addEventListener("keydown", onKey, true);
  button.addEventListener("click", skip);
  // The shell clears preflight visibility as soon as it receives the handle.
  queueMicrotask(() => {
    if (!finished && button.isConnected && host.contains(button) &&
        button.getClientRects().length && getComputedStyle(button).visibility === "visible") {
      button.focus({ preventScroll: true });
    }
  });
  if (options.reducedMotion) {
    prepare("context");
    prepare("warm");
    prepare("settle");
  }
  raf = requestAnimationFrame(frame);
  return { done, skip, cancel: finish } satisfies BootHandle;
};

export default runBoot;
