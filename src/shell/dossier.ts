import { articleSwitch, banner, bannerSwitch, decoration, entrance, exit, labelTiming, swapMs, type Cue } from "../shared/dossier-timing";
import { blink, liveConsole, primeSwitchConsole, printFrames, switchConsole } from "./dossier-console";
import type { SceneController } from "../shared/contract";
import type { Settings } from "./settings";
import { pad } from "./settings";
import { captureGesture, mountRack, readRack, rollRack, transportRack, type RackRoll } from "./dossier-rack";

const glide = "cubic-bezier(.24,.55,.25,1)";
export function dossierMotion(settings: Settings) {
  return !settings.lite && !settings.reduced && !!document.documentElement.animate;
}

// Lift only the card actually opened. A search result, list row or history
// entry may point at a different record while the archive is still visible.
export function liftDossierCard(root: HTMLElement, url: URL, scene: SceneController | undefined, signal: AbortSignal) {
  if (!scene || !document.documentElement.matches(
    'html.rl-live[data-rl-kind="home"]:not(.rl-modal-open,.rl-listview,.rl-intro-seeking)'
  ) || root.querySelector<HTMLAnchorElement>('[data-rl-action="open"]')?.href !== url.href) return;

  scene.setDossierLift(true);
  const fade = document.getElementById("rl-scene")?.animate(
    { opacity: [1, .18] }, { duration: swapMs, easing: "ease-in", fill: "forwards" });
  const reset = () => { fade?.cancel(); scene.setDossierLift(false); };
  signal.addEventListener("abort", reset, { once: true });
  return () => {
    const rect = scene.selectedCardRect();
    signal.removeEventListener("abort", reset);
    reset();
    return rect;
  };
}

const cycle = 14900;
type Locator = { phase: number; at: number };

function patrol(cursor: Element, locator?: Locator) {
  const easing = "cubic-bezier(.37,0,.63,1)";
  const animation = cursor.animate([
    { transform: "translateY(0)", easing },
    { transform: "translateY(calc(var(--rl-end) - var(--rl-start)))", offset: .5, easing },
    { transform: "translateY(0)" },
  ], { duration: cycle, iterations: Infinity });
  if (locator) animation.currentTime = (locator.phase + performance.now() - locator.at) % cycle;
  return animation;
}

// Pass the selected card's projection to the reader, which owns the whole
// sequence and cancels it with the page or the reader's motion preference.
type Arrival = { source: DOMRect | null; roll?: RackRoll; locator?: Locator };
const arrivals = new WeakMap<HTMLElement, Arrival>();
export function prepareDossier(root: HTMLElement, entry: Arrival) {
  arrivals.set(root, entry);
}

export function stickyDossier(root: HTMLElement) {
  return getComputedStyle(root.querySelector(".rl-dossier-stage")!).position === "sticky";
}

export function leaveDossier(root: HTMLElement, switching: boolean, duration: number, signal: AbortSignal) {
  const controller = new AbortController();
  const slides: Animation[] = [];
  const scale = duration / exit.home;
  const visible = (selector: string) => [...root.querySelectorAll(selector)].filter(el => el.getClientRects().length);
  const rack = root.querySelector<HTMLElement>(".rl-dossier-rack")!;
  const badge = root.querySelector<HTMLElement>(".rl-dossier-badge")!;
  const badgeLeft = badge.offsetLeft;
  const flowTargets = visible(".rl-flow");
  let wide = false, gesture: ReturnType<typeof captureGesture> | undefined;
  let badgeTargets: Element[] = [], textTargets: Element[] = [];
  let railTargets: Element[] = [], tailTargets: Element[] = [];
  let from = 0;
  let roll: RackRoll | undefined, locator: Locator | undefined, continuation: Animation | undefined;
  // Collect all layout reads before mutating classes, styles, or dispatching events.
  if (switching) {
    wide = stickyDossier(root);
    const rect = rack.getBoundingClientRect();
    gesture = wide || (rect.bottom > 0 && rect.top < innerHeight) ? captureGesture(rack) : undefined;
    badgeTargets = visible(".rl-dossier-badge");
    textTargets = visible(".rl-dossier-label span,.rl-dossier-log span");
  } else {
    const first = rack.querySelector<HTMLElement>(".rl-dossier-sleeve:not([data-rack-clone])")!;
    from = Number(first.style.getPropertyValue("--rl-rack-slot"));
    badgeTargets = visible(".rl-dossier-badge");
    railTargets = visible(".rl-dossier-rail");
    tailTargets = visible(".rl-dossier-terminal,.rl-dossier-label");
  }
  const slideTargets = (targets: Element[], transform: string, [start, length]: Cue, opacity = 0) => {
    for (const target of targets) {
      slides.push(target.animate([{ offset: 1, transform, opacity }], {
        duration: length * scale, delay: start * scale,
        easing: "cubic-bezier(.55,.05,.84,.6)", fill: "forwards",
      }));
    }
  };
  root.classList.add("rl-dossier-leaving");
  if (switching) {
    const cursor = root.querySelector(".rl-dossier-rail i")!;
    const active = cursor.getAnimations().find(a => a.effect?.getTiming().iterations === Infinity);
    if (wide) locator = { phase: Number(active?.currentTime ?? 0) % cycle, at: performance.now() };
    root.dispatchEvent(new Event("dossier-exit"));
    if (locator) continuation = patrol(cursor, locator);
    if (gesture) roll = rollRack(rack, wide, gesture);
    slideTargets(badgeTargets, "translateX(-35%)", [0, exit.home]);
    for (const el of textTargets) {
      const frames = el.closest(".rl-dossier-label") ? { clipPath: ["inset(0)", "inset(0 100% 0 0)"] } : { transform: ["none", "translateY(-1lh)"], opacity: [1, .55] };
      slides.push(el.animate(frames, { duration, fill: "forwards" }));
    }
  } else {
    const reel = duration * exit.reel / exit.home * (from + 21) / 21;
    root.dispatchEvent(new Event("dossier-exit"));
    transportRack(rack, from, -21, [0, reel], controller.signal);
    slideTargets(badgeTargets, `translateX(calc(-${badgeLeft}px - 60%)) scale(1.14)`, exit.badge, 1);
    slideTargets(railTargets, "scaleY(0)", exit.tail);
    slideTargets(tailTargets, "translateX(-40%)", exit.tail);
  }
  slideTargets(flowTargets, "translateX(16px)", switching ? [0, exit.home] : exit.flow);
  const cancel = () => {
    continuation?.cancel();
    controller.abort();
    root.classList.remove("rl-dossier-leaving");
    slides.forEach(a => a.cancel());
    if (root.isConnected) root.dispatchEvent(new CustomEvent("dossier-resume", { detail: locator }));
  };
  signal.addEventListener("abort", cancel, { once: true });
  return {
    roll, locator,
    finishExit(next?: HTMLElement) {
      signal.removeEventListener("abort", cancel);
      cancel();
      // Cover the router's two layout frames before the new reader mounts.
      if (!switching || !next) return;
      const cleanup = roll && primeSwitchConsole(next, roll);
      const cursor = locator && stickyDossier(next) ? patrol(next.querySelector(".rl-dossier-rail i")!, locator) : undefined;
      return () => {
        cursor?.cancel();
        cleanup?.();
      };
    },
  };
}

function enterDossier(post: HTMLElement, entry: Arrival | undefined, switching: boolean, signal: AbortSignal, ready: () => void) {
  const stage = post.querySelector<HTMLElement>(".rl-dossier-stage")!;
  const rack = post.querySelector<HTMLElement>(".rl-dossier-rack")!;
  const wide = stickyDossier(post);
  const cue = switching ? (wide ? articleSwitch : bannerSwitch) : (wide ? entrance : banner);
  const roll = switching ? entry?.roll ?? rollRack(rack, wide) : undefined;
  const remaining = roll ? Math.max(0, roll.duration - (Number(roll.clock.currentTime) || 0)) : 0;
  const stop = remaining + ("breath" in cue ? cue.breath : 0);
  const afterStop = ([delay, duration]: Cue): Cue => [stop + delay, duration];
  const effects: Animation[] = [];
  const wipe = [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }];
  const target = stage.querySelector(".rl-dossier-badge")!.getBoundingClientRect();
  const source = entry?.source;
  const from = source?.width && source.height ? source : undefined;
  const x = from ? from.left + from.width / 2 - target.left - target.width / 2 : target.width * .36;
  const y = from ? from.top + from.height / 2 - target.top - target.height / 2 : 0;
  const scale = from ? Math.max(.7, Math.min(1.6, from.width / target.width)) : 1;
  // Pre-read cursor offset and element visibility before adding animation classes.
  const locatorTop = "feed" in cue ? getComputedStyle(stage.querySelector(".rl-dossier-rail i")!).top : "";
  const visibleMap = new Map<string, Element>();
  const probe = (selector: string) => {
    const el = post.querySelector(selector);
    if (el?.getClientRects().length) visibleMap.set(selector, el);
  };
  for (const selector of [
    ".rl-dossier-badge", ".rl-reader", ".rl-dossier-cover", ".rl-dossier-badge strong",
    ".rl-dossier-scan", ".rl-dossier-badge small", ".rl-reader-eyebrow b", ".rl-reader-eyebrow b i",
    ".rl-reader-eyebrow span", ".rl-reader-eyebrow span i", ".rl-dossier-plate",
    ".rl-dossier-label span", ".rl-dossier-rail", ".rl-dossier-rail i",
  ]) probe(selector);
  if ("logs" in cue) cue.logs.forEach((_, i) => {
    const prefix = i ? ".rl-dossier-terminal + .rl-dossier-terminal " : ".rl-dossier-terminal ";
    probe(prefix + "b");
    probe(prefix + ".rl-dossier-log");
    probe(prefix + ".rl-dossier-log span");
  });
  const playCached = (selector: string, [delay, duration]: Cue, frames: Keyframe[], easing = glide) => {
    const el = visibleMap.get(selector);
    if (!el) return;
    const effect = el.animate(frames, { delay, duration, easing, fill: "backwards" });
    effects.push(effect);
    return effect;
  };
  if (from) stage.classList.add("rl-dossier-arriving");
  const arrival = playCached(".rl-dossier-badge", roll ? [Math.max(0, remaining - cue.badge), cue.badge] : [0, cue.badge], [
    switching
      ? { transform: "translateX(32%) perspective(800px) rotateY(22deg)", opacity: 0 }
      : { transform: `translate(${x}px,${y}px) perspective(800px) rotateY(${from ? 54 : 28}deg) scale(${scale})` },
    { transform: "none" },
  ], "cubic-bezier(.14,.8,.25,1)");
  if (from && arrival) arrival.onfinish = () => stage.classList.remove("rl-dossier-arriving");
  if (entry) playCached(".rl-reader", [0, cue.text], [
    { opacity: 0, translate: "9px 0" }, { opacity: 1, translate: "0 0" },
  ]);
  if (from) playCached(".rl-dossier-cover", [0, cue.badge], [
    { opacity: .78, clipPath: "inset(0)" }, { opacity: .55, clipPath: "inset(0 0 0 100%)" },
  ]);
  playCached(".rl-dossier-badge strong", afterStop(cue.scan), wipe);
  playCached(".rl-dossier-scan", afterStop(cue.scan), [
    { transform: "translateX(0)", opacity: 0 }, { opacity: .9, offset: .1 },
    { opacity: .8, offset: .82 }, { transform: "translateX(94cqi)", opacity: 0 },
  ]);
  playCached(".rl-dossier-badge small", afterStop(cue.subtitle), [
    { translate: "0 55%", opacity: 0 }, { translate: "0 0", opacity: 1 },
  ]);
  for (const [i, tag] of ["b", "span"].entries()) {
    const selector = ".rl-reader-eyebrow " + tag;
    playCached(selector, [stop + cue.plaque[0] + i * cue.stagger, cue.plaque[1]], [
      { transform: "translateX(-55%)", opacity: 0 }, { opacity: 1, offset: .32 }, { transform: "none" },
    ]);
    playCached(selector + " i", [stop + cue.letters[0] + i * cue.stagger, cue.letters[1]], wipe);
  }
  if ("logs" in cue) cue.logs.forEach((log, i) => {
    const selector = i ? ".rl-dossier-terminal + .rl-dossier-terminal " : ".rl-dossier-terminal ";
    if (!visibleMap.has(selector + "b")) return;
    playCached(selector + "b", cue.bars[i], [{ transform: "scaleX(0)" }, { transform: "none" }]);
    playCached(selector + ".rl-dossier-log", afterStop(log), wipe);
    playCached(selector + ".rl-dossier-log span", afterStop(log), printFrames(2), "steps(8,end)");
  });

  let settled = false;
  const label = stage.querySelector<HTMLElement>(".rl-dossier-label span")!;
  const original = label.textContent;
  const restore = () => { label.textContent = original; };
  if ("feed" in cue) {
    playCached(".rl-dossier-rail", cue.rail, [{ transform: "scaleY(0)" }, { transform: "none" }]);
    const seek = playCached(".rl-dossier-rail i", cue.cursor, [
      { transform: "translateY(-" + locatorTop + ")" }, { transform: "none" },
    ], "cubic-bezier(.12,.84,.25,1)");
    seek?.finished.then(() => { if (!signal.aborted) ready(); }, () => {});
    rack.classList.add("rl-dossier-reading");
    effects.push(transportRack(rack, -21, 0, cue.feed, signal));
    if (wide) {
      for (const [name, [delay, duration]] of Object.entries(decoration)) {
        stage.style.setProperty("--rl-" + name, duration + "ms " + delay + "ms");
      }
    }
    stage.classList.add("rl-dossier-building");
    effects.push(...stage.getAnimations({ subtree: true }).filter(a =>
      a instanceof CSSAnimation && a.animationName.startsWith("rl-dossier-")));
  } else if (roll) {
    effects.push(roll.clock);
    roll.finished.then(() => {
      if (!signal.aborted && !settled) rack.classList.add("rl-dossier-reading");
    });
  }
  const read = afterStop(cue.read);
  const pulses = readRack(rack, read);
  effects.push(...pulses);
  const restoreConsole = roll && switchConsole(stage, roll, remaining, read, pulses, effects);
  playCached(".rl-dossier-plate", afterStop(cue.plate), [
    { transform: switching ? "perspective(170vw) rotateY(-18deg) scaleX(.80)" : "perspective(170vw) rotateY(-24deg) scaleX(.74)", opacity: 0 },
    { transform: "none", opacity: 1 },
  ]);
  if (wide) {
    const timing = switching ? articleSwitch : labelTiming;
    label.textContent = "SELECTING FILES";
    playCached(".rl-dossier-label span", timing.select, [{ ...wipe[0], translate: "-25% 0" }, wipe[1]]);
    effects.push(blink(label, 0, undefined, timing.blink));
    const clear = label.animate([...wipe].reverse(), {
      delay: stop + timing.clear[0], duration: timing.clear[1], easing: glide, fill: "forwards",
    });
    clear.onfinish = () => { restore(); clear.cancel(); };
    effects.push(clear, label.animate(wipe, {
      delay: stop + timing.reveal[0], duration: timing.reveal[1], easing: glide,
    }));
  }
  const settle = () => {
    settled = true;
    restoreConsole?.();
    restore();
    rack.classList.remove("rl-dossier-reading");
    stage.classList.remove("rl-dossier-building", "rl-dossier-arriving");
  };
  const cancel = () => {
    roll?.cancel();
    effects.forEach(a => a.cancel());
    settle();
  };
  signal.addEventListener("abort", cancel, { once: true });
  return Promise.allSettled(effects.map(a => a.finished)).then(() => {
    signal.removeEventListener("abort", cancel);
    if (!signal.aborted) settle();
  });
}

// Share the reader's heading lookup, resize observer and scroll frame.
export function dossierReadout(post: HTMLElement, settings: Settings, signal: AbortSignal) {
  const rack = post.querySelector<HTMLElement>(".rl-dossier-rack")!;
  const stage = post.querySelector<HTMLElement>(".rl-dossier-stage")!;
  const cursor = post.querySelector(".rl-dossier-rail i")!;
  const progress = post.querySelector<HTMLElement>("[data-dossier-progress]")!;
  const section = post.querySelector<HTMLElement>("[data-dossier-section]")!;
  const swap = post.closest<HTMLElement>("#rl-swap")!;
  const entry = arrivals.get(swap);
  arrivals.delete(swap);
  const direct = document.documentElement.classList.contains("rl-dossier-pending");
  document.documentElement.classList.remove("rl-dossier-pending");
  let motion: AbortController | undefined;
  let wave: (() => void) | undefined;
  let register: ((section: string) => void) | undefined;
  let locator = entry?.locator;
  let animation: Animation | undefined;
  let seeking = false;
  let paused = 0;
  const syncPatrol = () => {
    if (motion && !seeking && stickyDossier(post)) {
      if (!animation) {
        animation = patrol(cursor, locator);
        if (!locator) animation.currentTime = paused;
        locator = undefined;
      }
    } else if (animation) {
      paused = Number(animation.currentTime) % cycle;
      animation.cancel();
      animation = undefined;
    }
  };
  let visible = true, leaving = false;
  const sync = (enter = false) => {
    const enabled = !leaving && visible && !document.hidden && dossierMotion(settings);
    if (Boolean(motion) === enabled) return;
    if (!enabled) {
      motion?.abort();
      motion = wave = register = undefined;
      syncPatrol();
      return;
    }
    motion = new AbortController();
    const life = motion.signal;
    const switching = enter && swap.classList.contains("rl-dossier-switch");
    const idle = () => {
      if (life.aborted) return;
      wave = mountRack(rack, life);
      register = liveConsole(post, life);
    };
    seeking = enter && !switching;
    syncPatrol();
    if (enter) enterDossier(post, entry, switching, life, () => { seeking = false; syncPatrol(); }).then(idle);
    else idle();
  };
  const enter = (direct || !!entry) && !location.hash && !scrollY;
  sync(enter);
  if (!enter || !motion) entry?.roll?.cancel();
  const observer = new MutationObserver(() => sync());
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-rl-motion", "class"] });
  const viewport = new IntersectionObserver(([item]) => { visible = item.isIntersecting; sync(); });
  viewport.observe(stage);
  swap.addEventListener("dossier-exit", () => { leaving = true; sync(); }, { signal });
  swap.addEventListener("dossier-resume", event => {
    locator = (event as CustomEvent<Locator>).detail;
    leaving = false;
    sync();
  }, { signal });
  window.addEventListener("resize", syncPatrol, { signal });
  document.addEventListener("visibilitychange", () => sync(), { signal });
  settings.motionQuery.addEventListener("change", () => sync(), { signal });
  signal.addEventListener("abort", () => {
    observer.disconnect();
    viewport.disconnect();
    animation?.cancel();
    motion?.abort();
  }, { once: true });
  post.closest("#rl-main")?.addEventListener("click", event => {
    if (!event.defaultPrevented && (event.target as Element).closest(":is(.rl-toc,.rl-toc-dock) a[href*='#']")) wave?.();
  }, { capture: true, signal });

  let last = -1, chapter = -1, settled = false;
  requestAnimationFrame(() => requestAnimationFrame(() => { settled = true; }));
  return (index: number, count: number) => {
    const ratio = Math.min(1, Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));
    const percent = Math.round(ratio * 100);
    if (percent !== last) progress.textContent = "READING PROGRESS " + String(percent).padStart(3, "0") + "%";
    last = percent;
    if (chapter !== index) {
      const label = "SECTION " + pad(index + 1) + " / " + pad(count || 1);
      section.textContent = label;
      if (chapter !== -1 && settled) register?.(label);
      chapter = index;
    }
  };
}
