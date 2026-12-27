// Pure measured policy: timestamps and durations are milliseconds; no browser dependencies.
import type { AntialiasPreference } from "../shared/contract";
import { qualityPresets, type RenderQuality } from "./render-quality.ts";

export type Tier = "low" | "medium" | "high";
export type Cap = "60" | "max";
export type CaptureScale = 1 | .75 | .5;
export type Transmission = "auto" | "full" | "half";
type Effects = Pick<RenderQuality, "depthOfField" | "aoSamples" | "shadows" | "msaa">;
export interface QualityResult { level: Tier; scale: number; capture: CaptureScale; effects?: Effects }
type Profile = Required<QualityResult>;
export const QUALITY_MEMORY_VERSION = 6;
const IDLE_TARGET_FPS = 30;
export const CALIBRATION_BUDGET = 1000 / 60 * .85;
const WINDOW_MS = 1000, MIN_SAMPLES = 8;
const scales = [1, .92, .84, .76, .68, .60];
export interface RememberedQuality extends QualityResult { version: typeof QUALITY_MEMORY_VERSION }

export function qualityMemoryKey(renderer: string, pixels: number, dpr: number) {
  // Half-megapixel buckets absorb small changes to the browser chrome.
  return `rl-quality:v${QUALITY_MEMORY_VERSION}:${renderer}:${Math.round(pixels / 500_000)}:${Math.round(dpr * 4)}`;
}

export function parseRememberedQuality(raw: string | null): QualityResult | null {
  if (!raw) return null;
  try {
    const { version, level, scale, capture, effects } = JSON.parse(raw);
    if (version !== QUALITY_MEMORY_VERSION || !["low", "medium", "high"].includes(level) ||
        !scales.includes(scale) || ![1, .75, .5].includes(capture)) return null;
    if (effects === undefined) return { level, scale, capture };
    const { depthOfField, aoSamples, shadows, msaa } = effects;
    if (![0, 100].includes(depthOfField) || ![0, 16, 32].includes(aoSamples) ||
        ![0, 1024, 2048].includes(shadows) || ![0, 2, 4].includes(msaa) ||
        (depthOfField && aoSamples !== 32) || (level === "high") !== (aoSamples === 32) ||
        (level === "low" && (shadows || aoSamples || msaa))) return null;
    return { level, scale, capture, effects: { depthOfField, aoSamples, shadows, msaa } };
  } catch { return null; }
}

export interface GovernorState extends QualityResult {
  quality: RenderQuality;
  auto: boolean; refreshHz: number; cadence: "active" | "idle"; k: number; fps: number; budget: number;
  gpuP75: number; decision: string; reason: string;
  timing: "fence" | "timer"; eligible: boolean; windowP75: number; windowP95: number; overloadWindows: number; headroomWindows: number;
  observationRemaining: number; cooldownUntil: number; freezeUntil: number; gpuWaitRatio: number;
}

function profile(level: Tier, result?: QualityResult): Profile {
  const { depthOfField, aoSamples, shadows, msaa, transmission } = qualityPresets[level];
  return {
    level, scale: result?.scale ?? 1, capture: result?.capture ?? transmission as CaptureScale,
    effects: result?.effects ?? { depthOfField, aoSamples, shadows, msaa },
  };
}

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

const NOMINAL_RATES = [60, 75, 90, 100, 120, 144, 165, 170, 180, 240, 360] as const;
const sortNumeric = (a: number, b: number) => a - b;

function scratchPercentile(values: readonly number[], fraction: number, scratch: number[]) {
  const len = values.length;
  if (!len) return 0;
  scratch.length = len;
  for (let i = 0; i < len; i++) scratch[i] = values[i];
  scratch.sort(sortNumeric);
  return scratch[Math.min(len - 1, Math.floor((len - 1) * fraction))];
}

/** Median RAF clock, deliberately ignoring stalls rather than mistaking them for a slow display. */
export class RefreshClock {
  period = 1000 / 60;
  private last = 0;
  private deltas: number[] = [];
  private scratch: number[] = [];
  private phase = 0;
  private first = true;
  reset(lastDraw = 0) { this.last = lastDraw; this.deltas.length = 0; this.phase = 0; this.first = !lastDraw; }
  tick(now: number, k: number) {
    const delta = this.last ? now - this.last : 0;
    this.last = now;
    if (delta >= 3 && delta <= 50) {
      this.deltas.push(delta);
      if (this.deltas.length > 45) this.deltas.shift();
      if (this.deltas.length >= 9) {
        let median = scratchPercentile(this.deltas, .5, this.scratch);
        // RAF timestamps have sub-millisecond quantization. Snap a near-nominal
        // display clock so a 60Hz panel is not classified as 60.2Hz (and k=2).
        for (const hz of NOMINAL_RATES) {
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

// The medium preset sits between full configurations, so keep independent
// controls instead of a single tier index. Each branch changes one lever.
function step(current: Profile, up: boolean, captureAuto: boolean, aaAuto: boolean): Profile | null {
  const { level, capture, scale, effects } = current;
  const { depthOfField, aoSamples, shadows, msaa } = effects;
  const change = (patch: Partial<Effects>, next = level) =>
    ({ ...current, level: next, effects: { ...effects, ...patch } });
  const index = scales.indexOf(scale);
  if (!up) {
    if (depthOfField) return change({ depthOfField: 0 });
    if (aoSamples === 32) return change({ aoSamples: 16 }, "medium");
    if (captureAuto && capture > .75) return { ...current, capture: .75 };
    if (shadows === 2048) return change({ shadows: 1024 });
    if (aoSamples) return change({ aoSamples: 0 });
    if (captureAuto && capture > .5) return { ...current, capture: .5 };
    if (shadows) return change({ shadows: 0 });
    if (aaAuto && msaa) return change({ msaa: msaa === 4 ? 2 : 0 });
    if (index < scales.length - 1) return { ...current, scale: scales[index + 1] };
    if (aaAuto && level !== "low") return { ...current, level: "low" };
  } else {
    if (level === "low") return { ...current, level: "medium" };
    if (index > 0) return { ...current, scale: scales[index - 1] };
    if (aaAuto && msaa < 4) return change({ msaa: msaa === 0 ? 2 : 4 });
    if (!shadows) return change({ shadows: 1024 });
    if (captureAuto && capture < .75) return { ...current, capture: .75 };
    if (!aoSamples) return change({ aoSamples: 16 });
    if (shadows < 2048) return change({ shadows: 2048 });
    if (captureAuto && capture < 1) return { ...current, capture: 1 };
    if (aoSamples < 32) return change({ aoSamples: 32 }, "high");
    if (!depthOfField) return change({ depthOfField: 100 });
  }
  return null;
}

export class QualityGovernor {
  private current: Profile;
  private manual: Profile | null;
  private transmission: Transmission;
  private antialias: AntialiasPreference;
  private cap: Cap;
  private coarseTiming: boolean;
  private refresh = 1000 / 60;
  private samples: number[] = [];
  private p75 = 0;
  private samplingEligible = false;
  private decision = "start";
  private reason = "initial quality";
  private settledSince: number | null = null;
  private idle = false;
  private calibrationDone = false;
  private windowStart: number | null = null;
  private windowSamples: number[] = [];
  private waits = 0;
  private windowP75 = 0;
  private windowP95 = 0;
  private gpuWaitRatio = 0;
  private overload = 0;
  private headroom = 0;
  private cooldownUntil = 0;
  private freezeUntil = 0;
  private rollback: Profile | null = null;
  private observation = 0;
  private memoryChanged = false;
  private cachedState: GovernorState | null = null;
  private stateDirty = true;
  private sortScratch: number[] = [];

  constructor(preference: "auto" | Tier = "auto", cap: Cap = "max",
    start: QualityResult = profile("medium"), transmission: Transmission = "auto",
    antialias: AntialiasPreference = "auto", coarseTiming = false) {
    this.coarseTiming = coarseTiming;
    this.current = profile(start.level, start);
    this.manual = preference === "auto" ? null : profile(preference);
    this.cap = cap;
    this.transmission = transmission;
    this.antialias = antialias;
  }

  memory(): RememberedQuality {
    const stable = this.rollback ?? this.current;
    return { version: QUALITY_MEMORY_VERSION, ...stable, effects: { ...stable.effects } };
  }
  consumeMemoryChange() {
    const changed = this.memoryChanged;
    this.memoryChanged = false;
    return changed;
  }
  setRefresh(period: number) {
    if (!Number.isFinite(period) || period <= 0) return;
    if (Math.abs(period - this.refresh) > this.refresh * .05) this.clearWindows();
    if (this.refresh !== period) {
      this.refresh = period;
      this.stateDirty = true;
    }
  }
  setCap(cap: Cap) {
    if (this.cap !== cap) {
      this.cap = cap;
      this.stateDirty = true;
    }
    this.clearWindows();
  }
  /** Input is observed before the next RAF's phase decision, including coalesced hover. */
  input() {
    this.settledSince = null;
    if (this.idle) {
      this.idle = false;
      this.stateDirty = true;
    }
  }
  updateCadence(now: number, settled: boolean, idleWave: boolean) {
    if (!settled || !idleWave) { this.input(); return; }
    this.settledSince ??= now;
    const idle = now - this.settledSince >= 2000;
    if (idle !== this.idle) {
      this.idle = idle;
      this.stateDirty = true;
    }
    if (this.idle) this.setSamplingEligible(false);
  }
  private resetPreference(decision: string, reason: string) {
    if (this.rollback) this.current = this.rollback;
    this.rollback = null;
    this.observation = this.cooldownUntil = this.freezeUntil = 0;
    this.clearWindows();
    this.samples.length = this.p75 = 0;
    this.decision = decision;
    this.reason = reason;
    this.stateDirty = true;
  }
  setPreference(preference: "auto" | Tier) {
    this.manual = preference === "auto" ? null : profile(preference);
    this.resetPreference(this.manual ? "locked" : "resume", this.manual ? "user tier override" : "reassess active load");
    this.calibrationDone = true;
  }
  setTransmission(preference: Transmission) {
    this.transmission = preference;
    this.resetPreference("transmission", preference);
  }
  setAntialias(preference: AntialiasPreference) {
    this.antialias = preference;
    this.resetPreference("antialias", preference);
  }
  private clearWindows() {
    this.windowStart = null;
    if (this.overload !== 0 || this.headroom !== 0) this.stateDirty = true;
    this.windowSamples.length = this.waits = this.overload = this.headroom = 0;
  }
  setSamplingEligible(eligible: boolean) {
    const active = eligible && !this.manual && !this.idle;
    if (active === this.samplingEligible) return;
    this.samplingEligible = active;
    this.stateDirty = true;
    this.clearWindows();
  }
  lockQuality(result: QualityResult) {
    this.current = profile(result.level, result);
    this.rollback = null;
    this.resetPreference("prepared", "warmed quality ready");
    this.calibrationDone = true;
  }
  gpuWait() { if (this.windowStart !== null) this.waits++; }
  sample(ms: number, now: number, excluded = false) {
    if (excluded || !Number.isFinite(ms) || ms <= 0) return false;
    // GPU fit runs independently of auto policy for manual tiers and idle.
    this.samples.push(ms);
    if (this.samples.length > 60) this.samples.shift();
    const nextP75 = scratchPercentile(this.samples, .75, this.sortScratch);
    if (nextP75 !== this.p75) {
      this.p75 = nextP75;
      this.stateDirty = true;
    }
    if (this.samplingEligible && now >= this.cooldownUntil) {
      this.windowStart ??= now;
      this.windowSamples.push(ms);
    }
    return true;
  }
  state() {
    if (this.stateDirty || !this.cachedState) {
      this.cachedState = this.stateFor(this.manual ?? this.current);
      this.stateDirty = false;
    }
    return this.cachedState;
  }
  private stateFor(p: Profile): GovernorState {
    const targetK = Math.max(cadenceDivisor(this.refresh, this.cap),
      this.idle ? idleCadenceDivisor(this.refresh) : 1);
    const k = Math.max(targetK, cadenceDivisor(this.refresh, this.cap, this.p75));
    const capture = this.transmission === "auto" ? p.capture : this.transmission === "half" ? .5 : 1;
    const level = !this.manual && p.level === "low" && this.antialias !== "auto" ? "medium" : p.level;
    const quality = { ...qualityPresets[level], ...p.effects, transmission: capture,
      aoResolution: p.effects.aoSamples === 32 ? 1 : .5 };
    // Preserve backing dimensions when falling through to direct rendering.
    if (!this.manual && level === "low") quality.pixelRatio = qualityPresets.medium.pixelRatio;
    return { level, scale: p.scale, capture, quality, auto: !this.manual, refreshHz: 1000 / this.refresh,
      cadence: this.idle ? "idle" : "active", k, fps: 1000 / (k * this.refresh), budget: targetK * this.refresh * .85,
      timing: this.coarseTiming ? "fence" : "timer",
      gpuP75: this.p75, decision: this.decision, reason: this.reason, eligible: this.samplingEligible,
      windowP75: this.windowP75, windowP95: this.windowP95, gpuWaitRatio: this.gpuWaitRatio,
      overloadWindows: this.overload, headroomWindows: this.headroom, observationRemaining: this.observation,
      cooldownUntil: this.cooldownUntil, freezeUntil: this.freezeUntil };
  }

  /** Observe disjoint one-second windows. A pause or stale batch cannot supply
   * missing time, including during probation after a tentative upgrade. */
  update(now: number, active: boolean) {
    this.setSamplingEligible(active);
    if (!this.samplingEligible || now < this.cooldownUntil) return false;
    this.windowStart ??= now;
    const elapsed = now - this.windowStart;
    if (elapsed < WINDOW_MS) return false;
    const samples = this.windowSamples;
    if (elapsed > 1.25 * WINDOW_MS || samples.length < MIN_SAMPLES) {
      this.clearWindows();
      return false;
    }
    const budget = this.state().budget;
    this.windowP75 = scratchPercentile(samples, .75, this.sortScratch);
    this.windowP95 = scratchPercentile(samples, .95, this.sortScratch);
    this.gpuWaitRatio = this.waits / (this.waits + samples.length);
    this.stateDirty = true;
    const frozen = this.windowStart < this.freezeUntil;
    this.windowStart = now;
    samples.length = this.waits = 0;
    // RAF polling quantizes a completed fence to the following refresh. Use
    // the midpoint of that interval unless queue pressure corroborates a stall.
    const waiting = this.gpuWaitRatio >= .05;
    const margin = this.coarseTiming && !waiting ? .5 * this.refresh : 0;
    const over = this.windowP75 > budget + margin || this.windowP95 > 1.25 * budget + margin;
    const spare = !waiting && this.windowP75 < .65 * budget + margin && this.windowP95 < .85 * budget + margin;
    if (this.rollback) {
      if (over) {
        this.current = this.rollback;
        this.rollback = null;
        this.observation = 0;
        this.freezeUntil = now + 30_000;
        this.cooldownUntil = now + 2000;
        this.decision = "rollback";
        this.reason = "over budget during observation";
        this.clearWindows();
        return true;
      }
      if (--this.observation === 0) {
        this.rollback = null;
        this.decision = "stable";
        this.reason = "passed three active observation windows";
        this.memoryChanged = true;
      }
      return false;
    }
    this.overload = over ? this.overload + 1 : 0;
    this.headroom = spare && !frozen ? this.headroom + 1 : 0;
    if (this.overload < 2 && this.headroom < 10) return false;
    const up = this.headroom >= 10;
    const next = step(this.current, up, this.transmission === "auto", this.antialias === "auto");
    this.clearWindows();
    if (!next) return false;
    if (up) {
      this.rollback = this.current;
      this.observation = 3;
    } else this.cooldownUntil = now + 2000;
    this.current = next;
    this.decision = up ? "trial" : "down";
    this.reason = up ? "ten windows with GPU headroom" : "two windows over p75 or p95 budget";
    return true;
  }

  /** Preview the verification tier without changing active or remembered quality. */
  upgradeCandidate(mediumMs: number) {
    return !this.manual && !this.calibrationDone && !this.coarseTiming && this.current.level === "medium" &&
      mediumMs > 0 && mediumMs < .55 * CALIBRATION_BUDGET ? this.stateFor(profile("high")) : null;
  }

  /** Commit once. A missing or incomplete high burst cannot promote the baseline. */
  calibrate(now: number, measured: number, highMs = 0) {
    if (this.manual || this.calibrationDone) return false;
    const up = !!this.upgradeCandidate(measured) && highMs > 0 && highMs <= .85 * CALIBRATION_BUDGET;
    this.calibrationDone = true;
    if (!Number.isFinite(measured) || measured <= 0) return false;
    // Hidden fences are polled every 4 ms and cannot demonstrate headroom.
    if (!up && measured <= CALIBRATION_BUDGET + (this.coarseTiming ? 4 : 0)) return false;
    const next = up ? profile("high") : step(this.current, false, this.transmission === "auto", this.antialias === "auto");
    if (!next) return false;
    this.current = next;
    this.clearWindows();
    if (!up) this.cooldownUntil = now + 2000;
    this.decision = up ? "calibrate up" : "calibrate down";
    this.reason = up ? "verified high GPU burst" : "hidden medium GPU burst";
    this.stateDirty = true;
    return true;
  }
}
