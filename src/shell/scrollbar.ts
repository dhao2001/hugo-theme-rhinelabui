export const phoneQuery = matchMedia("(max-width:599px),(orientation:landscape) and (max-height:599px)");

export function currentScrollElement(): Element {
  const html = document.documentElement;
  if (!phoneQuery.matches && html.classList.contains("js") && html.dataset.rlKind === "home" &&
    (html.classList.contains("rl-listview") || !html.classList.contains("rl-live") && !html.classList.contains("rl-lite"))) {
    const list = document.querySelector<HTMLElement>(".rl-fallback");
    if (list) return list;
  }
  return document.scrollingElement ?? html;
}

export class Scrollbar {
  private root = document.createElement("div");
  private thumb = document.createElement("div");
  private target: Element = document.documentElement;
  private resizeObserver = new ResizeObserver(() => this.scheduleMeasure());
  private measureFrame = 0;
  private observed = new Set<Element>();
  private scrollFrame = 0;
  private maximum = 0;
  private travel = 0;
  private top = 0;
  private thumbPosition = 0;
  private drag?: { pointer: number; offset: number };

  constructor() {
    this.root.id = "rl-scrollbar";
    this.root.setAttribute("aria-hidden", "true");
    this.root.hidden = true;
    const track = document.createElement("div");
    track.className = "rl-scrollbar-track";
    this.thumb.className = "rl-scrollbar-thumb";
    track.append(this.thumb); this.root.append(track); document.body.append(this.root);
    document.documentElement.classList.add("rl-scrollbar");
    this.scheduleMeasure();
    phoneQuery.addEventListener("change", () => this.scheduleMeasure());
    addEventListener("resize", () => this.scheduleMeasure(), { passive: true });
    document.addEventListener("rl:navigate", () => this.scheduleMeasure());
    new MutationObserver(() => this.scheduleMeasure()).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-rl-kind"] });
    const swap = document.querySelector("#rl-main");
    if (swap) new MutationObserver(() => this.scheduleMeasure()).observe(swap, { childList: true, subtree: true });
    // Geometry is cached by measurement; scroll frames only update the thumb transform.
    document.addEventListener("scroll", event => {
      if (event.target !== this.target && !(event.target === document && this.target === document.scrollingElement)) return;
      if (!this.scrollFrame) this.scrollFrame = requestAnimationFrame(() => { this.scrollFrame = 0; this.paint(); });
    }, { capture: true, passive: true });
    this.root.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !event.isPrimary || !this.maximum) return;
      if (event.pointerType === "touch" && event.target !== this.thumb) return;
      event.preventDefault();
      if (event.target !== this.thumb) {
        this.target.scrollBy({ top: (event.clientY < this.top + this.thumbPosition ? -1 : 1) * this.target.clientHeight, behavior: "instant" });
        return;
      }
      this.drag = { pointer: event.pointerId, offset: event.clientY - this.top - this.thumbPosition };
      this.root.setPointerCapture(event.pointerId); this.root.classList.add("rl-dragging");
    });
    this.root.addEventListener("pointermove", event => {
      if (!this.drag || event.pointerId !== this.drag.pointer || !this.travel) return;
      this.target.scrollTo({ top: Math.max(0, Math.min(this.travel, event.clientY - this.top - this.drag.offset)) / this.travel * this.maximum, behavior: "instant" });
    });
    const finishDrag = (event: PointerEvent) => {
      if (this.drag?.pointer !== event.pointerId) return;
      this.drag = undefined;
      this.root.classList.remove("rl-dragging");
    };
    this.root.addEventListener("lostpointercapture", finishDrag);
    this.root.addEventListener("pointerup", event => {
      if (this.root.hasPointerCapture(event.pointerId)) this.root.releasePointerCapture(event.pointerId);
      finishDrag(event);
    });
    this.root.addEventListener("pointercancel", finishDrag);
    document.addEventListener("wheel", event => {
      const list = currentScrollElement();
      if (list === document.scrollingElement || !event.deltaY || event.ctrlKey || event.defaultPrevented || document.documentElement.matches(".rl-modal-open,.rl-booting")) return;
      const target = event.target;
      if (!(target instanceof Element) || list.contains(target) || target.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
      for (let node: Element | null = target; node && node !== document.body; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY) &&
          (event.deltaY < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight)) return;
      }
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? list.clientHeight : 1);
      list.scrollBy({ top: delta, behavior: "instant" });
    }, { passive: true });
    document.addEventListener("keydown", event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || document.documentElement.matches(".rl-modal-open,.rl-booting")) return;
      const list = currentScrollElement();
      if (list === document.scrollingElement || ![document.body, document.documentElement, document.querySelector("#rl-main"), list].includes(event.target as Element)) return;
      const steps: Record<string, number> = { ArrowUp: -40, ArrowDown: 40, PageUp: -list.clientHeight * .9, PageDown: list.clientHeight * .9, " ": list.clientHeight * .9 * (event.shiftKey ? -1 : 1), Home: -list.scrollHeight, End: list.scrollHeight };
      const delta = steps[event.key];
      if (delta === undefined || event.shiftKey && event.key !== " ") return;
      event.preventDefault(); list.scrollBy({ top: delta, behavior: "instant" });
    });
  }

  private scheduleMeasure() {
    if (this.measureFrame) return;
    this.measureFrame = requestAnimationFrame(() => { this.measureFrame = 0; this.measure(); });
  }

  private measure() {
    const target = currentScrollElement();
    if (target !== this.target && this.drag) this.root.releasePointerCapture(this.drag.pointer);
    this.target = target;
    const observed = new Set<Element>([this.target, ...(this.target === document.scrollingElement ? [document.body] : this.target.children)]);
    const header = document.querySelector("#rl-hud-top");
    const footer = document.querySelector("#rl-hud-bottom");
    if (header) observed.add(header);
    if (footer) observed.add(footer);
    for (const element of this.observed) if (!observed.has(element)) this.resizeObserver.unobserve(element);
    for (const element of observed) if (!this.observed.has(element)) this.resizeObserver.observe(element);
    this.observed = observed;
    const list = this.target !== document.scrollingElement;
    const bounds = list ? this.target.getBoundingClientRect() : null;
    this.top = bounds ? bounds.top : (header?.getBoundingClientRect().bottom ?? 0) + 8;
    const bottom = bounds ? bounds.bottom : (footer?.getBoundingClientRect().top ?? innerHeight) - 16;
    const height = Math.max(0, bottom - this.top);
    this.maximum = Math.max(0, this.target.scrollHeight - this.target.clientHeight);
    const thumbHeight = Math.min(height, Math.max(32, height * this.target.clientHeight / Math.max(1, this.target.scrollHeight)));
    this.travel = height - thumbHeight;
    this.root.hidden = this.maximum <= 1 || height <= 0;
    this.root.style.top = `${this.top}px`; this.root.style.height = `${height}px`;
    this.thumb.style.height = `${thumbHeight}px`;
    this.paint();
  }

  private paint() {
    this.thumbPosition = this.maximum ? Math.max(0, Math.min(1, this.target.scrollTop / this.maximum)) * this.travel : 0;
    this.thumb.style.transform = `translateY(${this.thumbPosition}px)`;
  }
}
