// Pure measured policy: timestamps and durations are milliseconds; no browser dependencies.
export type Tier = "low" | "medium" | "high";
export type Cap = "60" | "max";
export type CaptureScale = 1 | .5;
export type Transmission = "auto" | "full" | "half";
export interface QualityResult { level: Tier; scale: number; capture: CaptureScale }
export const QUALITY_MEMORY_VERSION = 4;
export const IDLE_TARGET_FPS = 30;
export const CALIBRATION_BUDGET = 1000 / 60 * .85;
export interface RememberedQuality extends QualityResult { version: typeof QUALITY_MEMORY_VERSION }
/** Renderer-specific storage is reusable only when it belongs to this measurement schema. */
export function parseRememberedQuality(raw: string | null): QualityResult | null {
  if (!raw) return null;
  try {
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object" ||
      !("version" in saved) || saved.version !== QUALITY_MEMORY_VERSION ||
      !("level" in saved) || (saved.level !== "low" && saved.level !== "medium" && saved.level !== "high") ||
      !("scale" in saved) || typeof saved.scale !== "number" || !Number.isFinite(saved.scale) ||
      saved.scale < .6 || saved.scale > 1 ||
      !("capture" in saved) || (saved.capture !== 1 && saved.capture !== .5)) return null;
    return { level: saved.level, scale: saved.scale, capture: saved.capture };
  } catch { return null; }
}
export interface GovernorState extends QualityResult {
  /** Runtime budget follows requested cap/idle cadence, before GPU-fit backpressure. */
  auto: boolean; refreshHz: number; cadence: "active" | "idle"; k: number; fps: number; budget: number;
  gpuP75: number; decision: string; reason: string;
}
const tiers: Tier[] = ["low", "medium", "high"];
const clampScale = (scale: number) => Math.max(.6, Math.min(1, Math.round(scale * 100) / 100));
export function percentile(values: readonly number[], fraction: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}
export function cadenceDivisor(refreshMs: number, cap: Cap, gpuP75 = 0) {
  return Math.max(1, cap === "60" ? Math.ceil(1000 / 60 / refreshMs - 1e-6) : 1,
    Math.ceil(gpuP75 / (refreshMs * .85)));
}
export function idleCadenceDivisor(refreshMs: number) {
  return Math.max(1, Math.round(1000 / (IDLE_TARGET_FPS * refreshMs)));
}

/** Median RAF clock, deliberately ignoring stalls rather than mistaking them for a slow display. */
export class RefreshClock {
  period = 1000 / 60;
  private last = 0;
  private deltas: number[] = [];
  private phase = 0;
  private first = true;
  reset(lastDraw = 0) { this.last = lastDraw; this.deltas = []; this.phase = 0; this.first = !lastDraw; }
  tick(now: number, k: number) {
    const delta = this.last ? now - this.last : 0;
    this.last = now;
    if (delta >= 3 && delta <= 50) {
      this.deltas.push(delta);
      if (this.deltas.length > 45) this.deltas.shift();
      if (this.deltas.length >= 9) {
        let median = percentile(this.deltas, .5);
        // RAF timestamps have sub-millisecond quantization. Snap a near-nominal
        // display clock so a 60Hz panel is not classified as 60.2Hz (and k=2).
        for (const hz of [60, 75, 90, 100, 120, 144, 165, 170, 180, 240, 360]) {
          const nominal = 1000 / hz;
          if (Math.abs(median - nominal) / nominal < .007) { median = nominal; break; }
        }
        if (Math.abs(median - this.period) / this.period > .035) {
          this.period = median;
          this.phase = 0;
        } else this.period = this.period * .95 + median * .05;
      }
    }
    // Accumulate refresh phases, not rounded milliseconds: fractional periods never drift.
    if (this.first) { this.first = false; return true; }
    this.phase += delta > 0 ? delta / this.period : 1;
    if (this.phase + .04 < k) return false;
    this.phase = Math.max(0, this.phase - k) % k;
    return true;
  }
}

export class QualityGovernor {
  private level: Tier;
  private scale: number;
  private auto: boolean;
  private capture: CaptureScale;
  private transmission: Transmission;
  private cap: Cap;
  private refresh = 1000 / 60;
  private samples: { time: number; ms: number }[] = [];
  private p75 = 0;
  private qualitySamples: { time: number; ms: number }[] = [];
  private samplingEligible = false;
  private severeSince: number | null = null;
  private lastChange = -Infinity;
  private decision = "start";
  private reason = "initial quality";
  private settledSince: number | null = null;
  private idle = false;
  private calibrationDone = false;
  constructor(preference: "auto" | Tier = "auto", cap: Cap = "max",
    start: QualityResult = { level: "high", scale: 1, capture: 1 }, transmission: Transmission = "auto") {
    this.auto = preference === "auto";
    this.level = this.auto ? start.level : preference as Tier;
    this.scale = this.auto ? clampScale(start.scale) : 1;
    this.cap = cap;
    this.transmission = transmission;
    this.capture = transmission === "half" ? .5 : transmission === "full" || !this.auto ? 1 : start.capture;
  }
  setRefresh(period: number) { if (Number.isFinite(period) && period > 0) this.refresh = period; }
  setCap(cap: Cap) { this.cap = cap; this.clearFallback(); }
  /** Input is observed before the next RAF's phase decision, including coalesced hover. */
  input() { this.settledSince = null; this.idle = false; }
  updateCadence(now: number, settled: boolean, idleWave: boolean) {
    if (!settled || !idleWave) { this.input(); return; }
    this.settledSince ??= now;
    this.idle = now - this.settledSince >= 2000;
  }
  setPreference(preference: "auto" | Tier) {
    this.auto = preference === "auto";
    this.clearFallback();
    if (!this.auto) { this.level = preference as Tier; this.scale = 1; }
    if (this.transmission === "auto" && !this.auto) this.capture = 1;
    this.samples = []; this.p75 = 0;
    this.decision = this.auto ? "auto locked" : "locked";
    this.reason = this.auto ? "retaining current quality without recalibration" : "user tier override; scale locked at 100%";
    // Returning to auto uses the current state as its lock, never a new prepare.
    this.calibrationDone = true;
  }
  setTransmission(preference: Transmission) {
    this.transmission = preference;
    this.clearFallback();
    if (preference !== "auto" || !this.auto) this.capture = preference === "half" ? .5 : 1;
    this.samples = []; this.p75 = 0;
    this.decision = "transmission";
    this.reason = preference === "auto" ? "retaining current capture" : `user ${preference} capture override`;
  }
  private clearFallback() { this.qualitySamples = []; this.severeSince = null; }
  /** Separate policy eligibility from GPU-fit timing, which also serves manual tiers. */
  setSamplingEligible(eligible: boolean) {
    if (eligible === this.samplingEligible) return;
    this.samplingEligible = eligible;
    this.clearFallback();
  }
  /** Adopt prepared or remembered quality; initialization may discard an unwarmed target. */
  lockQuality(result: QualityResult) {
    this.level = result.level; this.scale = clampScale(result.scale); this.capture = result.capture;
    this.calibrationDone = true;
    this.clearFallback();
    this.decision = "locked"; this.reason = "prepared quality locked";
  }
  sample(ms: number, now: number, excluded = false) {
    if (excluded || !Number.isFinite(ms) || ms <= 0) return false;
    this.samples.push({ time: now, ms });
    // Keep a bounded drawn-frame window, not a wall-time window: a slow GPU
    // still needs enough observations to reject first-use compilation outliers.
    if (this.samples.length > 60) this.samples.shift();
    // Pace from the first result; otherwise software WebGL queues several
    // multi-second draws before quality has its four-result decision window.
    this.p75 = percentile(this.samples.map(sample => sample.ms), .75);
    if (this.samplingEligible && this.auto && now - this.lastChange >= 1000) {
      this.qualitySamples = this.qualitySamples.filter(sample => now - sample.time <= 5000);
      this.qualitySamples.push({ time: now, ms });
    }
    return true;
  }
  state(): GovernorState {
    const targetK = Math.max(cadenceDivisor(this.refresh, this.cap),
      this.idle ? idleCadenceDivisor(this.refresh) : 1);
    const k = Math.max(targetK, cadenceDivisor(this.refresh, this.cap, this.p75));
    return { level: this.level, scale: this.scale, capture: this.capture, auto: this.auto, refreshHz: 1000 / this.refresh,
      cadence: this.idle ? "idle" : "active", k, fps: 1000 / (k * this.refresh), budget: targetK * this.refresh * .85,
      gpuP75: this.p75, decision: this.decision, reason: this.reason };
  }
  /** Returns true only for a severe, sustained settled-archive resolution fallback. */
  update(now: number, settled: boolean) {
    this.setSamplingEligible(settled);
    if (!settled || !this.auto || now - this.lastChange < 1000 || this.scale <= .6) return false;
    this.qualitySamples = this.qualitySamples.filter(sample => now - sample.time <= 5000);
    if (this.qualitySamples.length < 4) { this.severeSince = null; return false; }
    const p75 = percentile(this.qualitySamples.map(sample => sample.ms), .75);
    if (p75 <= this.state().budget * 1.5) { this.severeSince = null; return false; }
    this.severeSince ??= now;
    if (now - this.severeSince < 5000) return false;
    this.scale = clampScale(this.scale - .08);
    this.lastChange = now;
    this.clearFallback();
    this.decision = "severe scale down";
    this.reason = "settled GPU p75 exceeds 150% of target cadence budget for 5s";
    return true;
  }
  /** Hidden measurements use the same scene at each capture size before reducing
   * resolution. No estimate of capture's fraction of total frame cost is needed. */
  calibrate(now: number, measured: number, halfMeasured?: number) {
    if (!this.auto || this.calibrationDone) return false;
    this.calibrationDone = true;
    if (!Number.isFinite(measured) || measured <= 0) return false;
    const budget = CALIBRATION_BUDGET;
    if (measured <= budget) {
      this.decision = "calibrate stop"; this.reason = "hidden real-scene GPU burst fits quality budget";
      return false;
    }
    let capture = this.capture;
    let ms = measured;
    if (capture === 1 && this.transmission === "auto") {
      // If the reveal deadline prevented half measurement, preserve the warmed
      // baseline as the locked value rather than guessing capture savings.
      if (typeof halfMeasured !== "number" || !Number.isFinite(halfMeasured) || halfMeasured <= 0) return false;
      capture = .5;
      ms = halfMeasured;
    }
    const needed = ms <= budget ? this.scale : this.scale * Math.sqrt(budget / ms);
    const level = needed < .6 && this.level !== "low" ? tiers[tiers.indexOf(this.level) - 1] : this.level;
    const scale = clampScale(Math.min(this.scale, needed));
    this.level = level; this.scale = scale; this.capture = capture;
    this.lastChange = now; this.clearFallback();
    this.decision = "calibrate down"; this.reason = "measured capture before resolution and tier";
    return true;
  }
}
