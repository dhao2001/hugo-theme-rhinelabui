// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import { CARD_MS, MAX_DELAY_MS, WAVE_MS, interpolateTheme } from "../shared/theme-motion.ts";

export type ThemeCell = { row: number; lane: number };
const key = (cell: ThemeCell) => (cell.lane + 1024) * 65536 + (cell.row + 32768);

/** A material wave with a frozen origin and an interruptible per-card starting colour. */
export class ThemeWave {
  target = 0;
  private start = -Infinity;
  isActive(time: number) { return time < this.start + WAVE_MS / 1000; }
  private origin: ThemeCell = { row: 12, lane: 2 };
  private from = new Map<number, number>();
  private latest = new Map<number, number>();
  private backgroundFrom = 0;
  set(dark: boolean, time: number, origin: ThemeCell, immediate = false) {
    const target = dark ? 1 : 0;
    if (target === this.target && !immediate) return;
    this.backgroundFrom = immediate ? target : this.background(time);
    this.from.clear();
    if (immediate) this.latest.clear();
    else for (const [k, v] of this.latest) this.from.set(k, v);
    this.target = target; this.start = immediate ? -Infinity : time;
    this.origin.row = origin.row;
    this.origin.lane = origin.lane;
  }
  background(time: number) { return interpolateTheme(this.backgroundFrom, this.target, (time - this.start) * 1000); }
  beginFrame() { this.latest.clear(); }
  sample(cell: ThemeCell, time: number) {
    // Every lane has completed its transition after the maximum delay + duration.
    // A subsequent set() can use backgroundFrom for these uniformly settled cells.
    const elapsed = (time - this.start) * 1000;
    if (!this.isActive(time)) return this.target;
    const delay = Math.min(MAX_DELAY_MS, Math.abs(cell.row - this.origin.row) * 34 + Math.abs(cell.lane - this.origin.lane) * 110);
    const from = this.from.get(key(cell)) ?? this.backgroundFrom;
    const value = interpolateTheme(from, this.target, elapsed - delay, CARD_MS);
    this.latest.set(key(cell), value);
    return value;
  }
}
