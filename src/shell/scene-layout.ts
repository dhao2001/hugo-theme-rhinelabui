import type { SceneLayoutInput } from "../shared/contract";
import { kind } from "./settings";

const article = () => document.querySelector<HTMLElement>(".rl-reader[data-reading-layout]:not(.rl-reader--page)");

export function measureLayout(): SceneLayoutInput {
  const page = kind();
  const reader = page === "post" && article();
  if (!reader) return { kind: page };
  if (reader.dataset.readingLayout === "profile") return { kind: page, readingLayout: "profile" };
  const header = document.getElementById("rl-hud-top")!.getBoundingClientRect();
  const footer = document.getElementById("rl-hud-bottom")!.getBoundingClientRect();
  const bottom = footer.height ? footer.top - 26 : innerHeight;
  const post = reader.closest<HTMLElement>(".rl-post");
  // Both pending and live posts use the same slot before and after reveal.
  post?.style.setProperty("--rl-footer-space", `${innerHeight - bottom}px`);
  const slot = post?.querySelector(".rl-stage-slot")?.getBoundingClientRect();
  const caption = post?.querySelector(".rl-caption")?.getBoundingClientRect();
  if (!slot || !caption) return { kind: page, readingLayout: "reading", showcase: null };
  const stacked = getComputedStyle(reader).getPropertyValue("--rl-showcase-stacked").trim() === "1";
  const gap = 12;
  const top = header.bottom + gap;
  const width = slot.width - gap * 2;
  // A sticky slot's viewport top changes near the end of a short article.
  // Measure its resting height directly, independent of scroll and swap transforms.
  const height = Math.min(bottom - (stacked ? 0 : caption.height), header.bottom + slot.height) - gap - top;
  return {
    kind: page, readingLayout: "reading",
    showcase: width > 0 && height > 0 ? { left: slot.left + gap, top, width, height } : null,
  };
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
    if (!reader || reader.dataset.readingLayout === "profile") return;
    for (const element of [...document.querySelectorAll(".rl-stage-slot,.rl-caption,#rl-hud-top,#rl-hud-bottom,#rl-scene")]) {
      observer.observe(element, { box: "border-box" });
    }
    addEventListener("resize", schedule);
    screen.orientation?.addEventListener("change", schedule);
  });
}
