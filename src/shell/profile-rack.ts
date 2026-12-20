interface RackOptions {
  signal: AbortSignal;
  // Scale only the entrance, keeping the ongoing oscillation at its natural speed.
  entrance: number;
}

const period = 5000;
const firstSwing = 2800;
const stagger = 80;
const move = 900;
const hold = 800;
const duration = move * 2 + hold;
// Symmetric half-cosine approximation, with zero velocity at both stops.
const easing = "cubic-bezier(.3642,0,.6358,1)";
function oscillation(home: string, tilted: string) {
  const rest = { transform: home, easing };
  const turn = { transform: tilted, easing };
  return [rest, { ...turn, offset: move / duration }, { ...turn, offset: 1 - move / duration }, rest];
}
const swing = oscillation("var(--rl-rack-rest)", "var(--rl-rack-turn)");
// The softbox stays above the rack as the print rotates beneath it.
// Sample the turn, then retrace the same light angles on the way back.
const sweep = [
  { time: 0, transform: "var(--rl-glint-rest)", opacity: "var(--rl-glint-opacity)" },
  { time: 270, transform: "translateX(16%)", opacity: ".48" },
  { time: 540, transform: "translateX(-3%)", opacity: ".98" },
  { time: 720, transform: "translateX(-13%)", opacity: ".76" },
  { time: move, transform: "translateX(-18%)", opacity: ".60" },
];
const reflection = [
  ...sweep,
  ...sweep.slice().reverse().map(frame => ({ ...frame, time: duration - frame.time })),
].map(({ time, ...frame }) => ({ ...frame, offset: time / duration }));

// Keep the actual rack (and its current rotation) through an article-to-article
// swap. The outgoing reader gives up its timer, the next reader resumes it.
const handoffs = new WeakMap<HTMLElement, number>();
export function keepRack(root: HTMLElement) {
  const rack = root.querySelector<HTMLElement>(".rl-profile-rack");
  if (!rack) return;
  handoffs.set(rack, 0);
  return (next: HTMLElement) => next.querySelector(".rl-profile-rack")?.replaceWith(rack);
}

/** The feed advances towards the reader, while the roll travels back up the rail. */
export function mountRack(rack: HTMLElement, { signal, entrance }: RackOptions) {
  const disks = Array.from(rack.querySelectorAll<HTMLElement>(".rl-profile-disk"));
  const resume = handoffs.get(rack);
  handoffs.delete(rack);
  let active = rack.getAnimations({ subtree: true });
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
        const delay = (950 + index * 24) * entrance;
        active.push(disk.animate([
          { translate: "var(--rl-rack-feed)", scale: ".88" },
          { translate: "0 0", scale: "1" },
        ], { delay, duration: 540 * entrance, easing: "cubic-bezier(.22,.56,.28,1)", fill: "backwards" }));
        // Keep opacity on the sleeve so the rotating disk retains its 3D edges.
        active.push(disk.parentElement!.animate([{ opacity: 0 }, {}],
          { delay, duration: 200 * entrance, fill: "backwards" }));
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
    if (resume) schedule(Math.max(0, resume - performance.now()));
    else if (!entrance || !roll(true)) schedule();
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      if (handoffs.has(rack)) handoffs.set(rack, next);
      else for (const animation of active) animation.cancel();
    }, { once: true });
  }
  return () => roll();
}
