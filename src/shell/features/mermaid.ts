import type { PageFeature } from "../lifecycle";
import { resources } from "../resources";
import { overlays } from "../overlays";

declare global {
  interface Window {
    mermaid: {
      initialize(options: object): void;
      render(id: string, source: string): Promise<{ svg: string }>;
    };
  }
}

const selector = '[data-rl-diagram="mermaid"]';
let serial = 0;
// Mermaid's configuration is global. Serialize initialization with each render.
let queue = Promise.resolve();
let redraw: (() => void) | undefined;

export const mermaid: PageFeature = {
  name: "mermaid",
  match: ctx => !!ctx.root.querySelector(selector),
  onThemeChange: () => redraw?.(),
  mount(ctx) {
    const { root, signal } = ctx;
    const diagrams = root.querySelectorAll<HTMLElement>(selector);
    const options = JSON.parse(diagrams[0].dataset.rlOptions!);
    const visible = new Set<HTMLElement>();
    let themeRevision = 0;
    let close: (() => void) | undefined;

    function zoom(button: HTMLButtonElement) {
      const dialog = document.createElement("dialog");
      dialog.className = "rl-diagram-viewer";
      const svg = button.querySelector("svg")!;
      dialog.append(svg);
      document.body.append(dialog);
      const release = overlays.push(() => close?.());
      close = () => {
        release();
        button.append(svg);
        dialog.close();
        dialog.remove();
        close = undefined;
      };
      dialog.onclick = close;
      dialog.oncancel = close;
      dialog.showModal();
    }

    function draw(figure: HTMLElement) {
      const theme = ctx.theme;
      // A rapid reversal can restore the same theme before this render finishes.
      const revision = themeRevision;
      const stale = () => signal.aborted || !figure.isConnected || revision !== themeRevision;
      queue = queue.then(async () => {
        if (stale()) return;
        await resources.loadScript(options.script, { integrity: options.integrity, crossOrigin: "anonymous" });
        if (stale()) return;
        window.mermaid.initialize({
          startOnLoad: false, suppressErrorRendering: true,
          theme: theme === "dark" ? options.darktheme : options.lighttheme,
          securityLevel: options.securitylevel,
          themeVariables: options.transparentbackground ? { background: "transparent" } : {},
        });
        const source = figure.querySelector("pre")!;
        const { svg } = await window.mermaid.render("rlGraph" + ++serial, source.textContent!);
        if (stale()) return;
        const button = figure.querySelector("button") ?? document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", source.textContent!);
        button.innerHTML = svg;
        button.onclick = () => zoom(button);
        source.hidden = true;
        figure.append(button);
      }).catch(() => { /* Preserve the source or last successful diagram. */ });
    }

    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || signal.aborted) continue;
        observer.unobserve(entry.target);
        visible.add(entry.target as HTMLElement);
        draw(entry.target as HTMLElement);
      }
    }, { rootMargin: "200px" });
    diagrams.forEach(figure => observer.observe(figure));
    redraw = () => { themeRevision++; close?.(); visible.forEach(draw); };
    return () => {
      observer.disconnect();
      close?.();
      redraw = undefined;
    };
  },
};
