import type { SceneLayoutInput } from "../shared/contract";
import { kind } from "./settings";

const article = () => document.querySelector<HTMLElement>(".rl-reader[data-reading-layout]:not(.rl-reader--page)");

export function measureLayout(): SceneLayoutInput {
  const page = kind();
  const reader = page === "post" && article();
  if (!reader) return { kind: page };
  const html = document.documentElement;
  // Cold detail mounts need the live geometry before revealing the first frame.
  // Apply only the layout rules, synchronously, without exposing the canvas.
  const cold = !html.classList.contains("rl-live");
  if (cold) html.setAttribute("data-rl-measuring", "");
  try {
    const header = document.getElementById("rl-hud-top")!.getBoundingClientRect();
    const footer = document.getElementById("rl-hud-bottom")!.getBoundingClientRect();
    const stacked = getComputedStyle(reader).getPropertyValue("--rl-showcase-stacked").trim() === "1";
    const bounds = reader.getBoundingClientRect();
    const swap = reader.closest("#rl-swap")!;
    const transform = getComputedStyle(swap).transform;
    // Remove document scroll and the transient PJAX translation.
    const readerTop = bounds.top + scrollY - (transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42);
    const bottom = footer.height ? footer.top - 14 : innerHeight;
    const gap = 12;
    const top = header.bottom + gap;
    const width = (stacked ? html.clientWidth : bounds.left) - gap * 2;
    const height = Math.min(bottom, stacked ? readerTop : bottom) - gap - top;
    return {
      kind: page, readingLayout: "reading",
      showcase: width > 0 && height > 0 ? { left: gap, top, width, height } : null,
    };
  } finally {
    if (cold) html.removeAttribute("data-rl-measuring");
  }
}

export function observeLayout(update: () => void) {
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; update(); });
  };
  const observer = new ResizeObserver(schedule);
  document.addEventListener("rl:beforeswap", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    removeEventListener("resize", schedule);
    screen.orientation?.removeEventListener("change", schedule);
  });
  document.addEventListener("rl:navigate", () => {
    const reader = kind() === "post" && article();
    if (!reader) return;
    for (const element of [reader, ...document.querySelectorAll("#rl-hud-top,#rl-hud-bottom,#rl-scene")]) {
      observer.observe(element, { box: "border-box" });
    }
    addEventListener("resize", schedule);
    screen.orientation?.addEventListener("change", schedule);
  });
}
