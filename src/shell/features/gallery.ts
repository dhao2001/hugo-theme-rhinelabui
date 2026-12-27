import type { PageFeature } from "../lifecycle";
import { resources } from "../resources";
import { overlays } from "../overlays";

interface Lightbox {
  init(): void;
  on(event: string, handler: () => void): void;
  loadAndOpen(index: number): void;
  pswp?: { close(): void };
  destroy(): void;
}

export const gallery: PageFeature = {
  name: "gallery",
  match: ctx => !!ctx.root.querySelector("[data-rl-lightbox]"),
  mount({ root, signal }) {
    const config = root.querySelector<HTMLElement>("[data-rl-gallery]")?.dataset.rlGallery;
    if (!config) return;
    const { style, lightbox, core, integrity } = JSON.parse(config);
    const links = [...root.querySelectorAll<HTMLAnchorElement>("[data-rl-lightbox]")];
    let box: Lightbox | undefined;
    let release: (() => void) | undefined;
    let busy = false;
    function unlock() {
      release?.();
      release = undefined;
    }
    links.forEach((link, index) => {
      link.addEventListener("click", async event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (busy || release) return;
        busy = true;
        try {
          const [module, pswp] = await Promise.all([
            resources.loadModule<{ default: new (options: object) => Lightbox }>(lightbox),
            resources.loadModule<{ default: unknown }>(core),
            resources.loadStyle(style, { integrity, crossOrigin: "anonymous" }),
          ]);
          if (signal.aborted || !link.isConnected) return;
          if (!box) {
            const dataSource = links.map(anchor => {
              const img = anchor.querySelector("img")!;
              return {
                src: anchor.href, alt: img.alt, element: anchor,
                width: Number(anchor.dataset.pswpWidth) || img.naturalWidth || img.width,
                height: Number(anchor.dataset.pswpHeight) || img.naturalHeight || img.height,
              };
            });
            box = new module.default({ dataSource, pswpModule: pswp.default });
            box.on("destroy", unlock);
            box.init();
          }
          release = overlays.push(() => box?.pswp?.close());
          box.loadAndOpen(index);
        } catch {
          unlock();
          if (!signal.aborted) location.assign(link.href);
        } finally {
          busy = false;
        }
      }, { signal });
    });
    return () => {
      unlock();
      box?.destroy();
    };
  },
};
