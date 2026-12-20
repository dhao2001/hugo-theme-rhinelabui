interface RackOptions {
  signal: AbortSignal;
  ambient: boolean;
  enter: boolean;
}

type Wave = "entry" | "manual" | "ambient";

/** The feed advances towards the reader, while the roll travels back up the rail. */
export function mountRack(rack: HTMLElement, { signal, ambient, enter }: RackOptions) {
  const disks = Array.from(rack.querySelectorAll<SVGElement>(".rl-profile-disk"));
  let active: Animation[] = [];

  const roll = (wave: Wave) => {
    if (signal.aborted || document.hidden || active.some(a => a.playState === "running")) return;
    const bounds = rack.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) return;
    const idle = wave === "ambient";
    const move = idle ? 510 : 300;
    const stagger = idle ? 90 : 38;
    const hold = idle ? 1400 : 500;
    const duration = move * 2 + hold;
    const easing = "cubic-bezier(.36,0,.3,1)";
    const rest = { transform: "var(--rl-rack-rest)", easing };
    const turn = { transform: "var(--rl-rack-turn)", easing };
    active = [];
    for (const [index, disk] of disks.entries()) {
      if (wave === "entry") {
        active.push(disk.animate([
          { translate: "var(--rl-rack-feed)", scale: ".85", opacity: 0 },
          { translate: "0 0", scale: "1" },
        ], { duration: 380, easing: "cubic-bezier(.17,.74,.24,1)" }));
      }
      const delay = (wave === "entry" ? 300 : 0) + (disks.length - 1 - index) * stagger;
      active.push(disk.animate([
        rest, { ...turn, offset: move / duration }, { ...turn, offset: 1 - move / duration }, rest,
      ], { delay, duration }));
    }
  };

  if (!signal.aborted) {
    if (enter) roll("entry");
    const timer = ambient ? window.setInterval(() => roll("ambient"), 18000) : undefined;
    signal.addEventListener("abort", () => {
      clearInterval(timer);
      for (const animation of active) animation.cancel();
    }, { once: true });
  }
  return () => roll("manual");
}
