import { profileReadout } from "./profile";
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

// Keep the original anchors, including any inline math. Set up the strip
// before PJAX restores a fragment, and bind input in the reader lifecycle.
export function prepareToc(root: Element) {
  const nav = root.querySelector<HTMLElement>("[data-rl-toc]");
  const strip = nav?.firstElementChild;
  if (!nav || !strip || strip.classList.contains("rl-toc-strip")) return;
  strip.classList.add("rl-toc-strip");
  [...strip.children].forEach((item, i) => {
    const link = item.querySelector("a")!;
    const panel = item.querySelector<HTMLElement>(":scope > :is(ul,ol)");
    if (!panel) return;
    panel.id = "rl-toc-panel-" + i;
    panel.hidden = i !== 0;
    panel.className = "rl-toc-panel";
    link.setAttribute("aria-controls", panel.id);
    link.setAttribute("aria-expanded", String(!panel.hidden));
    nav.append(panel);
  });
}

function bindToc(reader: HTMLElement, signal: AbortSignal) {
  prepareToc(reader);
  const strip = reader.querySelector<HTMLElement>(".rl-toc-strip");
  if (!strip) return;
  const roots = [...strip.querySelectorAll<HTMLAnchorElement>("a")];
  if (!roots.length) return;
  let active = roots.find(link => link.hasAttribute("data-active")) ?? roots[0];
  active.setAttribute("data-active", "");
  const indicator = document.createElement("li");
  indicator.className = "rl-toc-indicator";
  indicator.setAttribute("aria-hidden", "true");
  strip.append(indicator);

  const edges = () => {
    strip.toggleAttribute("data-overflow-left", strip.scrollLeft > 1);
    strip.toggleAttribute("data-overflow-right", strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
  };
  const align = () => {
    edges();
    const stripRect = strip.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const left = activeRect.left - stripRect.left + strip.scrollLeft;
    indicator.style.width = `${activeRect.width}px`;
    indicator.style.transform = `translateX(${left}px)`;
  };
  const reveal = (link: Element) => {
    const bounds = strip.getBoundingClientRect();
    const box = link.getBoundingClientRect();
    strip.scrollLeft += box.left < bounds.left + 16 || box.width > bounds.width - 32 ? box.left - bounds.left - 16 :
      Math.max(0, box.right - bounds.right + 16);
  };
  const observer = new ResizeObserver(align);
  for (const element of [strip, ...roots]) observer.observe(element);
  const mutations = new MutationObserver(records => {
    if (records.some(record => record.target !== indicator)) align();
  });
  mutations.observe(strip, { subtree: true, childList: true, characterData: true });
  document.fonts?.ready.then(() => { if (!signal.aborted) align(); });
  align();
  // Paint the measured underline once before allowing animated tab changes.
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => indicator.setAttribute("data-ready", ""));
  });
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    mutations.disconnect();
    indicator.remove();
  }, { once: true });
  strip.addEventListener("scroll", edges, { signal });
  strip.addEventListener("wheel", event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) || strip.scrollWidth <= strip.clientWidth + 1) return;
    event.preventDefault();
    strip.scrollLeft += event.deltaY;
  }, { passive: false, signal });
  strip.addEventListener("click", event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    const target = (event.target as Element).closest("a");
    if (!target || target === active) return;
    const nav = strip.parentElement!;
    const height = nav.offsetHeight;
    active.removeAttribute("data-active");
    active = target;
    active.setAttribute("data-active", "");
    align();
    reveal(active);
    event.preventDefault();
    for (const root of roots) {
      const id = root.getAttribute("aria-controls");
      if (!id) continue;
      root.setAttribute("aria-expanded", String(root === target));
      document.getElementById(id)!.hidden = root !== target;
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches && document.documentElement.dataset.rlMotion !== "reduced") {
      const timing = { duration: 200, easing: "cubic-bezier(.22,1,.36,1)" };
      nav.getAnimations().forEach(animation => animation.cancel());
      nav.animate([{ height: height + "px" }, { height: nav.offsetHeight + "px" }], timing);
      nav.querySelector(".rl-toc-panel:not([hidden])")?.animate([
        { opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" },
      ], timing);
    }
  }, { signal });
  strip.addEventListener("keydown", event => {
    const current = roots.indexOf(event.target as HTMLAnchorElement);
    if (current < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: roots.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    roots[(next + roots.length) % roots.length].focus({ preventScroll: true });
  }, { signal });
  strip.addEventListener("focusin", event => reveal(event.target as Element), { signal });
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

function trackReading(reader: HTMLElement, signal: AbortSignal, settings: Settings) {
  bindToc(reader, signal);
  const links = new Map<HTMLElement, HTMLAnchorElement>();
  for (const link of reader.querySelectorAll<HTMLAnchorElement>(".rl-toc a[href*='#']")) {
    try {
      const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
      if (target) links.set(target, link);
    } catch { /* Ignore malformed fragments. */ }
  }
  const anchors = [...reader.querySelectorAll<HTMLElement>(".rl-reader-head h1,.rl-prose :is(h1,h2,h3,h4,h5,h6)")];
  const headings = anchors.filter(heading => links.has(heading));
  const profile = reader.closest<HTMLElement>(".rl-post--profile");
  const readout = profile && profileReadout(profile, settings, signal);
  let parent: Element | null = null;
  let active: HTMLAnchorElement | undefined;
  let anchor: HTMLElement | undefined;
  let offset = 0, width = innerWidth, frame = 0;
  const stage = document.querySelector<HTMLElement>("#rl-scene");
  const slot = document.querySelector(".rl-stage-slot");
  let mode = "", distance = 1, dirty = true;
  const update = () => {
    frame = 0;
    // ResizeObserver runs after RAF. Publish the new header height before
    // measuring the reflow, so its later notification cannot shift the anchor.
    if (width !== innerWidth) {
      const header = document.getElementById("rl-hud-top");
      if (header) document.documentElement.style.setProperty("--rl-header-height", `${header.getBoundingClientRect().height}px`);
    }
    const line = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const previousMode = mode;
    if (dirty || width !== innerWidth) {
      dirty = false;
      mode = getComputedStyle(reader).getPropertyValue("--rl-showcase-stacked").trim();
      if (mode === "1") {
        const transform = getComputedStyle(reader.closest("#rl-swap")!).transform;
        const shift = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
        distance = Math.max(1, reader.getBoundingClientRect().top + scrollY - shift - line);
      } else stage?.style.removeProperty("--rl-stage-alpha");
    }
    // A width change can rewrap the whole article and add/remove the showcase.
    // Keep the last visible heading at its old offset relative to the HUD.
    if ((width !== innerWidth || previousMode !== mode) && anchor?.isConnected) {
      const top = Math.min(line + offset, Math.max(line, innerHeight - 100));
      scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: "instant" });
    }
    if (stage && mode === "1") {
      const t = Math.max(0, Math.min(1, (scrollY / distance - .08) / .92));
      const alpha = String(settings.reduced ? Number(t < 1) : 1 - t * t * (3 - 2 * t));
      if (stage.style.getPropertyValue("--rl-stage-alpha") !== alpha) stage.style.setProperty("--rl-stage-alpha", alpha);
    }
    width = innerWidth;
    const next = nextHeading(headings, line + 1);
    const current = links.get(headings[Math.max(0, next - 1)]);
    if (active !== current) {
      active?.classList.remove("rl-active");
      active?.removeAttribute("aria-current");
      parent?.classList.remove("rl-current-group");
      const panel = current?.closest(".rl-toc-panel");
      parent = panel ? reader.querySelector(`[aria-controls="${panel.id}"]`) : null;
      parent?.classList.add("rl-current-group");
      active = current;
      active?.classList.add("rl-active");
      active?.setAttribute("aria-current", "location");
    }
    readout?.(Math.max(0, next - 1), headings.length);
    anchor = undefined;
    if (!scrollY || !reader.dataset.readingLayout) return;
    const index = nextHeading(anchors, line + 1);
    const previous = anchors[index - 1];
    anchor = previous?.getBoundingClientRect().bottom >= line ? previous : anchors[index];
    if (!anchor || anchor.getBoundingClientRect().top > innerHeight - 48) {
      const bounds = reader.getBoundingClientRect();
      anchor = document.elementFromPoint(bounds.left + bounds.width / 2, line + 8)
        ?.closest<HTMLElement>(".rl-prose > *") ?? undefined;
    }
    if (anchor) offset = anchor.getBoundingClientRect().top - line;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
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
