interface RackOptions {
  signal: AbortSignal;
  enter: boolean;
}

const period = 5000;
const feed = 600;
const stagger = 80;
const move = 900;
const hold = 800;
const duration = move * 2 + hold;
// Symmetric half-cosine approximation, with zero velocity at both stops.
const easing = "cubic-bezier(.3642,0,.6358,1)";
const rest = { transform: "var(--rl-rack-rest)", easing };
const turn = { transform: "var(--rl-rack-turn)", easing };
const swing = [
  rest, { ...turn, offset: move / duration }, { ...turn, offset: 1 - move / duration }, rest,
];

/** The feed advances towards the reader, while the roll travels back up the rail. */
export function mountRack(rack: HTMLElement, { signal, enter }: RackOptions) {
  const disks = Array.from(rack.querySelectorAll<SVGElement>(".rl-profile-disk"));
  let active: Animation[] = [];
  let timer: number;

  const schedule = (delay = 0) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!roll()) schedule();
    }, period + delay);
  };

  const roll = (entry = false) => {
    if (signal.aborted || document.hidden || active.some(a => a.playState === "running")) return false;
    const bounds = rack.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) return false;
    active = [];
    for (const [index, disk] of disks.entries()) {
      if (entry) {
        active.push(disk.animate([
          { translate: "var(--rl-rack-feed)", scale: ".85", opacity: 0 },
          { translate: "0 0", scale: "1" },
        ], { duration: feed, easing: "cubic-bezier(.22,.56,.28,1)" }));
      }
      const delay = (entry ? feed : 0) + (disks.length - 1 - index) * stagger;
      active.push(disk.animate(swing, { delay, duration }));
    }
    // Count from the first disk's turn, including after a manual TOC jump.
    schedule(entry ? feed : 0);
    return true;
  };

  if (!signal.aborted) {
    if (!enter || !roll(true)) schedule();
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      for (const animation of active) animation.cancel();
    }, { once: true });
  }
  return () => roll();
}
