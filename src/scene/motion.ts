import { smootherstep } from "../shared/math.ts";

// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
export type MotionPreferences = Record<"selectionWave" | "idleWave" | "pointerParallax" | "dragMomentum" | "selectionTransition" | "detailTransition" | "modelDecryption" | "surfaceTransitions", boolean>;
export const fullMotion = (): MotionPreferences => ({ selectionWave: true, idleWave: true, pointerParallax: true, dragMomentum: true, selectionTransition: true, detailTransition: true, modelDecryption: true, surfaceTransitions: true });
export const reducedMotion = (): MotionPreferences => ({ selectionWave: false, idleWave: false, pointerParallax: false, dragMomentum: false, selectionTransition: false, detailTransition: false, modelDecryption: false, surfaceTransitions: false });

export const smooth = smootherstep;
const bell = (x: number, width: number) => Math.exp(-0.5 * (x / width) ** 2);
/** Stable profile shared by the final Film frame and the interactive rack. */
export function settledHeight(distance: number) {
  return Math.max(-.42, 2.15 - .17 * (Math.sqrt(distance * distance + 1) - 1));
}

export function baselineSelectionWave(distance: number, age: number) {
  if (age < 0 || age > 3.2) return 0;
  return (
    0.8 *
    smooth(age / 0.2) *
    Math.exp(-age * 1.15) *
    Math.cos((distance - age * 8) * 0.58) *
    bell(distance - age * 8, 3.4)
  );
}


export function columnStrength(lane: number, focus: number, progress = 1) {
  const selected = 0.25 + 0.75 * bell(lane - focus, 0.55);
  return 1 + (selected - 1) * smooth(progress);
}

// A quiet idle drift, with neighboring cards slightly out of phase.
// Maximum displacement is 0.102, under 3% of a card's height.
export function idleWave(row: number, lane: number, time: number) {
  return (
    0.075 * Math.sin((time * Math.PI * 2) / 8 + row * 0.3 - lane * 0.45) +
    0.027 * Math.sin((time * Math.PI * 2) / 13 - row * 0.17 + lane * 0.3)
  );
}

export const INSPECTION_LIFT = 4.05;
const ALIGNMENT_EPSILON = 0.001;
// Hold altitude while facing back into the slot. Descent begins only once
// alignment is complete; this also applies to independently returning copies.
export function returnStep(angle: number, dt: number, reduced = false) {
  const next = angle * Math.exp(-dt * (reduced ? 35 : 7));
  return Math.abs(next) <= ALIGNMENT_EPSILON ? 0 : next;
}
export interface Spring {
  value: number;
  velocity: number;
}
export function damp(s: Spring, target: number, rate: number, dt: number) {
  const delta = s.value - target;
  const impulse = s.velocity + rate * delta;
  const decay = Math.exp(-rate * dt);
  s.value = target + (delta + impulse * dt) * decay;
  s.velocity = (s.velocity - rate * impulse * dt) * decay;
}
