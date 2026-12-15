import type { BootPreparePhase } from "../shared/contract";

// App time starts at the logo draw. Reference tracks retain their 25 fps keys.
export const BOOT_TIMING = {
  fps: 25,
  referenceLogoStart: 228,
  referenceScanStart: 487,
  logoFrames: 50,
  splitFrames: 23,
  // Centered boxes intersect initially; reveal ink only after their split clears.
  identityFadeDelayFraction: 0.28,
  identityFadeFraction: 0.4,
  nameDelayFrames: 1,
  nameFrames: 18,
  requestGapFrames: 12,
  processingGapFrames: 25,
  dotsDelayFrames: 9,
  dotFrames: 4,
  glitchOffsets: [30, 36, 37],
  tailFrames: 38,
  scanFrames: 82,
  welcomeFrames: 104,
  entryLeadFrames: 0.5,
  fadeSeconds: 0.4,
  reducedHoldSeconds: 1,
  reducedStaticFrame: 29.5,
} as const;

const splitStart = BOOT_TIMING.logoFrames;
const splitEnd = splitStart + BOOT_TIMING.splitFrames;
const nameStart = splitEnd + BOOT_TIMING.nameDelayFrames;
const nameEnd = nameStart + BOOT_TIMING.nameFrames;
const requestStart = nameEnd + BOOT_TIMING.requestGapFrames;
const processingStart = requestStart + BOOT_TIMING.processingGapFrames;
const dotsStart = processingStart + BOOT_TIMING.dotsDelayFrames;
const scanStart = dotsStart + BOOT_TIMING.tailFrames;
const welcomeStart = scanStart + BOOT_TIMING.scanFrames;
const welcomeEnd = welcomeStart + BOOT_TIMING.welcomeFrames;
export const BOOT_FRAMES = {
  splitStart, splitEnd, nameStart, nameEnd, requestStart, processingStart,
  dotsStart, scanStart, welcomeStart, welcomeEnd,
  arrayEntry: welcomeEnd - BOOT_TIMING.entryLeadFrames,
} as const;

// Warm follows processing into the completed dots' static hold as auth timing changes.
export const BOOT_PREPARE_FRAMES: Record<BootPreparePhase, number> = {
  context: nameEnd,
  warm: processingStart + BOOT_TIMING.splitFrames,
  settle: scanStart + 555 - BOOT_TIMING.referenceScanStart,
};

export const BOOT_LAYOUT = {
  logoCenterY: 531.3,
  authFontSize: 21.35,
  logoTravel: 294,
  identityTravel: 54,
  linePitch: 36,
} as const;
