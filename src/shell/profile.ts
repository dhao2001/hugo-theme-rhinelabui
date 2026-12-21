import { articleSwitch, bannerScale, chapterPrint, decoration, entrance, scanDuration,
  stageTiming, subtitle, swapMs } from "../shared/profile-timing";
import type { SceneController } from "../shared/contract";
import type { Settings } from "./settings";
import { pad } from "./settings";
import { mountRack } from "./profile-rack";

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

export function leaveProfile(root: HTMLElement, switching: boolean, duration: number, signal: AbortSignal) {
  root.classList.add("rl-profile-leaving");
  const slides: Animation[] = [];
  const slide = (selector: string, transform: string, start: number, end = 1) => {
    const target = root.querySelector(selector);
    if (!target) return;
    slides.push(target.animate([{ offset: 1, transform, opacity: 0 }], {
      duration: duration * (end - start), delay: duration * start,
      easing: "cubic-bezier(.55,.05,.84,.6)", fill: "forwards",
    }));
  };
  if (!switching) {
    slide(".rl-profile-rack", "translate(-80%,-34%)", 0, .58);
    slide(".rl-profile-stage", "none", .66);
    slide(".rl-profile-rail", "scaleY(0)", .56);
  }
  slide(".rl-profile-badge", switching ? "translateX(-15%)" : "translateX(-112%) scale(1.18)", switching ? 0 : .26);
  slide(".rl-flow", "translateX(16px)", switching ? 0 : .13);
  const cancel = () => {
    root.classList.remove("rl-profile-leaving");
    slides.forEach(a => a.cancel());
  };
  signal.addEventListener("abort", cancel, { once: true });
  return () => { signal.removeEventListener("abort", cancel); cancel(); };
}

function enterProfile(post: HTMLElement, entry: Arrival | undefined, switching: boolean, pace: number, signal: AbortSignal) {
  const badge = post.querySelector<HTMLElement>(".rl-profile-badge")!;
  const stage = post.querySelector<HTMLElement>(".rl-profile-stage")!;
  const target = badge.getBoundingClientRect();
  const source = entry?.source;
  const cue = switching ? articleSwitch : entrance;
  const from = source?.width && source.height ? source : undefined;
  const x = from ? from.left + from.width / 2 - target.left - target.width / 2 : target.width * .14;
  const y = from ? from.top + from.height / 2 - target.top - target.height / 2 : 0;
  const scale = from ? Math.max(.7, Math.min(1.6, from.width / target.width)) : 1;
  const effects: Animation[] = [];
  const play = (selector: string, delay: number, duration: number, frames: Keyframe[]) => {
    const el = post.querySelector(selector);
    if (!el) return;
    const effect = el.animate(frames, { delay: delay * pace, duration: duration * pace, easing: glide, fill: "backwards" });
    effects.push(effect);
    return effect;
  };
  const reveal = (selector: string, delay: number, duration: number) => play(selector, delay, duration, [
    { clipPath: "inset(-1em calc(100% + 1em) -1em -1em)" }, { clipPath: "inset(-1em -1em -1em -1em)" },
  ]);
  signal.addEventListener("abort", () => {
    effects.forEach(effect => effect.cancel());
    stage.classList.remove("rl-profile-building", "rl-profile-arriving");
  }, { once: true });

  // The incoming card clears the gutter before the text settles. Direct
  // visits already have readable server HTML, so never fade it out again.
  if (from) stage.classList.add("rl-profile-arriving");
  const arrival = play(".rl-profile-badge", 0, cue.badge, [
    { transform: `translate(${x}px,${y}px) perspective(800px) rotateY(${from ? 54 : 0}deg) scale(${scale})`, opacity: from ? .56 : 0 },
    { opacity: 1, offset: .35 }, { transform: "none", opacity: 1 },
  ]);
  if (from && arrival) arrival.onfinish = () => stage.classList.remove("rl-profile-arriving");
  if (entry) {
    play(".rl-reader", cue.text[0], cue.text[1], [
      { opacity: 0, translate: "12px 0" }, { opacity: 1, translate: "0 0" },
    ]);
    reveal(".rl-reader-eyebrow b", cue.eyebrow[0], cue.eyebrow[1]);
  }

  const scan = cue.scan;
  play(".rl-profile-badge strong", scan, scanDuration, [
    { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" },
  ]);
  play(".rl-profile-scan", scan, scanDuration, [
    { left: "3%", opacity: 0 }, { opacity: .9, offset: .1 },
    { opacity: .8, offset: .82 }, { left: "97%", opacity: 0 },
  ]);
  play(".rl-profile-badge small", scan + subtitle.delay, subtitle.duration, [
    { translate: "0 55%", opacity: 0 }, { translate: "0 0", opacity: 1 },
  ]);
  if (switching) return;

  stage.style.setProperty("--rl-uncover", cue.badge * pace + "ms");
  for (const [name, [delay, duration]] of Object.entries(decoration)) {
    stage.style.setProperty("--rl-" + name, duration * pace + "ms " + delay * pace + "ms");
  }
  stage.classList.add("rl-profile-building");
  play(".rl-profile-rail", ...stageTiming.rail, [{ transform: "scaleY(0)" }, { transform: "none" }]);
  play(".rl-profile-rail i", ...stageTiming.cursor, [
    { transform: "translateY(-9vh)", opacity: 0 }, { opacity: 1, offset: .24 }, { transform: "none" },
  ]);
  play(".rl-profile-plate", ...stageTiming.plate, [
    { transform: "perspective(170vw) rotateY(-24deg) scaleX(.74)", opacity: 0 },
    { opacity: 1, boxShadow: "inset 0 0 0 2px var(--rl-line), inset 18px 0 var(--rl-sheet)", offset: .28 },
    { transform: "none", opacity: 1 },
  ]);
  reveal(".rl-profile-terminal b", ...stageTiming.terminal);
  reveal(".rl-profile-log", ...stageTiming.log);
  reveal(".rl-profile-terminal + .rl-profile-terminal b", ...stageTiming.secondTerminal);
  reveal(".rl-profile-terminal + .rl-profile-terminal .rl-profile-log", ...stageTiming.secondLog);
  reveal(".rl-profile-label", ...stageTiming.label);
  const built = () => stage.classList.remove("rl-profile-building");
  Promise.allSettled(effects.map(effect => effect.finished)).then(built);
}

// Share the reader's heading lookup, resize observer and scroll frame.
export function profileReadout(post: HTMLElement, settings: Settings, signal: AbortSignal) {
  const rack = post.querySelector<HTMLElement>(".rl-profile-rack")!;
  const rail = post.querySelector<HTMLElement>(".rl-profile-rail")!;
  const progress = post.querySelector<HTMLElement>("[data-profile-progress]")!;
  const section = post.querySelector<HTMLElement>("[data-profile-section]")!;
  const terminals = [...post.querySelectorAll(".rl-profile-terminal span")];
  let motion: AbortController | undefined;
  let wave: (() => void) | undefined;
  // Advance a clipped, three-line log in short bursts when a heading changes.
  const print = (line: Element, delay = 0, duration = chapterPrint) => {
    line.getAnimations().forEach(a => a.cancel());
    line.animate({ translate: ["0 100%", "0 0"] },
      { duration, delay, easing: "steps(12,end)", fill: "backwards" });
  };
  const swap = post.closest<HTMLElement>("#rl-swap")!;
  const entry = arrivals.get(swap);
  arrivals.delete(swap);
  const direct = document.documentElement.classList.contains("rl-profile-pending");
  document.documentElement.classList.remove("rl-profile-pending");
  const sync = (enter = false) => {
    const enabled = profileMotion(settings);
    if (Boolean(motion) === enabled) return;
    if (!enabled) {
      motion?.abort();
      terminals.forEach(line => line.getAnimations().forEach(a => a.cancel()));
      motion = wave = undefined;
      return;
    }
    motion = new AbortController();
    const switching = enter && swap.classList.contains("rl-profile-switch");
    const pace = getComputedStyle(rail.parentElement!).position === "sticky" ? 1 : bannerScale;
    if (enter) {
      enterProfile(post, entry, switching, pace, motion.signal);
      const cue = switching ? articleSwitch : entrance;
      terminals.forEach((line, i) => print(line,
        (cue.print + i * cue.printStep) * pace, cue.printDuration * pace));
    }
    wave = mountRack(rack, { signal: motion.signal, entrance: enter && !switching ? pace : 0 });
  };
  sync((direct || !!entry) && !location.hash && !scrollY);
  const observer = new MutationObserver(() => sync());
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-rl-motion", "class"] });
  settings.motionQuery.addEventListener("change", () => sync(), { signal });
  signal.addEventListener("abort", () => { observer.disconnect(); motion?.abort(); }, { once: true });
  post.querySelector(".rl-toc")?.addEventListener("click", event => {
    if (!event.defaultPrevented && (event.target as Element).closest("a[href*='#']")) wave?.();
  }, { signal });

  let last = -1, chapter = -1;
  return (index: number, count: number) => {
    const ratio = Math.min(1, Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));
    const percent = Math.round(ratio * 100);
    rail.style.setProperty("--rl-progress", ratio.toFixed(4));
    if (percent !== last) progress.textContent = "READING PROGRESS " + String(percent).padStart(3, "0") + "%";
    last = percent;
    if (chapter !== index) {
      section.textContent = "SECTION " + pad(index + 1) + " / " + pad(count || 1);
      if (motion && chapter !== -1 && terminals[0]) print(terminals[0]);
      chapter = index;
    }
  };
}
