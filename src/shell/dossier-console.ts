import { consoleTiming as timing, switchConsoleTiming as switchTiming, type Cue } from "../shared/dossier-timing";
import { randomRange, type RackRoll } from "./dossier-rack";

export const printFrames = (rows: number) => [{ transform: `translateY(${rows}lh)` }, { transform: "none" }];
export function blink(target: Element, dim = 0, pseudoElement?: string, delay = 0) {
  return target.animate([dim, 1, dim, 1].map(opacity => ({ opacity, easing: "steps(1,end)" })),
    { duration: timing.blink, delay, pseudoElement });
}

const hex = (value: number, width = 4) => Math.floor(value).toString(16).toUpperCase().padStart(width, "0");
const wave = "..:|!:...:|!!|:...:|!:...:|!";

const primed = new WeakMap<Element, string>();
const visibleTracks = (stage: HTMLElement) =>
  [...stage.querySelectorAll(".rl-dossier-log span")].filter(el => el.getClientRects().length);

function consoleRecord(stage: HTMLElement) {
  const key = stage.parentElement!.querySelector<HTMLElement>("[data-rl-id]")?.dataset.rlId || location.pathname;
  const signature = hex(randomRange(key)([0, 2 ** 32]), 8);
  const id = key.toUpperCase().replace(/[^A-Z0-9.-]/g, "").slice(0, 9) || signature;
  const crc = `CRC <${signature.slice(0, 4)}:${signature.slice(4)}>`;
  const target = `TARGET // FILE ${id}`;
  const lock = "======================= LOCK";
  return { id, crc, target, lock };
}

function seek(roll: RackRoll, elapsed: number, { id, target, lock }: ReturnType<typeof consoleRecord>) {
  const locked = elapsed >= roll.duration;
  const p = locked ? 1 : roll.position(elapsed / roll.duration);
  const offset = Math.floor(p * 112) % wave.length;
  const shuttle = ".".repeat(Math.floor(p * 10)) + "##";
  const buffer = "|".repeat(Math.floor(p * 12)).padEnd(12, ".");
  const percent = String(Math.floor(p * 100)).padStart(3, "0");
  return [
    ["ARCHIVE BUS // OPTICAL SEEK", `SECTOR 0X${hex(p * 65535)} -> 0XFFFF`, target,
      locked ? "RECORD ADDRESS // LOCKED" : "RECORD ADDRESS // SCANNING", "--+----+----+----+----+----+",
      locked ? lock : (wave + wave).slice(offset, offset + 28),
      locked ? "SEEK  [############]    LOCK" : `SEEK  [${shuttle.padEnd(12, ".")}]    SCAN`],
    [locked ? `> STREAM LOCKED // ${id}` : "> UNMOUNT PRIOR STREAM // OK",
      `> SEEK ${id} --VERIFY`, `STREAM [${buffer}]  ${percent}%`, "ALLOCATING RENDER BUFFER..."],
  ];
}

function telemetry(track: Element, lines: string[]) {
  track.classList.add("rl-dossier-telemetry");
  const text = lines.join("\n");
  if (track.textContent !== text) track.textContent = text;
}

function restoreTrack(track: Element, text: string) {
  track.classList.remove("rl-dossier-telemetry");
  track.textContent = text;
}

export function primeSwitchConsole(next: HTMLElement, roll: RackRoll) {
  const stage = next.querySelector<HTMLElement>(".rl-dossier-stage")!;
  const tracks = visibleTracks(stage);
  const lines = seek(roll, Number(roll.clock.currentTime), consoleRecord(stage));
  tracks.forEach((track, i) => {
    primed.set(track, track.textContent!);
    telemetry(track, lines[i]);
  });
  return () => {
    for (const track of tracks) {
      const text = primed.get(track);
      if (text !== undefined) restoreTrack(track, text);
      primed.delete(track);
    }
  };
}

export function switchConsole(stage: HTMLElement, roll: RackRoll, remaining: number,
  [start, length]: Cue, pulses: Animation[], effects: Animation[]) {
  const tracks = visibleTracks(stage);
  stage.querySelectorAll(".rl-dossier-terminal b").forEach((bar, i) => {
    if (bar.getClientRects().length) effects.push(blink(bar, .25, undefined, i * switchTiming.stagger));
  });
  if (!tracks.length) return;
  const original = tracks.map(track => {
    const text = primed.get(track) ?? track.textContent!;
    primed.delete(track);
    return text;
  });
  const archive = original.map(text => text.split("\n"));
  const record = consoleRecord(stage);
  const { id, target, lock, crc } = record;
  const end = start + length;
  const duration = end + switchTiming.hold;
  const delays = pulses.map(a => a.effect!.getTiming().delay!);
  const total = duration + switchTiming.print;
  const clock = stage.animate([], { duration: total });
  effects.push(clock);

  function verify(t: number) {
    const count = delays.filter(delay => t >= delay).length;
    const slots = "#".repeat(count).padEnd(12, ".").match(/.{4}/g)!.join(" ");
    const total = String(count).padStart(2, "0") + "/12";
    const status = t >= end ? "PASS [OK]" : "VERIFYING";
    return [
      ["ARCHIVE BUS // STREAM LOCKED", target, "OPTICAL RACK // 12-SLOT SYNC", lock,
        "BLOCK CHECKSUM // CRC32", `SLEEVE  ${slots} ${total}`, `${crc} // ${status}`],
      [`> STREAM LOCKED // ${id}`, "> VERIFY --SLEEVES", `OPTICAL RACK // ${total}${t >= end ? " [OK]" : ""}`, status],
    ];
  }

  const finalLines = verify(end);
  const steps = tracks.map(() => 0);
  let frame: number;
  function draw() {
    const t = Number(clock.currentTime);
    if (t < duration) {
      const lines = t < start ? seek(roll, roll.duration - remaining + t, record) : verify(t);
      tracks.forEach((track, i) => {
        steps[i] = 0;
        telemetry(track, lines[i]);
      });
    } else {
      tracks.forEach((track, i) => {
        const rows = archive[i].length;
        const step = Math.min(rows, 1 + Math.floor((t - duration) / switchTiming.print * rows));
        if (steps[i] === step) return;
        steps[i] = step;
        if (step === rows) return restoreTrack(track, original[i]);
        track.classList.remove("rl-dossier-telemetry");
        let code = track.querySelector<HTMLElement>("code.rl-dossier-telemetry");
        if (!code) {
          code = document.createElement("code");
          code.className = "rl-dossier-telemetry";
          track.replaceChildren(code, "");
        }
        code.textContent = finalLines[i].slice(step).join("\n");
        (code.nextSibling as Text).data = "\n" + archive[i].slice(0, step).join("\n");
      });
    }
    frame = requestAnimationFrame(draw);
  }
  function restore() {
    cancelAnimationFrame(frame);
    tracks.forEach((track, i) => restoreTrack(track, original[i]));
  }
  draw();
  clock.finished.then(restore, restore);
  return restore;
}

export function liveConsole(post: HTMLElement, signal: AbortSignal) {
  const random = randomRange(location.pathname + "/console");
  const tracks = [...post.querySelectorAll<HTMLElement>(".rl-dossier-log span")];
  const bars = [...post.querySelectorAll(".rl-dossier-terminal b")];
  const marks = [post.querySelector(".rl-dossier-terminal")!, post.querySelector(".rl-dossier-label")!];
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
