import { consoleTiming as timing } from "../shared/profile-timing";
import { randomRange } from "./profile-rack";

export const printFrames = [{ transform: "translateY(0)" }, { transform: "translateY(-50%)" }];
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
  const lines = [...post.querySelectorAll(".rl-profile-log i")];
  const counters = [0, 0];
  const effects = new Set<Animation>();
  const own = (a: Animation) => {
    effects.add(a);
    a.onfinish = a.oncancel = () => effects.delete(a);
  };
  function print(i: number, priority = false) {
    const track = tracks[i];
    if (!track.getClientRects().length) return;
    const [before, after] = track.children;
    before.textContent = after.textContent;
    const alternate = counters[i]++ % 2;
    const title = i ? ["READ BUFFER", "PAGE OFFSET"] : ["FILE INDEX", "ARCHIVE MAP"];
    const value = lines[i].textContent!.split(" ").at(-1);
    const detail = i ? "CURSOR / " + value : "SECTIONS / " + value;
    after.textContent = priority ? "CHAPTER REGISTER\n" + lines[0].textContent
      : title[alternate] + " / " + id + "\n" + detail;
    track.getAnimations().forEach(a => a.cancel());
    own(track.animate(printFrames, { duration: timing.burst, easing: "steps(8,end)" }));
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
  return () => {
    if (!tracks[0].getClientRects().length) return;
    clearTimeout(chapter);
    chapter = window.setTimeout(() => {
      print(0, true);
      quietUntil = performance.now() + timing.separation;
    }, timing.chapter);
  };
}
