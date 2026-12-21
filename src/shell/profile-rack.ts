import { rackTiming } from "../shared/profile-timing";

interface RackOptions {
  signal: AbortSignal;
  // Scale only the entrance, keeping the ongoing oscillation at its natural speed.
  entrance: number;
}

const { period, firstSwing, stagger, move, hold } = rackTiming;
const duration = move * 2 + hold;
// Symmetric half-cosine approximation, with zero velocity at both stops.
const easing = "cubic-bezier(.3642,0,.6358,1)";
function oscillation(property: "transform" | "opacity", home: string, tilted: string) {
  const rest = { [property]: home, easing };
  const turn = { [property]: tilted, easing };
  return [rest, { ...turn, offset: move / duration }, { ...turn, offset: 1 - move / duration }, rest];
}
const swing = oscillation("transform", "var(--rl-rack-rest)", "var(--rl-rack-turn)");
// Full-face diffused ambient lift synced with the physical disk turn.
const reflection = oscillation("opacity", "0", "1");

// Keep the actual rack (and its current rotation) through an article-to-article
// swap. The outgoing reader gives up its timer, the next reader resumes it.
let pending: { rack: HTMLElement; next?: number; active: Animation[]; release(): void } | undefined;
export function keepRack(root: HTMLElement, signal: AbortSignal) {
  const rack = root.querySelector<HTMLElement>(".rl-profile-rack")!;
  function release() {
    signal.removeEventListener("abort", cancel);
    pending = undefined;
  }
  function cancel() {
    if (pending?.rack !== rack) return;
    pending.active.forEach(animation => animation.cancel());
    release();
  }
  pending = { rack, active: [], release };
  signal.addEventListener("abort", cancel, { once: true });
  return {
    swap(next: HTMLElement) { next.querySelector(".rl-profile-rack")!.replaceWith(rack); },
    cancel,
  };
}

/** The feed advances towards the reader, while the roll travels back up the rail. */
export function mountRack(rack: HTMLElement, { signal, entrance }: RackOptions) {
  const disks = Array.from(rack.querySelectorAll<HTMLElement>(".rl-profile-disk"));
  const transfer = pending?.rack === rack ? pending : undefined;
  transfer?.release();
  let active = transfer?.active ?? [];
  let next = 0;
  let timer: number;

  const schedule = (delay = period) => {
    clearTimeout(timer);
    next = performance.now() + delay;
    timer = window.setTimeout(() => {
      if (!roll()) schedule();
    }, delay);
  };

  const roll = (entry = false) => {
    if (signal.aborted || document.hidden || active.some(a => a.playState === "running")) return false;
    const bounds = rack.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) return false;
    active = [];
    for (const [index, disk] of disks.entries()) {
      if (entry) {
        const delay = (rackTiming.feed + index * rackTiming.feedStep) * entrance;
        active.push(disk.animate([
          { translate: "var(--rl-rack-feed)", scale: ".88" },
          { translate: "0 0", scale: "1" },
        ], { delay, duration: rackTiming.slide * entrance, easing: "cubic-bezier(.22,.56,.28,1)", fill: "backwards" }));
        // Keep opacity on the sleeve so the rotating disk retains its 3D edges.
        active.push(disk.parentElement!.animate([{ opacity: 0 }, {}],
          { delay, duration: rackTiming.sleeve * entrance, fill: "backwards" }));
      }
      const delay = (entry ? firstSwing * entrance : 0) + (disks.length - 1 - index) * stagger;
      const timing = { delay, duration };
      active.push(disk.animate(swing, timing));
      const light = disk.querySelector(".rl-profile-reflection");
      if (light) active.push(light.animate(reflection, timing));
    }
    // Count from the first disk's turn, including after a manual TOC jump.
    schedule(period + (entry ? firstSwing * entrance : 0));
    return true;
  };

  if (!signal.aborted) {
    if (transfer?.next !== undefined) schedule(Math.max(0, transfer.next - performance.now()));
    else if (!entrance || !roll(true)) schedule();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && performance.now() >= next && !roll()) schedule();
    }, { signal });
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      if (pending?.rack === rack) {
        pending.next = next;
        pending.active = active;
      } else for (const animation of active) animation.cancel();
    }, { once: true });
  }
  return () => roll();
}
