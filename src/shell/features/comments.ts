import type { PageFeature } from "../lifecycle";
import { resources } from "../resources";

const selector = '[data-rl-comments="giscus"]';
let update: (() => void) | undefined;

export const comments: PageFeature = {
  name: "comments",
  match: ctx => !!ctx.root.querySelector(selector),
  onThemeChange: () => update?.(),
  mount(ctx) {
    const section = ctx.root.querySelector<HTMLElement>(selector)!;
    const host = section.querySelector<HTMLElement>(".giscus")!;
    const config = JSON.parse(section.dataset.rlGiscus!);
    const origin = new URL(config.script, document.baseURI).origin;
    let observer: IntersectionObserver | undefined;
    let script: HTMLScriptElement | undefined;
    function load() {
      if (ctx.signal.aborted || !host.isConnected || script) return;
      observer?.disconnect();
      script = resources.mountScript(host, config.script, {
        ...config.attributes, theme: config[ctx.theme],
      });
    }
    update = () => {
      const theme = config[ctx.theme];
      if (script) script.dataset.theme = theme;
      host.querySelector("iframe")?.contentWindow?.postMessage({ giscus: { setConfig: { theme } } }, origin);
    };
    if (config.lazy && "IntersectionObserver" in window) {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) load();
      }, { rootMargin: "250px" });
      observer.observe(section);
    } else load();
    return () => {
      observer?.disconnect();
      update = undefined;
      host.replaceChildren();
    };
  },
};
