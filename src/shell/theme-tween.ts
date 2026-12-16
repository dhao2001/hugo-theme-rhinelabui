import { interpolateTheme, THEME_MS, WAVE_MS } from "../shared/theme-motion.ts";

export class ThemeTween {
  private start = -Infinity;
  private from = 0;
  private target = 0;

  set(dark: boolean, now: number, immediate = false) {
    const target = Number(dark);
    if (!immediate && target === this.target) return;
    this.from = immediate ? target : this.sample(now);
    this.target = target;
    this.start = immediate ? -Infinity : now;
  }

  sample(now: number) { return interpolateTheme(this.from, this.target, now - this.start); }
  // Reduced motion can still interrupt delayed cards after the palette settles.
  waveActive(now: number) { return now - this.start < WAVE_MS; }
  active(now: number) { return now - this.start < THEME_MS; }
}
