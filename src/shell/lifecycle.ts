import type { PageKind, ShellEventMap } from "../shared/contract";

export interface PageContext {
  root: HTMLElement;
  url: URL;
  kind: PageKind;
  theme: "dark" | "light";
  signal: AbortSignal;
  revision: number;
}

type Cleanup = () => void;

export interface PageFeature {
  name: string;
  match(ctx: PageContext): boolean;
  mount(ctx: PageContext): void | Cleanup | Promise<void | Cleanup>;
  onThemeChange?(theme: PageContext["theme"]): void;
}

export class PageLifecycle {
  private features = new Set<PageFeature>();
  private active = new Map<PageFeature, Cleanup | void>();
  private context?: PageContext;
  private controller?: AbortController;
  private revision = 0;

  constructor(getTheme: () => PageContext["theme"]) {
    document.addEventListener("rl:beforeswap", () => this.dispose());
    document.addEventListener("rl:navigate", event => {
      this.dispose();
      const root = document.querySelector<HTMLElement>("#rl-swap");
      if (!root) return;
      const { url, kind } = (event as ShellEventMap["rl:navigate"]).detail;
      this.controller = new AbortController();
      this.context = {
        root, url: new URL(url), kind, theme: getTheme(),
        signal: this.controller.signal, revision: ++this.revision,
      };
      for (const feature of [...this.features]) this.mount(feature, this.context);
    });
    document.addEventListener("rl:themechange", event => {
      if (!this.context) return;
      const { theme } = (event as ShellEventMap["rl:themechange"]).detail;
      this.context.theme = theme;
      for (const feature of this.active.keys()) {
        try { feature.onThemeChange?.(theme); }
        catch (error) { console.error(feature.name, error); }
      }
    });
  }

  registerFeature(feature: PageFeature) {
    if (this.features.has(feature)) return;
    this.features.add(feature);
    if (this.context) this.mount(feature, this.context);
  }

  private async mount(feature: PageFeature, ctx: PageContext) {
    try {
      if (!feature.match(ctx)) return;
      const initialTheme = ctx.theme;
      const result = feature.mount(ctx);
      const cleanup = typeof result === "function" || !result ? result : await result;
      if (ctx.signal.aborted) {
        cleanup?.();
        return;
      }
      this.active.set(feature, cleanup);
      if (ctx.theme !== initialTheme) feature.onThemeChange?.(ctx.theme);
    } catch (error) {
      if (!ctx.signal.aborted) console.error(feature.name, error);
    }
  }

  private dispose() {
    this.context = undefined;
    this.controller?.abort();
    this.controller = undefined;
    for (const [feature, cleanup] of this.active) {
      try { cleanup?.(); }
      catch (error) { console.error(feature.name, error); }
    }
    this.active.clear();
  }
}
