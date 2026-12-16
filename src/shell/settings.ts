import type { VisitAssets, PageKind, AntialiasPreference, FrameRateCap, QualityPreference, TransmissionPreference } from "../shared/contract";
import { reducedMotion } from "../shared/boot-policy";
import { ViewTransition } from "./view-transition";
import { ThemeTween } from "./theme-tween";
import { Palette } from "./palette";
import { Poster } from "./poster";
import { compactScreen } from "./device";

export const antialiasChoices: AntialiasPreference[] = ["auto", "4x", "2x", "smaa", "off"];

export interface Config {
  archiveURL: string; searchClientURL: string; sceneURL: string; bootURL: string; modelURL: string;
  visitURL: VisitAssets<string>;
  posterURL: { dark: string; light: string }; homeURL: string;
  theme: "dark" | "light" | "auto"; liveBackground: "home" | "all" | "off";
  boot: "session" | "always" | "off"; quality: QualityPreference; fps: FrameRateCap;
  transmission: TransmissionPreference;
  antialias: AntialiasPreference;
  fullEffects: "auto" | "on" | "off";
  brand: { name: string; tagline: string; system: string; systemMark: string; poweredBy: string };
  operator: string; i18n: Record<string, string>;
}
export interface Preferences {
  theme?: Config["theme"]; quality?: QualityPreference; fps?: FrameRateCap; motion?: "auto" | "reduced" | "full";
  transmission?: TransmissionPreference;
  antialias?: AntialiasPreference;
  fullEffects?: Config["fullEffects"];
  listView?: boolean;
}
export function stored<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch { return fallback; }
}
export function persist(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage may be disabled. */ }
}
export class Settings {
  readonly values: Preferences = stored("rl-settings", {});
  readonly motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  readonly colorQuery = matchMedia("(prefers-color-scheme: dark)");
  readonly compact = compactScreen();
  private resolvedTheme?: "dark" | "light";
  private readonly tween = new ThemeTween();
  private readonly palette = new Palette();
  private readonly poster: Poster;
  private themeFrame?: number;
  onTheme = (_immediate: boolean) => {};
  private viewTransition = new ViewTransition();
  onChange = () => {};
  constructor(readonly config: Config) {
    this.poster = new Poster(config);
    this.apply();
    this.motionQuery.addEventListener("change", () => this.apply());
    this.colorQuery.addEventListener("change", () => this.apply());
    window.addEventListener("storage", (event) => {
      if (event.key === "rl-settings") { Object.keys(this.values).forEach(key => delete this.values[key as keyof Preferences]); Object.assign(this.values, stored("rl-settings", {})); this.apply(); }
    });
  }
  get reduced() { return reducedMotion(this.values.motion, this.motionQuery.matches); }
  get lite() {
    const fullEffects = this.values.fullEffects ?? this.config.fullEffects ?? "auto";
    return fullEffects === "off" || (fullEffects === "auto" && this.compact);
  }
  get listView() { return this.values.listView ?? this.compact; }
  get dark() {
    const theme = this.values.theme ?? this.config.theme;
    return theme === "dark" || (theme === "auto" && this.colorQuery.matches);
  }
  get quality(): QualityPreference { return this.values.quality ?? this.config.quality; }
  get fps(): FrameRateCap { return this.values.fps ?? this.config.fps ?? "max"; }
  get transmission(): TransmissionPreference { return this.values.transmission ?? this.config.transmission ?? "auto"; }
  get antialias(): AntialiasPreference {
    const value = this.values.antialias ?? this.config.antialias;
    return antialiasChoices.includes(value) ? value : "auto";
  }
  update(values: Partial<Preferences>) { Object.assign(this.values, values); persist("rl-settings", this.values); this.apply(values.listView !== undefined); }
  applyView(animate = false) {
    const listView = this.listView;
    this.viewTransition.change(listView, animate && !this.reduced && !this.motionQuery.matches && kind() === "home");
    const targetView = listView ? "CARD VIEW" : "LIST VIEW";
    document.querySelectorAll('[data-rl-action="listview"]').forEach(button => {
      button.setAttribute("aria-pressed", String(listView));
      button.setAttribute("aria-label", this.config.i18n[listView ? "cardView" : "listView"] ?? targetView);
      const label = button.querySelector(".rl-view-label");
      if (label) label.textContent = targetView;
      const icon = button.querySelector(".rl-view-icon");
      if (icon) icon.textContent = listView ? "" : "☷";
    });
  }
  private paintTheme = () => {
    const now = performance.now();
    const amount = this.tween.sample(now);
    this.poster.render(amount);
    if (this.tween.active(now)) {
      this.palette.render(amount);
      this.themeFrame = requestAnimationFrame(this.paintTheme);
    } else {
      this.themeFrame = undefined;
      this.palette.clear();
    }
  };
  apply(animateView = false) {
    const html = document.documentElement;
    const dark = this.dark;
    const theme = dark ? "dark" : "light";
    const previous = this.resolvedTheme;
    const reduced = this.reduced || this.motionQuery.matches;
    const settle = reduced && (this.themeFrame !== undefined || this.tween.waveActive(performance.now()));
    html.dataset.rlMotion = this.reduced ? "reduced" : "full";
    html.classList.toggle("rl-lite", this.lite);
    if (previous !== theme || settle) {
      if (this.themeFrame !== undefined) cancelAnimationFrame(this.themeFrame);
      if (previous && !reduced) this.palette.start();
      html.dataset.rlTheme = this.resolvedTheme = theme;
      this.tween.set(dark, performance.now(), !previous || reduced);
      if (previous) this.onTheme(reduced);
      this.paintTheme();
      if (previous && previous !== theme) {
        document.dispatchEvent(new CustomEvent("rl:themechange", { detail: { theme } }));
      }
    }
    this.applyView(animateView);
    this.onChange();
  }
}

const rolls = new WeakMap<HTMLElement, Animation>();

export function animateRoll(element: HTMLElement, reduced: boolean, duration = 300, { blur = false } = {}) {
  rolls.get(element)?.cancel();
  if (reduced) {
    rolls.delete(element);
    return;
  }
  const frames: PropertyIndexedKeyframes = { opacity: [0, 1], transform: ["translateY(.45em)", "translateY(0)"] };
  if (blur) frames.filter = ["blur(1px)", "blur(0)"];
  rolls.set(element, element.animate(frames, { duration, easing: "cubic-bezier(.22,1,.36,1)" }));
}

export function roll(element: HTMLElement | null, value: string, reduced: boolean, duration = 300, force = false) {
  if (!element) return;
  if (element.textContent !== value) element.textContent = value;
  else if (!force && !reduced) return;
  animateRoll(element, reduced, duration, { blur: true });
}
export const pad = (value: number) => String(value).padStart(2, "0");
export const kind = () => (document.querySelector<HTMLElement>("#rl-swap")?.dataset.rlKind ?? "page") as PageKind;
export const announce = (message: string) => { const node = document.querySelector("#rl-announcer"); if (node) node.textContent = message; };
