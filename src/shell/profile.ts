import { articleSwitch, banner, decoration, entrance, exit, labelTiming, swapMs, type Cue } from "../shared/profile-timing";
import { blink, liveConsole, printFrames } from "./profile-console";
import type { SceneController } from "../shared/contract";
import type { Settings } from "./settings";
import { pad } from "./settings";
import { mountRack, readRack, transportRack } from "./profile-rack";

const glide = "cubic-bezier(.24,.55,.25,1)";
export function profileMotion(settings: Settings) {
  return !settings.lite && !settings.reduced && !!document.documentElement.animate;
}

// Lift only the card actually opened. A search result, list row or history
// entry may point at a different record while the archive is still visible.
export function liftProfileCard(root: HTMLElement, url: URL, scene: SceneController | undefined, signal: AbortSignal) {
  if (!scene || !document.documentElement.matches(
    'html.rl-live[data-rl-kind="home"]:not(.rl-modal-open,.rl-listview,.rl-intro-seeking)'
  ) || root.querySelector<HTMLAnchorElement>('[data-rl-action="open"]')?.href !== url.href) return;

  scene.setProfileLift(true);
  const fade = document.getElementById("rl-scene")?.animate(
    { opacity: [1, .18] }, { duration: swapMs, easing: "ease-in", fill: "forwards" });
  const reset = () => { fade?.cancel(); scene.setProfileLift(false); };
  signal.addEventListener("abort", reset, { once: true });
  return () => {
    const rect = scene.selectedCardRect();
    signal.removeEventListener("abort", reset);
    reset();
    return rect;
  };
}

// Pass the selected card's projection to the reader, which owns the whole
// sequence and cancels it with the page or the reader's motion preference.
type Arrival = { source: DOMRect | null };
const arrivals = new WeakMap<HTMLElement, Arrival>();
export function prepareProfile(root: HTMLElement, source: DOMRect | null) {
  arrivals.set(root, { source });
}

export function stickyProfile(root: HTMLElement) {
  return getComputedStyle(root.querySelector(".rl-profile-stage")!).position === "sticky";
}

export function leaveProfile(root: HTMLElement, switching: boolean, duration: number, signal: AbortSignal) {
  root.classList.add("rl-profile-leaving");
  const controller = new AbortController();
  const slides: Animation[] = [];
  const slide = (selector: string, transform: string, [start, length]: Cue, opacity = 0) => {
    const scale = duration / exit.home;
    for (const target of root.querySelectorAll(selector)) {
      if (!target.getClientRects().length) continue;
      slides.push(target.animate([{ offset: 1, transform, opacity }], {
        duration: length * scale, delay: start * scale,
        easing: "cubic-bezier(.55,.05,.84,.6)", fill: "forwards",
      }));
    }
  };
  if (switching) {
    slide(".rl-profile-badge", "translateX(-15%)", [0, exit.home]);
  } else {
    const rack = root.querySelector<HTMLElement>(".rl-profile-rack")!;
    const first = rack.querySelector<HTMLElement>(".rl-profile-sleeve")!;
    const from = Number(first.style.getPropertyValue("--rl-rack-slot"));
    const reel = duration * exit.reel / exit.home * (from + 21) / 21;
    root.dispatchEvent(new Event("profile-exit"));
    transportRack(rack, from, -21, [0, reel], controller.signal);
    const badge = root.querySelector<HTMLElement>(".rl-profile-badge")!;
    slide(".rl-profile-badge", `translateX(calc(-${badge.offsetLeft}px - 60%)) scale(1.14)`, exit.badge, 1);
    slide(".rl-profile-rail", "scaleY(0)", exit.tail);
    slide(".rl-profile-terminal,.rl-profile-label", "translateX(-40%)", exit.tail);
  }
  slide(".rl-flow", "translateX(16px)", switching ? [0, exit.home] : exit.flow);
  const cancel = () => {
    controller.abort();
    root.classList.remove("rl-profile-leaving");
    slides.forEach(a => a.cancel());
    if (root.isConnected) root.dispatchEvent(new Event("profile-resume"));
  };
  signal.addEventListener("abort", cancel, { once: true });
  return () => { signal.removeEventListener("abort", cancel); cancel(); };
}

function enterProfile(post: HTMLElement, entry: Arrival | undefined, switching: boolean, signal: AbortSignal) {
  const stage = post.querySelector<HTMLElement>(".rl-profile-stage")!;
  const rack = post.querySelector<HTMLElement>(".rl-profile-rack")!;
  const wide = stickyProfile(post);
  const cue = switching ? articleSwitch : wide ? entrance : banner;
  const effects: Animation[] = [];
  const play = (selector: string, [delay, duration]: Cue, frames: Keyframe[], easing = glide) => {
    const el = post.querySelector(selector);
    if (!el?.getClientRects().length) return;
    const effect = el.animate(frames, { delay, duration, easing, fill: "backwards" });
    effects.push(effect);
    return effect;
  };
  const wipe = [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }];
  const target = stage.querySelector(".rl-profile-badge")!.getBoundingClientRect();
  const source = entry?.source;
  const from = source?.width && source.height ? source : undefined;
  const x = from ? from.left + from.width / 2 - target.left - target.width / 2 : target.width * (switching ? .12 : .36);
  const y = from ? from.top + from.height / 2 - target.top - target.height / 2 : 0;
  const scale = from ? Math.max(.7, Math.min(1.6, from.width / target.width)) : 1;
  if (from) stage.classList.add("rl-profile-arriving");
  const arrival = play(".rl-profile-badge", [0, cue.badge], [
    { transform: `translate(${x}px,${y}px) perspective(800px) rotateY(${from ? 54 : 28}deg) scale(${scale})` },
    { transform: "none" },
  ], "cubic-bezier(.14,.8,.25,1)");
  if (from && arrival) arrival.onfinish = () => stage.classList.remove("rl-profile-arriving");
  if (entry) play(".rl-reader", [0, cue.text], [
    { opacity: 0, translate: "9px 0" }, { opacity: 1, translate: "0 0" },
  ]);
  if (from) play(".rl-profile-cover", [0, cue.badge], [
    { opacity: .78, clipPath: "inset(0)" }, { opacity: .55, clipPath: "inset(0 0 0 100%)" },
  ]);
  play(".rl-profile-badge strong", cue.scan, wipe);
  play(".rl-profile-scan", cue.scan, [
    { transform: "translateX(0)", opacity: 0 }, { opacity: .9, offset: .1 },
    { opacity: .8, offset: .82 }, { transform: "translateX(94cqi)", opacity: 0 },
  ]);
  play(".rl-profile-badge small", cue.subtitle, [
    { translate: "0 55%", opacity: 0 }, { translate: "0 0", opacity: 1 },
  ]);
  for (const [i, tag] of ["b", "span"].entries()) {
    const selector = ".rl-reader-eyebrow " + tag;
    play(selector, [cue.plaque[0] + i * cue.stagger, cue.plaque[1]], [
      { transform: "translateX(-55%)", opacity: 0 }, { opacity: 1, offset: .32 }, { transform: "none" },
    ]);
    play(selector + " i", [cue.letters[0] + i * cue.stagger, cue.letters[1]], wipe);
  }
  cue.bars.forEach((bar, i) => {
    const selector = i ? ".rl-profile-terminal + .rl-profile-terminal " : ".rl-profile-terminal ";
    play(selector + "b", bar, [{ transform: "scaleX(0)" }, { transform: "none" }]);
    play(selector + ".rl-profile-log", cue.logs[i], wipe);
    play(selector + ".rl-profile-log span", cue.logs[i], printFrames, "steps(8,end)");
  });

  const label = stage.querySelector<HTMLElement>(".rl-profile-label span")!;
  const original = label.textContent;
  const restore = () => { label.textContent = original; };
  if ("feed" in cue) {
    const locator = stage.querySelector<HTMLElement>(".rl-profile-rail i")!;
    const offset = getComputedStyle(locator).top;
    play(".rl-profile-rail", cue.rail, [{ transform: "scaleY(0)" }, { transform: "none" }]);
    const seek = play(".rl-profile-rail i", cue.cursor, [
      { transform: "translateY(-" + offset + ")" }, { transform: "none" },
    ], "cubic-bezier(.12,.84,.25,1)");
    window.addEventListener("scroll", () => seek?.cancel(), { once: true, signal });
    effects.push(transportRack(rack, -21, 0, cue.feed, signal), ...readRack(rack, cue.read));
    play(".rl-profile-plate", cue.plate, [
      { transform: "perspective(170vw) rotateY(-24deg) scaleX(.74)", opacity: 0 },
      { transform: "none", opacity: 1 },
    ]);
    if (wide) {
      for (const [name, [delay, duration]] of Object.entries(decoration)) {
        stage.style.setProperty("--rl-" + name, duration + "ms " + delay + "ms");
      }
      label.textContent = "SELECTING FILES";
      play(".rl-profile-label span", labelTiming.select, [{ ...wipe[0], translate: "-25% 0" }, wipe[1]]);
      effects.push(blink(label, 0, undefined, labelTiming.blink));
      const clear = label.animate([...wipe].reverse(), {
        delay: labelTiming.clear[0], duration: labelTiming.clear[1], easing: glide, fill: "forwards",
      });
      clear.onfinish = () => { restore(); clear.cancel(); };
      effects.push(clear, label.animate(wipe, {
        delay: labelTiming.reveal[0], duration: labelTiming.reveal[1], easing: glide,
      }));
    }
    stage.classList.add("rl-profile-building");
    effects.push(...stage.getAnimations({ subtree: true }).filter(a =>
      a instanceof CSSAnimation && a.animationName.startsWith("rl-profile-")));
  }
  const settle = () => {
    restore();
    if (!switching) rack.classList.remove("rl-profile-reading");
    stage.classList.remove("rl-profile-building", "rl-profile-arriving");
  };
  const cancel = () => {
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
export function profileReadout(post: HTMLElement, settings: Settings, signal: AbortSignal) {
  const rack = post.querySelector<HTMLElement>(".rl-profile-rack")!;
  const stage = post.querySelector<HTMLElement>(".rl-profile-stage")!;
  const rail = post.querySelector<HTMLElement>(".rl-profile-rail")!;
  const progress = post.querySelector<HTMLElement>("[data-profile-progress]")!;
  const section = post.querySelector<HTMLElement>("[data-profile-section]")!;
  const swap = post.closest<HTMLElement>("#rl-swap")!;
  const entry = arrivals.get(swap);
  arrivals.delete(swap);
  const direct = document.documentElement.classList.contains("rl-profile-pending");
  document.documentElement.classList.remove("rl-profile-pending");
  let motion: AbortController | undefined;
  let wave: (() => void) | undefined;
  let register: (() => void) | undefined;
  let visible = true, leaving = false;
  const sync = (enter = false) => {
    const enabled = !leaving && visible && !document.hidden && profileMotion(settings);
    if (Boolean(motion) === enabled) return;
    if (!enabled) {
      motion?.abort();
      motion = wave = register = undefined;
      return;
    }
    motion = new AbortController();
    const life = motion.signal;
    const switching = enter && swap.classList.contains("rl-profile-switch");
    if (switching) wave = mountRack(rack, life, true);
    const idle = () => {
      if (life.aborted) return;
      if (!switching) wave = mountRack(rack, life, false);
      register = liveConsole(post, life);
    };
    if (enter) enterProfile(post, entry, switching, life).then(idle);
    else idle();
  };
  sync((direct || !!entry) && !location.hash && !scrollY);
  const observer = new MutationObserver(() => sync());
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-rl-motion", "class"] });
  const viewport = new IntersectionObserver(([item]) => { visible = item.isIntersecting; sync(); });
  viewport.observe(stage);
  swap.addEventListener("profile-exit", () => { leaving = true; sync(); }, { signal });
  swap.addEventListener("profile-resume", () => { leaving = false; sync(); }, { signal });
  document.addEventListener("visibilitychange", () => sync(), { signal });
  settings.motionQuery.addEventListener("change", () => sync(), { signal });
  signal.addEventListener("abort", () => {
    observer.disconnect();
    viewport.disconnect();
    motion?.abort();
  }, { once: true });
  post.querySelector(".rl-toc")?.addEventListener("click", event => {
    if (!event.defaultPrevented && (event.target as Element).closest("a[href*='#']")) wave?.();
  }, { capture: true, signal });

  let last = -1, chapter = -1, settled = false;
  requestAnimationFrame(() => requestAnimationFrame(() => { settled = true; }));
  return (index: number, count: number) => {
    const ratio = Math.min(1, Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));
    const percent = Math.round(ratio * 100);
    rail.style.setProperty("--rl-progress", ratio.toFixed(4));
    if (percent !== last) progress.textContent = "READING PROGRESS " + String(percent).padStart(3, "0") + "%";
    last = percent;
    if (chapter !== index) {
      section.textContent = "SECTION " + pad(index + 1) + " / " + pad(count || 1);
      if (chapter !== -1 && settled) register?.();
      chapter = index;
    }
  };
}
