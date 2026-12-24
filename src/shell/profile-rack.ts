import { rackTiming, switchRoll, type Cue } from "../shared/profile-timing";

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

const permanentSleeve = ":scope > .rl-profile-sleeve:not([data-rack-clone])";
function cloneSleeve(source: HTMLElement) {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.dataset.rackClone = "";
  return clone;
}

export function transportRack(rack: HTMLElement, from: number, to: number, [delay, duration]: Cue, signal: AbortSignal) {
  const sleeves = [...rack.querySelectorAll<HTMLElement>(permanentSleeve)];
  const permanent = sleeves.length;
  while (sleeves.length < 20) {
    const clone = cloneSleeve(sleeves[0]);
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
  const lights = [...rack.querySelectorAll(permanentSleeve + " .rl-profile-reflection")];
  return lights.map((light, i) => light.animate(cursorPulse,
    { delay: delay + (lights.length - 1 - i) * step * scale, duration: pulse * scale, fill: "backwards" }));
}

function rackQueue(rack: HTMLElement) {
  const random = randomRange(location.pathname);
  const disks = [...rack.querySelectorAll(permanentSleeve + " .rl-profile-disk")];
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
    if (action === "read") rack.classList.add("rl-profile-reading");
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

export function mountRack(rack: HTMLElement, signal: AbortSignal) {
  const queue = rackQueue(rack);
  queue.rest();
  signal.addEventListener("abort", queue.stop, { once: true });
  return queue.read;
}

export function captureGesture(rack: HTMLElement) {
  const active = (selector: string) => [...rack.querySelectorAll(permanentSleeve + " " + selector)]
    .filter(el => el.getAnimations().length);
  return {
    reading: rack.classList.contains("rl-profile-reading"),
    disks: active(".rl-profile-disk").map(el => ({ el, transform: getComputedStyle(el).transform })),
    lights: active(".rl-profile-reflection").map(el => ({ el, opacity: getComputedStyle(el).opacity })),
  };
}

// Punchy launch, high-speed sweep and a convex power-law damping brake.
function progress(t: number, a: number, cruise: number, power: number) {
  const b = 1 - cruise;
  const launch = a / 3;
  const brake = b / (power + 1);
  const total = launch + (cruise - a) + brake;
  if (t < a) return launch * (t / a) ** 3 / total;
  if (t <= cruise) return (launch + t - a) / total;
  return 1 - brake * ((1 - t) / b) ** (power + 1) / total;
}

export type RackRoll = ReturnType<typeof rollRack>;
export function rollRack(rack: HTMLElement, wide: boolean, retire?: ReturnType<typeof captureGesture>) {
  const { travel, duration, accel, cruise, power } = wide ? switchRoll.wide : switchRoll.banner;
  const position = (t: number) => progress(t, accel, cruise, power);
  const permanent = [...rack.querySelectorAll<HTMLElement>(permanentSleeve)];
  const clones = [cloneSleeve(permanent[0]), cloneSleeve(permanent[0]), cloneSleeve(permanent[11])];
  permanent[0].before(clones[0], clones[1]);
  permanent[11].after(clones[2]);
  const belt = [clones[0], clones[1], ...permanent, clones[2]];
  const settling: Animation[] = [];
  if (retire) {
    rack.classList.toggle("rl-profile-reading", retire.reading);
    for (const { el, transform } of retire.disks) {
      settling.push(el.animate({ transform: [transform, "var(--rl-rack-rest)"] }, switchRoll.retireFlip));
    }
    for (const { el, opacity } of retire.lights) {
      settling.push(el.animate({ opacity: [opacity, "0"] }, switchRoll.retireRead));
    }
    if (retire.reading) Promise.all(settling.map(a => a.finished)).then(() => {
      rack.classList.remove("rl-profile-reading");
    }, () => {});
  }
  const clock = rack.animate([], { duration, fill: "both" });
  let frame: number, done = false;
  function draw() {
    const t = clock.effect!.getComputedTiming().progress ?? 0;
    const advance = travel * position(t);
    const phase = t >= 1 ? 0 : advance - Math.floor(advance);
    belt.forEach((el, i) => railPose(el, i - 2 + phase));
    frame = requestAnimationFrame(draw);
  }
  function reset() {
    if (done) return;
    done = true;
    clock.effect!.updateTiming({ fill: "none" });
    cancelAnimationFrame(frame);
    settling.forEach(a => a.cancel());
    rack.classList.remove("rl-profile-reading");
    clones.forEach(el => el.remove());
    permanent.forEach((el, i) => railPose(el, i));
  }
  draw();
  return {
    rack, clock, duration, position, finished: clock.finished.then(reset, reset),
    swap(next: HTMLElement) { next.querySelector(".rl-profile-rack")!.replaceWith(rack); },
    cancel() { reset(); clock.cancel(); },
  };
}
