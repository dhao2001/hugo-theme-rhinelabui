import type { Archive } from "./archive";
import type { Settings } from "./settings";
import { announce } from "./settings";
import type { PageContext, PageFeature } from "./lifecycle";

export class Reader implements PageFeature {
  readonly name = "reader";
  match() { return true; }
  constructor(private settings: Settings, private archive: Archive) {}
  mount({ root, signal }: PageContext) {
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
        try {
          if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
          else {
            const field = document.createElement("textarea"); field.value = text; field.style.cssText = "position:fixed;opacity:0";
            document.body.append(field); field.select();
            const copied = document.execCommand("copy"); field.remove(); button.focus();
            if (!copied) throw new Error("Copy denied");
          }
          if (signal.aborted) return;
          const message = this.settings.config.i18n.copied ?? "COPIED";
          status.textContent = message; button.textContent = message;
          setTimeout(() => { if (button.isConnected) button.textContent = copy; }, 1600);
        } catch {
          if (signal.aborted) return;
          status.textContent = this.settings.config.i18n.copyError ?? "Copy unavailable. Select the code to copy it.";
          announce(status.textContent);
        }
      }, { signal });
      figure.append(button, status);
    });
    const links = [...root.querySelectorAll<HTMLAnchorElement>(".rl-toc a[href*='#']")];
    const headings = links.map(link => {
      try { return document.getElementById(decodeURIComponent(new URL(link.href).hash.slice(1))); } catch { return null; }
    }).filter((heading): heading is HTMLElement => !!heading);
    if (!headings.length || !("IntersectionObserver" in window)) return;
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      if (signal.aborted) return;
      entries.forEach(entry => { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); });
      const active = headings.find(heading => visible.has(heading)) ?? [...headings].reverse().find(heading => heading.getBoundingClientRect().top < innerHeight * .3) ?? headings[0];
      links.forEach(link => {
        const matches = new URL(link.href).hash === `#${encodeURIComponent(active.id)}` || new URL(link.href).hash === `#${active.id}`;
        link.classList.toggle("rl-active", matches);
        if (matches) link.setAttribute("aria-current", "location"); else link.removeAttribute("aria-current");
      });
    }, { rootMargin: "-10% 0px -65% 0px", threshold: 0 });
    headings.forEach(heading => observer.observe(heading));
    return () => observer.disconnect();
  }
}
