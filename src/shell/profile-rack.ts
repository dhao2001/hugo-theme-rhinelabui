import { rackTiming, type Cue } from "../shared/profile-timing";

export function randomRange(key: string) {
  let seed = 1;
  for (const char of key) seed = Math.imul(seed, 31) + char.charCodeAt(0);
  return ([min, max]: Cue) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + (max - min) * seed / 2 ** 32;
  };
}

// The CSS curve evaluates x, y, width, angles and haze from a single
// fractional slot. Integer slots are exactly the server-rendered poses.
function railPose(sleeve: HTMLElement, u: number, first = false) {
  const hidden = u < -2.4 || u > 13.4;
  if (hidden !== (sleeve.style.visibility === "hidden")) sleeve.style.visibility = hidden ? "hidden" : "";
  // The first slot tracks the belt even offstage so an exit can reverse mid-feed.
  if (hidden && !first) return;
  sleeve.style.setProperty("--rl-rack-slot", String(u));
  const depth = u < 5 ? "far" : "near";
  if (sleeve.dataset.rackDepth !== depth) sleeve.dataset.rackDepth = depth;
}

export function transportRack(rack: HTMLElement, from: number, to: number, [delay, duration]: Cue, signal: AbortSignal) {
  const sleeves = [...rack.querySelectorAll<HTMLElement>(".rl-profile-sleeve")];
  const permanent = sleeves.length;
  while (sleeves.length < 20) {
    const clone = sleeves[0].cloneNode(true) as HTMLElement;
    rack.append(clone);
    sleeves.push(clone);
  }
  const clock = rack.animate([], { delay, duration, fill: "both",
    easing: from < to ? "cubic-bezier(.16,.82,.36,1)" : "cubic-bezier(.55,.07,.84,.36)" });
  let frame: number;
  let last: number | undefined;
  function draw() {
    const t = clock.effect!.getComputedTiming().progress;
    if (t != null && t !== last) {
      last = t;
      sleeves.forEach((el, i) => railPose(el, i + from + (to - from) * t, i === 0));
    }
    frame = requestAnimationFrame(draw);
  }
  function reset() {
    cancelAnimationFrame(frame);
    clock.cancel();
    sleeves.forEach((el, i) => i < permanent ? railPose(el, i) : el.remove());
    signal.removeEventListener("abort", reset);
  }
  signal.addEventListener("abort", reset, { once: true });
  draw();
  clock.finished.then(() => {
    if (signal.aborted) return;
    cancelAnimationFrame(frame);
    if (!to) reset();
    else sleeves.forEach((el, i) => railPose(el, i + to));
  }, () => {});
  return clock;
}

const { stagger, move, hold, step, pulse, gap } = rackTiming;
const duration = move * 2 + hold;
const easing = "cubic-bezier(.3642,0,.6358,1)";
function oscillation(property: "transform" | "opacity", home: string, tilted: string) {
  const rest = { [property]: home, easing };
  const turn = { [property]: tilted, easing };
  return [rest, { ...turn, offset: move / duration }, { ...turn, offset: 1 - move / duration }, rest];
}
const swing = oscillation("transform", "var(--rl-rack-rest)", "var(--rl-rack-turn)");
const reflection = oscillation("opacity", "0", "1");

const cursorPulse: Keyframe[] = [
  { opacity: 0, offset: 0, easing: "cubic-bezier(.16,1,.3,1)" },
  { opacity: 1, offset: .16 },
  { opacity: 1, offset: .74, easing: "cubic-bezier(.4,0,.84,1)" },
  { opacity: 0, offset: 1 },
];

export function readRack(rack: HTMLElement, [delay, length]: Cue = [0, pulse + 11 * step]) {
  const scale = length / (pulse + 11 * step);
  rack.classList.add("rl-profile-reading");
  const lights = [...rack.querySelectorAll(".rl-profile-reflection")].slice(0, 12);
  return lights.map((light, i) => light.animate(cursorPulse,
    { delay: delay + (lights.length - 1 - i) * step * scale, duration: pulse * scale }));
}

function rackQueue(rack: HTMLElement) {
  const random = randomRange(location.pathname);
  const disks = [...rack.querySelectorAll(".rl-profile-disk")];
  type Action = "flip" | "read";
  let bag: Action[] = [];
  let last: Action | undefined;
  let streak = 0;
  function next() {
    if (!bag.length) {
      bag = ["flip", "read", "flip", "read"];
      for (let i = bag.length - 1; i; i--) {
        const j = Math.floor(random([0, i + 1]));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      if (bag[0] === last && (streak === 2 || bag[1] === last)) {
        const j = bag.findIndex(a => a !== last);
        [bag[0], bag[j]] = [bag[j], bag[0]];
      }
    }
    const action = bag.shift()!;
    streak = action === last ? streak + 1 : 1;
    return last = action;
  }

  let active: Animation[] = [];
  let timer: number, stopped = false;
  function rest() {
    timer = window.setTimeout(() => play(next()), random(gap));
  }
  function play(action: Action) {
    if (active.length) return;
    clearTimeout(timer);
    active = action === "read" ? readRack(rack) : disks.flatMap((disk, i) => {
      const timing = { delay: (disks.length - 1 - i) * stagger, duration };
      return [disk.animate(swing, timing), disk.querySelector(".rl-profile-reflection")!.animate(reflection, timing)];
    });
    Promise.all(active.map(a => a.finished)).then(() => {
      if (stopped) return;
      active = [];
      rack.classList.remove("rl-profile-reading");
      rest();
    }, () => {});
  }
  return {
    rest, read: () => play("read"),
    stop() {
      stopped = true;
      clearTimeout(timer);
      active.forEach(a => a.cancel());
      rack.classList.remove("rl-profile-reading");
    },
  };
}

// Transfer the queue itself, including any in-flight finished promises.
const queues = new WeakMap<HTMLElement, ReturnType<typeof rackQueue>>();
let pending: HTMLElement | undefined;
export function keepRack(root: HTMLElement, signal: AbortSignal) {
  const rack = root.querySelector<HTMLElement>(".rl-profile-rack")!;
  pending = rack;
  function cancel() {
    signal.removeEventListener("abort", cancel);
    if (pending !== rack) return;
    pending = undefined;
    queues.get(rack)?.stop();
    queues.delete(rack);
  }
  signal.addEventListener("abort", cancel, { once: true });
  return { swap(next: HTMLElement) { next.querySelector(".rl-profile-rack")!.replaceWith(rack); }, cancel };
}

export function mountRack(rack: HTMLElement, signal: AbortSignal, switching: boolean) {
  if (pending === rack) pending = undefined;
  const carried = queues.get(rack);
  const queue = carried ?? rackQueue(rack);
  queues.set(rack, queue);
  if (switching) queue.read();
  else if (!carried) queue.rest();
  signal.addEventListener("abort", () => {
    if (pending === rack) return;
    queue.stop();
    queues.delete(rack);
  }, { once: true });
  return queue.read;
}
