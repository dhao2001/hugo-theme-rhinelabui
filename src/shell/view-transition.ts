import { phoneQuery as phone } from "./scrollbar";

export class ViewTransition {
  private timer?: number;
  private rows: HTMLElement[] = [];
  private phoneScroll = 0;
  private lastFlags = "";

  constructor() {
    this.lastFlags = this.flags();
    new MutationObserver(() => {
      const next = this.flags();
      if (next === this.lastFlags) return;
      this.lastFlags = next;
      if (document.documentElement.classList.contains("rl-booting")) this.finish();
      this.accessibility();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }

  private flags() {
    const { classList } = document.documentElement;
    return ["rl-booting", "rl-listview", "rl-live", "rl-lite"].map(c => classList.contains(c) ? "1" : "0").join("");
  }

  change(listView: boolean, animate: boolean) {
    const html = document.documentElement;
    const wasList = html.classList.contains("rl-listview");
    const list = document.querySelector<HTMLElement>(".rl-fallback");
    const canShowCards = html.matches(".rl-live,.rl-lite");
    const canAnimate = animate && wasList !== listView && canShowCards && !html.classList.contains("rl-booting");
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (canShowCards && phone.matches && wasList && !listView) this.phoneScroll = scrollY;
    if (canAnimate) {
      // Keep the outgoing phone list at exactly its former viewport position while
      // the target card layout takes ownership of document scrolling immediately.
      if (phone.matches && !listView && list) {
        const bounds = list.getBoundingClientRect();
        list.style.setProperty("--rl-view-list-top", `${bounds.top}px`);
        list.style.setProperty("--rl-view-list-height", `${bounds.height}px`);
      }
      html.dataset.rlViewChange = listView ? "list" : "card";
    } else this.finish();
    html.classList.toggle("rl-listview", listView);
    this.accessibility();
    if (canShowCards && phone.matches && listView && wasList !== listView) scrollTo({ top: this.phoneScroll, behavior: "instant" });
    if (!canAnimate) return;
    if (listView && list) {
      this.clearRows();
      const bounds = list.getBoundingClientRect();
      const top = Math.max(bounds.top, parseFloat(getComputedStyle(html).getPropertyValue("--rl-header-height")) || 0);
      const bottom = Math.min(bounds.bottom, innerHeight);
      const visible: HTMLElement[] = [];
      for (const row of list.querySelectorAll<HTMLElement>(".rl-group-head,a.rl-record")) {
        const rectangle = row.getBoundingClientRect();
        if (rectangle.bottom <= top || rectangle.top >= bottom) continue;
        visible.push(row);
        if (visible.length === 8) break;
      }
      for (const row of visible) {
        row.style.setProperty("--rl-view-row", String(this.rows.length));
        row.setAttribute("data-rl-view-row", "");
        this.rows.push(row);
      }
    }
    this.timer = window.setTimeout(() => this.finish(), 600);
  }

  private accessibility() {
    this.lastFlags = this.flags();
    const html = document.documentElement;
    const listVisible = html.classList.contains("rl-listview") || !html.matches(".rl-live,.rl-lite");
    for (const [selector, hidden] of [[".rl-archive-hud", listVisible], [".rl-fallback", !listVisible]] as const) {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) continue;
      if (hidden && element.contains(document.activeElement)) document.querySelector<HTMLElement>(".rl-list-toggle")?.focus({ preventScroll: true });
      element.inert = hidden;
      element.setAttribute("aria-hidden", String(hidden));
    }
  }

  private clearRows() {
    for (const row of this.rows) {
      row.removeAttribute("data-rl-view-row");
      row.style.removeProperty("--rl-view-row");
    }
    this.rows = [];
  }

  private finish() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    delete document.documentElement.dataset.rlViewChange;
    this.clearRows();
    const list = document.querySelector<HTMLElement>(".rl-fallback");
    list?.style.removeProperty("--rl-view-list-top");
    list?.style.removeProperty("--rl-view-list-height");
  }
}
