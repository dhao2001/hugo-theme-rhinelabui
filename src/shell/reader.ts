import type { Archive } from "./archive";
import type { Settings } from "./settings";
import { announce } from "./settings";

export class Reader {
  private observer?: IntersectionObserver;
  constructor(private settings: Settings, private archive: Archive) {
    document.addEventListener("rl:beforeswap", () => this.observer?.disconnect());
  }
  mount() {
    this.observer?.disconnect(); this.archive.refreshSaved();
    document.querySelectorAll<HTMLElement>("figure.rl-code").forEach(figure => {
      if (figure.querySelector(".rl-copy")) return;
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
          const message = this.settings.config.i18n.copied ?? "COPIED";
          status.textContent = message; button.textContent = message;
          setTimeout(() => { if (button.isConnected) button.textContent = copy; }, 1600);
        } catch { status.textContent = this.settings.config.i18n.copyError ?? "Copy unavailable. Select the code to copy it."; announce(status.textContent); }
      });
      figure.append(button, status);
    });
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".rl-toc a[href*='#']")];
    const headings = links.map(link => {
      try { return document.getElementById(decodeURIComponent(new URL(link.href).hash.slice(1))); } catch { return null; }
    }).filter((heading): heading is HTMLElement => !!heading);
    if (!headings.length || !("IntersectionObserver" in window)) return;
    const visible = new Set<Element>();
    this.observer = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); });
      const active = headings.find(heading => visible.has(heading)) ?? [...headings].reverse().find(heading => heading.getBoundingClientRect().top < innerHeight * .3) ?? headings[0];
      links.forEach(link => {
        const matches = new URL(link.href).hash === `#${encodeURIComponent(active.id)}` || new URL(link.href).hash === `#${active.id}`;
        link.classList.toggle("rl-active", matches);
        if (matches) link.setAttribute("aria-current", "location"); else link.removeAttribute("aria-current");
      });
    }, { rootMargin: "-10% 0px -65% 0px", threshold: 0 });
    headings.forEach(heading => this.observer!.observe(heading));
  }
}
