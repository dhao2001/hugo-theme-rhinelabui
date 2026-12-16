import type { BootPreparePhase } from "../shared/contract";

// App time starts at the logo draw. Reference tracks retain their 25 fps keys.
export const BOOT_TIMING = {
  fps: 25,
  referenceLogoStart: 228,
  referenceScanStart: 487,
  logoFrames: 50,
  splitFrames: 23,
  dotFrames: 4,
  scanFrames: 82,
  welcomeFrames: 104,
  entryLeadFrames: 0.5,
  fadeSeconds: 0.4,
  reducedHoldSeconds: 1,
  reducedStaticFrame: 29.5,
} as const;

const splitStart = BOOT_TIMING.logoFrames;
const splitEnd = splitStart + BOOT_TIMING.splitFrames;
// Typing runs include the first and last glyph; holds begin on the next frame.
const identityStart = splitStart + 8; // Clear the moving logo before showing the bullet.
const identityEnd = identityStart + 13;
const colon = identityEnd + 10;
const nameStart = colon + 1;
const nameEnd = nameStart + 18;
const requestStart = nameEnd + 20;
const requestEnd = requestStart + 21;
const clearStart = requestEnd + 23;
const processingStart = clearStart + 2;
const processingEnd = processingStart + 17;
const dotsStart = processingEnd + 9;
const glitchStart = dotsStart + 30;
const glitchRepeat = glitchStart + 6;
const scanStart = glitchRepeat + 2;
const welcomeStart = scanStart + BOOT_TIMING.scanFrames;
const welcomeEnd = welcomeStart + BOOT_TIMING.welcomeFrames;
export const BOOT_FRAMES = {
  splitStart, splitEnd, identityStart, identityEnd, colon, nameStart, nameEnd,
  requestStart, requestEnd, clearStart, processingStart, processingEnd,
  dotsStart, glitchStart, glitchRepeat, scanStart, welcomeStart, welcomeEnd,
  arrayEntry: welcomeEnd - BOOT_TIMING.entryLeadFrames,
} as const;

// The completed text stays still during warm while the logo contour continues.
export const BOOT_PREPARE_FRAMES: Record<BootPreparePhase, number> = {
  context: nameEnd,
  warm: dotsStart + 14,
  settle: scanStart + 555 - BOOT_TIMING.referenceScanStart,
};

export const BOOT_LAYOUT = {
  logoCenterY: 531.3,
  authFontSize: 21.35,
  logoTravel: 294,
  authLeft: 931,
  authRightMargin: 60,
} as const;
