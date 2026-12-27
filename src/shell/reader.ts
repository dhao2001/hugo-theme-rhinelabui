import { pad } from "../shared/math";
import { dossierReadout } from "./dossier";
import type { Archive } from "./archive";
import type { Settings } from "./settings";
import { announce } from "./settings";
import type { PageContext, PageFeature } from "./lifecycle";

async function copyText(text: string, signal: AbortSignal) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Try the selection API when permission is denied. */ }
  if (signal.aborted) return false;
  const active = document.activeElement;
  const selection = getSelection();
  const ranges = selection && Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;inset:0;opacity:0";
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    selection?.removeAllRanges();
    ranges?.forEach(range => selection?.addRange(range));
  }
}

function bindShare(host: Element, signal: AbortSignal, settings: Settings) {
  const share = host.querySelector<HTMLButtonElement>('[data-rl-action="share"]');
  if (!share) return;
  const strings = settings.config.i18n;
  const label = share.querySelector("[data-share-label]")!;
  const initialLabel = label.textContent;
  const subtitle = share.querySelector("[data-share-subtitle]");
  const initialSubtitle = subtitle?.textContent ?? "";
  const caption = host.classList.contains("rl-caption");
  const status = host.querySelector('[role="status"]')!;
  const manual = host.querySelector<HTMLElement>(".rl-share-manual")!;
  function resetFeedback() {
    label.removeAttribute("data-copy-error");
    label.textContent = initialLabel;
    if (subtitle) subtitle.textContent = initialSubtitle;
    status.textContent = "";
  }
  let timer = 0, revision = 0;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  share.addEventListener("click", async () => {
    const request = ++revision;
    clearTimeout(timer);
    manual.hidden = true;
    resetFeedback();
    const url = new URL(share.getAttribute("data-url")!, location.href);
    url.search = "";
    url.hash = "";
    const copied = await copyText(url.href, signal);
    if (signal.aborted || request !== revision) return;
    if (!copied) {
      manual.hidden = false;
      const input = manual.querySelector("input")!;
      input.value = url.href;
      input.focus({ preventScroll: true });
      input.select();
    }
    const message = copied ? strings.copied : strings.copyError;
    status.textContent = copied ? message : strings.manualShare;
    label.toggleAttribute("data-copy-error", !copied);
    label.textContent = caption ? message.toUpperCase() : copied ? "COPIED" : "COPY ERROR";
    if (subtitle) subtitle.textContent = message;
    timer = window.setTimeout(resetFeedback, 1600);
  }, { signal });
}

function articleActions({ root, signal }: PageContext, settings: Settings) {
  root.querySelectorAll("[data-rl-share-host]").forEach(host => bindShare(host, signal, settings));
  root.querySelector<HTMLAnchorElement>('[data-rl-action="top"]')?.addEventListener("click", event => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.replaceState(history.state, "", location.pathname + location.search);
    document.getElementById("rl-main")?.focus({ preventScroll: true });
    scrollTo({ top: 0, behavior: settings.reduced ? "instant" : "smooth" });
  }, { signal });
}

export class Reader implements PageFeature {
  readonly name = "reader";
  match() { return true; }
  constructor(private settings: Settings, private archive: Archive) {}
  mount(context: PageContext) {
    const { root, signal } = context;
    articleActions(context, this.settings);
    this.archive.refreshSaved();
    signal.addEventListener("abort", () => root.querySelectorAll("video").forEach(video => video.pause()), { once: true });
    root.querySelectorAll<HTMLElement>("figure.rl-code").forEach(figure => {
      if (figure.dataset.copy === "false" || figure.querySelector(".rl-copy")) return;
      const button = document.createElement("button"); button.type = "button"; button.className = "rl-copy";
      const copy = this.settings.config.i18n.copy ?? "COPY";
      button.textContent = copy; button.setAttribute("aria-label", copy);
      const status = document.createElement("span"); status.className = "rl-sr-only"; status.setAttribute("aria-live", "polite");
      button.addEventListener("click", async () => {
        // With line numbers in a table the first <code> is the number column; inline numbers sit beside each `.cl`.
        const code = figure.querySelector("code[data-lang]") ?? figure.querySelector("code");
        const lines = code?.querySelectorAll(".cl");
        const text = lines?.length ? [...lines].map(line => line.textContent).join("") : code?.textContent ?? "";
        const copied = await copyText(text, signal);
        if (signal.aborted) return;
        if (copied) {
          const message = this.settings.config.i18n.copied ?? "COPIED";
          status.textContent = message; button.textContent = message;
          setTimeout(() => { if (button.isConnected) button.textContent = copy; }, 1600);
        } else {
          status.textContent = this.settings.config.i18n.copyError ?? "Copy unavailable. Select the code to copy it.";
          announce(status.textContent);
        }
      }, { signal });
      figure.append(button, status);
    });
    const reader = root.querySelector<HTMLElement>(".rl-reader");
    if (reader) return trackReading(reader, signal, this.settings);
  }
}

function mountDock(nav: HTMLElement, links: HTMLAnchorElement[], signal: AbortSignal, settings: Settings, schedule: () => void) {
  const desktop = matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)");
  const inline = nav.closest(".rl-toc")!;
  const fold = nav.closest("details")!;
  const actions = nav.closest(".rl-reader")!.querySelector(".rl-reader-actions");
  const title = nav.getAttribute("aria-label")!;
  const dock = document.createElement("aside");
  dock.className = "rl-toc-dock";
  dock.innerHTML = `
    <button type="button" class="rl-toc-rail"></button>
    <button type="button" class="rl-toc-trigger"><span><b></b> / ${pad(links.length)}</span></button>
    <div class="rl-toc-drawer" id="rl-toc-drawer">
      <header><span class="rl-toc-title"></span><span class="rl-toc-progress"></span>
        <button type="button" class="rl-toc-close">×</button>
      </header>
    </div>`;
  const rail = dock.querySelector<HTMLButtonElement>(".rl-toc-rail")!;
  rail.style.setProperty("--ticks", String(links.length));
  const trigger = dock.querySelector<HTMLButtonElement>(".rl-toc-trigger")!;
  const triggerCount = trigger.querySelector("b")!;
  const close = dock.querySelector<HTMLButtonElement>(".rl-toc-close")!;
  const progress = dock.querySelector(".rl-toc-progress")!;
  dock.querySelector(".rl-toc-title")!.textContent = title;
  close.setAttribute("aria-label", settings.config.i18n.close);
  for (const button of [rail, trigger]) {
    button.setAttribute("aria-label", title);
    button.setAttribute("aria-controls", "rl-toc-drawer");
    button.setAttribute("aria-expanded", "false");
  }
  const list = document.createElement("nav");
  list.setAttribute("aria-label", title);
  list.append(nav.firstElementChild!.cloneNode(true));
  dock.querySelector(".rl-toc-drawer")!.append(list);
  const sourceLinks = [...nav.querySelectorAll<HTMLAnchorElement>("a[href*='#']")];
  const copyLinks = [...list.querySelectorAll<HTMLAnchorElement>("a[href*='#']")];
  const copies = new Map(sourceLinks.map((a, i) => [a, copyLinks[i]]));
  const items = links.map((link, i) => {
    const tick = document.createElement("span");
    tick.dataset.index = pad(i + 1);
    tick.style.setProperty("--i", String(Math.min(i, 16)));
    tick.toggleAttribute("data-nested", link.matches("li li > a"));
    rail.append(tick);
    return { tick, links: [link, copies.get(link)!] };
  });
  document.getElementById("rl-main")!.append(dock);

  let active = -1, timer = 0, suppressed = false;
  const opened = () => dock.hasAttribute("data-open");
  function reveal() {
    if (active < 0 || !opened()) return;
    const box = items[active].links[1].getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    list.scrollTop += box.top < bounds.top ? box.top - bounds.top : Math.max(0, box.bottom - bounds.bottom);
  }
  function setOpen(open: boolean) {
    clearTimeout(timer);
    if (opened() === open) return;
    dock.toggleAttribute("data-open", open);
    for (const button of [rail, trigger]) button.setAttribute("aria-expanded", String(open));
    if (open) reveal();
    schedule();
  }
  function enter() {
    if (desktop.matches && !suppressed) setOpen(true);
  }
  function leave() {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!dock.matches(":hover, :focus-within")) setOpen(false);
    }, 80);
  }
  dock.addEventListener("pointerenter", enter, { signal });
  dock.addEventListener("pointermove", () => {
    if (suppressed) { suppressed = false; enter(); }
  }, { signal });
  dock.addEventListener("pointerleave", event => {
    suppressed = false;
    if (desktop.matches) {
      if (event.pointerType === "mouse" && dock.contains(document.activeElement)) {
        (document.activeElement as HTMLElement).blur();
      }
      leave();
    }
  }, { signal });
  dock.addEventListener("focusin", enter, { signal });
  dock.addEventListener("focusout", () => { if (desktop.matches) leave(); }, { signal });
  trigger.addEventListener("click", () => setOpen(!opened()), { signal });
  close.addEventListener("click", () => setOpen(false), { signal });
  document.addEventListener("click", event => {
    const target = event.target as Element;
    if (opened() && (!dock.contains(target) || (!desktop.matches && target.closest("a")))) setOpen(false);
  }, { signal });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !opened()) return;
    event.preventDefault();
    suppressed = dock.matches(":hover");
    dock.querySelector<HTMLElement>(":focus")?.blur();
    setOpen(false);
  }, { capture: true, signal });
  desktop.addEventListener("change", () => setOpen(false), { signal });
  fold.addEventListener("toggle", schedule, { signal });
  signal.addEventListener("abort", () => { clearTimeout(timer); dock.remove(); }, { once: true });

  return (line: number, index: number) => {
    const hidden = !fold.open || inline.getBoundingClientRect().bottom <= line + 8;
    const bar = !desktop.matches && !opened() && actions?.getBoundingClientRect();
    const collision = bar && bar.top < innerHeight - 24 && bar.bottom > innerHeight - 140;
    const visible = (hidden && !collision) || (desktop.matches && opened());
    if (!visible && opened()) setOpen(false);
    dock.toggleAttribute("data-visible", visible);
    if (index === active) return;
    for (const i of [active, index]) {
      if (i < 0) continue;
      items[i].tick.toggleAttribute("data-active", i === index);
      for (const link of items[i].links) {
        link.classList.toggle("rl-active", i === index);
        if (i === index) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
    }
    active = index;
    progress.textContent = pad(index + 1) + " / " + pad(items.length);
    triggerCount.textContent = pad(index + 1);
    reveal();
  };
}

// First heading below the reading line. Only probe O(log n) boxes per scroll frame.
function nextHeading(headings: HTMLElement[], line: number) {
  let low = 0, high = headings.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (headings[mid].getBoundingClientRect().top <= line) low = mid + 1;
    else high = mid;
  }
  return low;
}

// First prose block whose bottom crosses the reading line.
function firstBlockAt(blocks: HTMLElement[], line: number) {
  let low = 0, high = blocks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (blocks[mid].getBoundingClientRect().bottom <= line) low = mid + 1;
    else high = mid;
  }
  return blocks[low];
}

function trackReading(reader: HTMLElement, signal: AbortSignal, settings: Settings) {
  document.querySelector(".rl-toc-dock")?.remove();
  const nav = reader.querySelector<HTMLElement>("[data-rl-toc]");
  const links = new Map<HTMLElement, HTMLAnchorElement>();
  for (const link of nav?.querySelectorAll<HTMLAnchorElement>("a[href*='#']") ?? []) {
    try {
      const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
      if (target) links.set(target, link);
    } catch { /* Ignore malformed fragments. */ }
  }
  const anchors = [...reader.querySelectorAll<HTMLElement>(".rl-reader-head h1,.rl-prose :is(h1,h2,h3,h4,h5,h6)")];
  const headings = anchors.filter(heading => links.has(heading));
  const blocks = [...reader.querySelectorAll<HTMLElement>(".rl-prose > *")];
  const dossier = reader.closest<HTMLElement>(".rl-post--dossier");
  const readout = dossier && dossierReadout(dossier, settings, signal);

  let anchor: HTMLElement | undefined;
  let offset = 0, width = innerWidth, frame = 0;
  const stage = document.querySelector<HTMLElement>("#rl-scene");
  const slot = document.querySelector(".rl-stage-slot");
  let mode = "", distance = 1, line = 0, dirty = true;
  const update = () => {
    frame = 0;
    // ResizeObserver runs after RAF. Publish the new header height before
    // measuring the reflow, so its later notification cannot shift the anchor.
    if (width !== innerWidth) {
      const header = document.getElementById("rl-hud-top");
      if (header) document.documentElement.style.setProperty("--rl-header-height", `${header.getBoundingClientRect().height}px`);
    }
    const previousMode = mode;
    let clearStageAlpha = false;
    if (dirty || width !== innerWidth) {
      dirty = false;
      line = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      mode = getComputedStyle(reader).getPropertyValue("--rl-showcase-stacked").trim();
      if (mode === "1") {
        const transform = getComputedStyle(reader.closest("#rl-swap")!).transform;
        const shift = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
        distance = Math.max(1, reader.getBoundingClientRect().top + scrollY - shift - line);
      } else clearStageAlpha = true;
    }
    // A width change can rewrap the whole article and add/remove the showcase.
    // Keep the last visible heading at its old offset relative to the HUD.
    if ((width !== innerWidth || previousMode !== mode) && anchor?.isConnected) {
      const top = Math.min(line + offset, Math.max(line, innerHeight - 100));
      scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: "instant" });
    }
    width = innerWidth;
    const current = Math.max(0, nextHeading(headings, line + 1) - 1);
    let nextAlpha: string | undefined;
    if (stage && mode === "1") {
      const t = Math.max(0, Math.min(1, (scrollY / distance - .08) / .92));
      nextAlpha = String(settings.reduced ? Number(t < 1) : 1 - t * t * (3 - 2 * t));
    }
    let nextAnchor: HTMLElement | undefined;
    let nextOffset = offset;
    if (scrollY && reader.dataset.rlLayout) {
      const index = nextHeading(anchors, line + 1);
      const previous = anchors[index - 1];
      nextAnchor = previous && previous.getBoundingClientRect().bottom >= line ? previous : anchors[index];
      if (!nextAnchor || nextAnchor.getBoundingClientRect().top > innerHeight - 48) {
        nextAnchor = firstBlockAt(blocks, line + 8);
      }
      if (nextAnchor) nextOffset = nextAnchor.getBoundingClientRect().top - line;
    }
    // Writes happen after all layout reads above.
    if (clearStageAlpha) stage?.style.removeProperty("--rl-stage-alpha");
    else if (stage && nextAlpha !== undefined && stage.style.getPropertyValue("--rl-stage-alpha") !== nextAlpha) {
      stage.style.setProperty("--rl-stage-alpha", nextAlpha);
    }
    updateDock?.(line, current);
    readout?.(current, headings.length);
    anchor = nextAnchor;
    if (anchor) offset = nextOffset;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const updateDock = nav && headings.length
    ? mountDock(nav, headings.map(h => links.get(h)!), signal, settings, schedule) : undefined;
  addEventListener("scroll", schedule, { passive: true, signal });
  const reflow = () => { dirty = true; schedule(); };
  addEventListener("resize", reflow, { signal });
  const observer = new ResizeObserver(reflow);
  if (slot) observer.observe(slot);
  observer.observe(document.getElementById("rl-hud-top")!);
  observer.observe(reader);
  schedule();
  return () => { cancelAnimationFrame(frame); observer.disconnect(); stage?.style.removeProperty("--rl-stage-alpha"); };
}
