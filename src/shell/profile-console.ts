import { consoleTiming as timing } from "../shared/profile-timing";
import { randomRange } from "./profile-rack";

export const printFrames = (rows: number) => [{ transform: `translateY(${rows}lh)` }, { transform: "none" }];
export function blink(target: Element, dim = 0, pseudoElement?: string, delay = 0) {
  return target.animate([dim, 1, dim, 1].map(opacity => ({ opacity, easing: "steps(1,end)" })),
    { duration: timing.blink, delay, pseudoElement });
}

export function liveConsole(post: HTMLElement, signal: AbortSignal) {
  const random = randomRange(location.pathname + "/console");
  const tracks = [...post.querySelectorAll<HTMLElement>(".rl-profile-log span")];
  const bars = [...post.querySelectorAll(".rl-profile-terminal b")];
  const marks = [post.querySelector(".rl-profile-terminal")!, post.querySelector(".rl-profile-label")!];
  const id = post.querySelector<HTMLElement>("[data-rl-id]")?.dataset.rlId;
  const blocks = [
    ["", "COLUMBIA DIGITAL ARCHIVE // RECORD INDEX ONLINE", `FILE CONTROL / ${id} // CLEARANCE CONFIRMED`],
    ["", "CROSS-REFERENCING ARCHIVE DIRECTORY NODES", "SYNTHESIZING STRUCTURAL & CITATION REGISTRY"],
    ["", "VERIFYING CLEARANCE SIGNATURE & BLOCK CHECKSUM", "LOCAL RECORD MAP // CITATION INDEX COMPLETE"],
    ["", "ESTABLISHING LOCAL STREAM & CHECKSUM CHANNEL", "VISUALIZING RECORD DATA. PLEASE WAIT..."],
  ];
  const commands = [
    ["READ REQUEST ACCEPTED // SEGMENT CACHE READY", "ALLOCATING DOCUMENT SEGMENT & RENDER BUFFER"],
    ["", "LOADING [SCIENTIFIC RESEARCH SECTION STREAM]"],
    [`FILE CONTROL / ${id} // DOCUMENT OPENED`, "VALIDATING PAGE OFFSET & STREAM BOUNDARIES"],
    ["", "RENDER BUFFER READY // AWAITING NEXT COMMAND"],
  ];
  const counters = [0, 0];
  const effects = new Set<Animation>();
  const own = (a: Animation) => {
    effects.add(a);
    a.onfinish = a.oncancel = () => effects.delete(a);
  };
  function print(i: number, section?: string) {
    const track = tracks[i];
    if (!track.getClientRects().length) return;
    const pool = i ? commands : blocks;
    const next = section ? ["", "CHAPTER REGISTER UPDATED", `ACTIVE ${section} // OFFSET SYNCHRONIZED`]
      : pool[counters[i]++ % pool.length];
    const rows = i ? 4 : 7;
    const buffer = track.textContent!.split("\n").slice(-rows).concat(next);
    track.getAnimations().forEach(a => a.cancel());
    track.textContent = buffer.join("\n");
    const burst = track.animate(printFrames(next.length), { duration: timing.burst, easing: "steps(8,end)" });
    own(burst);
    burst.finished.then(() => { track.textContent = buffer.slice(-rows).join("\n"); }, () => {});
  }

  let mark = 0, quietUntil = 0, scrollUntil = 0;
  const deadlines = timing.gaps.map(gap => performance.now() + random(gap));
  let timer: number, chapter: number;
  function schedule() {
    const now = performance.now();
    const due = Math.max(quietUntil, Math.min(...deadlines));
    timer = window.setTimeout(tick, Math.ceil(due - now));
  }
  function tick() {
    const now = performance.now();
    if (now >= quietUntil) {
      const i = deadlines.indexOf(Math.min(...deadlines));
      if (i === 2 && now < scrollUntil) deadlines[i] = scrollUntil;
      else {
        if (i < 2) print(i);
        else {
          const visible = bars.filter(el => el.getClientRects().length);
          const targets = visible.length > 1 ? [...marks, ...visible] : visible;
          const el = targets[mark++ % targets.length];
          if (el) own(marks.includes(el) ? blink(el, 0, "::before") : blink(el, .25));
        }
        deadlines[i] = now + random(timing.gaps[i]);
        quietUntil = now + timing.separation;
      }
    }
    schedule();
  }
  schedule();
  window.addEventListener("scroll", () => { scrollUntil = performance.now() + timing.chapter; }, { signal });
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    clearTimeout(chapter);
    effects.forEach(a => a.cancel());
  }, { once: true });
  return (section: string) => {
    if (!tracks[0].getClientRects().length) return;
    clearTimeout(chapter);
    chapter = window.setTimeout(() => {
      print(0, section);
      quietUntil = performance.now() + timing.separation;
    }, timing.chapter);
  };
}
