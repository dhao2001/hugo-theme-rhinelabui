import type { SceneController } from "../shared/contract";
import type { Settings } from "./settings";
import { pad } from "./settings";
import { mountRack } from "./profile-rack";

const glide = "cubic-bezier(.19,.74,.2,1)";
export function profileMotion(settings: Settings) {
  return !settings.lite && !settings.reduced && !settings.motionQuery.matches &&
    settings.config.liveBackground !== "off" && !!document.documentElement.animate;
}

// Lift only the card actually opened. A search result, list row or history
// entry may point at a different record while the archive is still visible.
export function liftProfileCard(root: HTMLElement, url: URL, scene: SceneController | undefined, signal: AbortSignal) {
  if (!scene || !document.documentElement.matches(
    'html.rl-live[data-rl-kind="home"]:not(.rl-modal-open,.rl-listview,.rl-intro-seeking)'
  ) || root.querySelector<HTMLAnchorElement>('[data-rl-action="open"]')?.href !== url.href) return;

  scene.setProfileLift(true);
  const fade = document.getElementById("rl-scene")?.animate(
    { opacity: [1, .18] }, { duration: 180, easing: "ease-in", fill: "forwards" });
  const reset = () => { fade?.cancel(); scene.setProfileLift(false); };
  signal.addEventListener("abort", reset, { once: true });
  return () => {
    const rect = scene.selectedCardRect();
    signal.removeEventListener("abort", reset);
    reset();
    return rect;
  };
}

// Run in parallel with the outgoing PJAX fade. The new document still owns
// focus, scroll restoration and the lifetime of all incoming animations.
export function leaveProfile(root: HTMLElement, switching: boolean, signal: AbortSignal) {
  root.classList.add("rl-profile-leaving");
  const slides: Animation[] = [];
  const slide = (selector: string, transform: string, delay = 0) => {
    const target = root.querySelector(selector);
    if (!target) return;
    slides.push(target.animate([{ transform: "none", opacity: 1 }, { transform, opacity: 0 }], {
      duration: 180 - delay, delay, easing: "cubic-bezier(.55,.05,.84,.6)", fill: "forwards",
    }));
  };
  if (!switching) slide(".rl-profile-rack", "translate(-72%,-28%)");
  slide(".rl-profile-badge", switching ? "translateX(-15%)" : "translateX(-112%) scale(1.18)", 28);
  slide(".rl-flow", "translateX(16px)");
  const cancel = () => {
    root.classList.remove("rl-profile-leaving");
    slides.forEach(a => a.cancel());
  };
  signal.addEventListener("abort", cancel, { once: true });
  return () => { signal.removeEventListener("abort", cancel); cancel(); };
}

export function enterProfile(root: HTMLElement, source: DOMRect | null, switching: boolean) {
  const badge = root.querySelector<HTMLElement>(".rl-profile-badge");
  const stage = root.querySelector<HTMLElement>(".rl-profile-stage");
  if (!badge || !stage) return;
  const target = badge.getBoundingClientRect();
  if (target.bottom < 0 || !target.width) return;
  const from = source?.width && source.height ? source : undefined;
  const x = from ? from.left + from.width / 2 - target.left - target.width / 2 : target.width * (switching ? .18 : .55);
  const y = from ? from.top + from.height / 2 - target.top - target.height / 2 : 0;
  const scale = from ? Math.max(.7, Math.min(1.6, from.width / target.width)) : 1;
  // Let the selected sleeve cross the register's right edge on its way in.
  if (from) stage.classList.add("rl-profile-arriving");
  const motion = badge.animate([
    { transform: `translate(${x}px,${y}px) perspective(800px) rotateY(${from ? 54 : 0}deg) scale(${scale})`, opacity: from ? .56 : 0 },
    { opacity: 1, offset: .35 }, { transform: "none", opacity: 1 },
  ], { duration: switching ? 240 : 390, easing: glide });
  const settle = () => stage.classList.remove("rl-profile-arriving");
  motion.finished.then(settle, settle);
  badge.querySelector("strong")?.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }],
    { duration: 210, delay: 70, easing: glide, fill: "backwards" });
  root.querySelector(".rl-reader")?.animate([{ opacity: 0, translate: "14px 0" }, { opacity: 1, translate: "0 0" }],
    { duration: 220, easing: glide });
  root.querySelector(".rl-reader-eyebrow b")?.animate([
    { clipPath: "inset(0 100% 0 -1em)" }, { clipPath: "inset(0 0 0 -1em)" },
  ], { duration: 210, delay: 60, easing: glide, fill: "backwards" });
  if (switching) return;
  root.querySelector(".rl-profile-rail")?.animate([{ transform: "scaleY(0)" }, { transform: "none" }],
    { duration: 340, easing: glide });
  root.querySelector(".rl-profile-plate")?.animate([
    { transform: "perspective(170vw) rotateY(-24deg) scaleX(.74)", opacity: 0 },
    { opacity: 1, boxShadow: "inset 0 0 0 2px var(--rl-line), inset 18px 0 var(--rl-sheet)", offset: .28 },
    { transform: "none", opacity: 1 },
  ], { duration: 530, easing: glide });
}

// Share the reader's heading lookup, resize observer and scroll frame.
export function profileReadout(post: HTMLElement, settings: Settings, signal: AbortSignal) {
  const rack = post.querySelector<HTMLElement>(".rl-profile-rack");
  const rail = post.querySelector<HTMLElement>(".rl-profile-rail");
  const progress = post.querySelector<HTMLElement>("[data-profile-progress]");
  const section = post.querySelector<HTMLElement>("[data-profile-section]");
  if (!rack || !rail || !progress || !section) return;
  const terminals = [...post.querySelectorAll(".rl-profile-terminal span")];
  let motion: AbortController | undefined;
  let wave: (() => void) | undefined;
  // Advance a clipped, three-line log in short bursts when a heading changes.
  const print = (line: Element, delay = 0) => {
    line.getAnimations().forEach(a => a.cancel());
    line.animate({ translate: ["0 100%", "0 0"] },
      { duration: 570, delay, easing: "steps(12,end)", fill: "backwards" });
  };
  const sync = (enter = false) => {
    if (!profileMotion(settings)) {
      motion?.abort();
      if (motion) terminals.forEach(line => line.getAnimations().forEach(a => a.cancel()));
      motion = wave = undefined;
      return;
    }
    if (motion) return;
    motion = new AbortController();
    const switching = enter && !!post.closest(".rl-profile-switch");
    wave = mountRack(rack, { signal: motion.signal, enter: enter && !switching, ambient: settings.config.liveBackground === "all" });
    if (switching) wave();
    if (enter) terminals.forEach((line, i) => print(line, 160 + i * 120));
  };
  sync(!location.hash && !scrollY);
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
    if (count && chapter !== index) {
      section.textContent = "SECTION " + pad(index + 1) + " / " + pad(count);
      if (motion && chapter !== -1 && terminals[0]) print(terminals[0]);
      chapter = index;
    }
  };
}
