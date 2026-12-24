import type { Config } from "./settings";

type Framing = "home" | "landscape" | "portrait";

export class Poster {
  private amount = 0;
  private baseDark = false;
  private overlay?: HTMLImageElement;

  constructor(config: Config) {
    let base = document.querySelector<HTMLImageElement>("#rl-poster");
    if (!base) return;
    const html = document.documentElement;
    const portrait = matchMedia("(orientation: portrait)");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const urls = config.posterURL;
    const sources = (key: Framing) => key === "home" ? urls.home : urls.post[key];
    this.baseDark = !!base.dataset.framing && base.getAttribute("src") === sources(base.dataset.framing as Framing).dark.src;

    const load = async (key: Framing, dark: boolean) => {
      const source = sources(key)[dark ? "dark" : "light"];
      const image = new Image();
      image.className = "rl-poster";
      image.dataset.framing = key;
      image.alt = "";
      image.setAttribute("aria-hidden", "true");
      image.sizes = "100vw";
      image.srcset = source.srcset;
      image.src = source.src;
      await image.decode();
      return image;
    };

    let requested = "";
    let fade: Animation | undefined;
    const refresh = async () => {
      if (!base) return;
      const instant = reduced.matches || html.dataset.rlMotion === "reduced";
      if (instant) fade?.finish();
      const live = html.classList.contains("rl-live");
      const scenePending = html.classList.contains("rl-scene-pending");
      const key = html.dataset.rlKind === "post" && scenePending
        ? (portrait.matches ? "portrait" : "landscape") : "home";
      const pending = scenePending &&
        (config.liveBackground !== "home" || ["home", "post"].includes(html.dataset.rlKind!));
      const target = live || html.hasAttribute("data-rl-dossier") ? "hidden" : key + (pending ? "-pending" : "");
      if (requested === target) return;
      requested = target;
      if (target === "hidden") return;

      if (base.dataset.framing !== key) {
        // After scene failure the paper hides the stage. Retire the disk
        // before a quick return home can expose it during decode or fade.
        const fallback = html.dataset.rlKind === "post" && !scenePending;
        if (fallback) {
          fade?.finish();
          base.hidden = true;
        }
        const dark = html.dataset.rlTheme === "dark";
        const next = await load(key, dark).catch(() => null);
        if (!next || requested !== target) return;
        const old = base;
        const alternate = this.overlay;
        this.overlay = undefined;
        old.removeAttribute("id");
        next.id = "rl-poster";
        (alternate ?? old).after(next);
        base = next;
        this.baseDark = dark;
        if (!instant && !fallback && old.dataset.framing) {
          fade = next.animate({ opacity: [0, 1] }, { duration: 420, easing: "ease-in-out" });
          await fade.finished;
        }
        old.remove();
        alternate?.remove();
      }
      // Keep both theme URLs fixed through reversals. Avoid a second download
      // when the canvas is about to replace the initial poster.
      if (pending || requested !== target || this.overlay) return;
      const image = await load(key, !this.baseDark).catch(() => null);
      if (!image || requested !== target || this.overlay) return;
      image.classList.add("rl-poster-overlay");
      this.overlay = image;
      this.render(this.amount);
      base.after(image);
    };
    const observer = new MutationObserver(refresh);
    observer.observe(html, { attributes: true, attributeFilter: ["class", "data-rl-kind", "data-rl-dossier", "data-rl-motion"] });
    portrait.addEventListener("change", refresh);
    reduced.addEventListener("change", refresh);
    requestAnimationFrame(() => requestAnimationFrame(refresh));
  }

  render(amount: number) {
    this.amount = amount;
    if (this.overlay) this.overlay.style.opacity = String(this.baseDark ? 1 - amount : amount);
  }
}
