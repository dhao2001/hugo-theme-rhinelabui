// Both bundles sample elapsed milliseconds independently of their frame rates.
export const THEME_MS = 850;
export const CARD_MS = 580;
export const MAX_DELAY_MS = 600;
export const WAVE_MS = MAX_DELAY_MS + CARD_MS;

export function smoothstep(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

export function interpolateTheme(from: number, to: number, elapsed: number, duration = THEME_MS) {
  return from + (to - from) * smoothstep(elapsed / duration);
}
