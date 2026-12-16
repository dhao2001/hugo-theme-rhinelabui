import type { Config } from "./settings";

// Keep both URLs fixed. Reversals, including those during decode, only change the blend.
export class Poster {
  private amount = 0;
  private readonly baseDark: boolean;
  private overlay?: HTMLImageElement;
  private revision = 0;

  constructor(config: Config) {
    const base = document.querySelector<HTMLImageElement>("#rl-poster");
    this.baseDark = base?.getAttribute("src") === config.posterURL.dark;
    if (!base) return;

    const html = document.documentElement;
    let active = false;
    const refresh = () => {
      // Pending also stays set on a cold non-home route with home-only 3D.
      const visible = !html.classList.contains("rl-live") &&
        (!html.classList.contains("rl-scene-pending") ||
          config.liveBackground === "home" && html.dataset.rlKind !== "home");
      if (visible === active) return;
      active = visible;
      const revision = ++this.revision;
      if (!visible) return;
      const image = new Image();
      image.className = "rl-poster rl-poster-overlay";
      image.alt = "";
      image.setAttribute("aria-hidden", "true");
      image.src = config.posterURL[this.baseDark ? "light" : "dark"];
      image.decode().then(() => {
        if (revision !== this.revision) return;
        observer.disconnect();
        this.overlay = image;
        this.render(this.amount);
        base.after(image);
      }, () => { /* Leave the original poster intact. */ });
    };
    const observer = new MutationObserver(refresh);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      observer.observe(html, { attributes: true, attributeFilter: ["class", "data-rl-kind"] });
      refresh();
    }));
  }

  render(amount: number) {
    this.amount = amount;
    if (this.overlay) this.overlay.style.opacity = String(this.baseDark ? 1 - amount : amount);
  }
}
