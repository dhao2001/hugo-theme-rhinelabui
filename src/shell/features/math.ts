import type { PageFeature } from "../lifecycle";
import { resources } from "../resources";

declare global {
  interface Window { renderMathInElement?: (element: Element, options: object) => void }
}

export const math: PageFeature = {
  name: "math",
  match: ctx => !!ctx.root.querySelector('[data-rl-math="katex"]'),
  async mount({ root, signal }) {
    const article = root.querySelector<HTMLElement>("[data-rl-katex]")!;
    const { style, script, autoRender, integrity } = JSON.parse(article.dataset.rlKatex!);
    try {
      await resources.loadStyle(style);
      if (signal.aborted) return;
      await resources.loadScript(script, { integrity, crossOrigin: "anonymous" });
      if (signal.aborted) return;
      await resources.loadScript(autoRender);
      if (signal.aborted || !root.isConnected) return;
      const targets = article.dataset.rlMathToc === "true" ? ".rl-prose, .rl-toc, .rl-toc-dock" : ".rl-prose";
      for (const target of article.closest("#rl-main")!.querySelectorAll(targets)) {
        window.renderMathInElement?.(target, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "\\[", right: "\\]", display: true },
            { left: "\\(", right: "\\)", display: false },
          ],
          ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
          throwOnError: false,
        });
      }
    } catch { /* Keep the original TeX readable offline. */ }
  },
};
