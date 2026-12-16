import type { Settings } from "./settings";

// Keep each set of effects local to one navigation. Sample the interpolated
// rectangles before cancelling an interrupted morph, even on rapid reversals.
export class HudMorph {
  private cancel?: () => void;

  constructor(private settings: Settings) {}

  capture(revision: number) {
    const root = document.documentElement;
    const header = document.querySelector("#rl-hud-top");
    const disabled = () => this.settings.reduced || this.settings.motionQuery.matches ||
      root.matches(".rl-booting,.rl-boot-pending,.rl-intro-seeking");
    if (!header || !header.animate || disabled()) {
      this.cancel?.();
      return;
    }
    const groups = [...header.querySelectorAll(".rl-brand-text,.rl-nav,.rl-tools")];
    const arrow = header.querySelector(".rl-brand-arrow");
    const before = groups.map(node => node.getBoundingClientRect());
    const arrowRect = arrow?.getBoundingClientRect();
    const opacity = arrow && arrowRect?.width ? Number(getComputedStyle(arrow).opacity) : 0;
    this.cancel?.();

    return () => {
      if (disabled()) return;
      const sizes = new Map([header, ...groups].map(node => [node, node.getBoundingClientRect()]));
      const showArrow = !!arrow?.getBoundingClientRect().width;
      const easing = getComputedStyle(root).getPropertyValue("--rl-ease").trim() || "ease";
      const animations: Animation[] = [];
      function play(node: Element, frames: Keyframe[]) {
        animations.push(node.animate(frames, { id: "rl-hud-" + revision, duration: 380, easing }));
      }
      groups.forEach((node, index) => {
        const old = before[index], next = sizes.get(node)!;
        if (!old.width || !next.width || !old.height || !next.height) return;
        const x = old.left - next.left, y = old.top - next.top;
        const scale = node.matches(".rl-brand-text") ? old.height / next.height : 1;
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(scale - 1) * next.height) < .5) return;
        play(node, [
          { transformOrigin: "0 0", transform: `translate(${x}px,${y}px) scale(${scale})` },
          { transformOrigin: "0 0", transform: "none" },
        ]);
      });
      if (arrow && arrowRect && opacity !== Number(showArrow)) {
        // On exit keep the arrow out of the new flex layout while fading it.
        const pin = showArrow ? {} : { display: "block", position: "fixed", pointerEvents: "none",
          left: arrowRect.left + "px", top: arrowRect.top + "px" };
        play(arrow, [{ ...pin, opacity }, { ...pin, opacity: Number(showArrow) }]);
      }
      if (!animations.length) return;

      const events = new AbortController();
      const observer = new ResizeObserver(entries => {
        for (const entry of entries) {
          const rect = sizes.get(entry.target)!;
          const box = entry.borderBoxSize[0];
          if (box && (Math.abs(box.inlineSize - rect.width) > .5 || Math.abs(box.blockSize - rect.height) > .5)) {
            cancel();
            break;
          }
        }
      });
      const motion = new MutationObserver(() => { if (disabled()) cancel(); });
      const cancel = () => {
        events.abort();
        observer.disconnect();
        motion.disconnect();
        for (const animation of animations) animation.cancel();
        if (this.cancel === cancel) this.cancel = undefined;
      };
      this.cancel = cancel;
      const options = { signal: events.signal };
      for (const name of ["resize", "orientationchange", "pagehide"]) addEventListener(name, cancel, options);
      this.settings.motionQuery.addEventListener("change", cancel, options);
      motion.observe(root, { attributes: true, attributeFilter: ["data-rl-motion", "class"] });
      for (const node of sizes.keys()) observer.observe(node, { box: "border-box" });
      void Promise.allSettled(animations.map(animation => animation.finished)).then(cancel);
    };
  }
}
