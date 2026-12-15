// Reference artwork retains its original 25 fps clock; editorial phases use app frames.
import { brandTrack, companyTrack, databaseBlinkOpacity, scanTrack, splitRemaining, track } from "./boot-tracks";
import { BOOT_FRAMES, BOOT_LAYOUT, BOOT_TIMING } from "./boot-timing";
import { scanOrbitTrack } from "./boot-orbit-tracks";
import { bootLogoTrack } from "./boot-logo-tracks";
export const progress = (t: number, a: number, b: number) =>
  Math.max(0, Math.min(1, (t - a) / (b - a)));
export const smooth = (p: number) => p * p * (3 - 2 * p);
const typed = (text: string, f: number, start: number, end: number) =>
  text.slice(
    0,
    f < start
      ? 0
      : Math.min(
          text.length,
          1 + Math.floor(((f - start) * (text.length - 1)) / (end - start)),
        ),
  );
const at = (f: number, frames: number[]) => frames.includes(f);

export function bootMotion(appTime: number, operator: string, brandName: string) {
  const appFrame = appTime * BOOT_TIMING.fps;
  const fApp = Math.floor(appFrame + 0.00001);
  // After auth, remap to the untouched scan / welcome reference tracks.
  const frame = appFrame < BOOT_FRAMES.scanStart
    ? appFrame + BOOT_TIMING.referenceLogoStart
    : appFrame - BOOT_FRAMES.scanStart + BOOT_TIMING.referenceScanStart;
  const t = frame / BOOT_TIMING.fps;
  const f = Math.floor(frame + 0.00001);
  const step = appFrame < BOOT_FRAMES.splitStart ? "logo"
    : appFrame < BOOT_FRAMES.scanStart ? "auth"
    : appFrame < BOOT_FRAMES.welcomeStart ? "scan" : "welcome";
  const splitLocal = appFrame - BOOT_FRAMES.splitStart;
  const identityOpacity = track([
    [0, 0], [1 / 3, 0.4], [2 / 3, 0.65], [1, 0.88], [4 / 3, 1],
  ], progress(splitLocal,
    BOOT_TIMING.splitFrames * BOOT_TIMING.identityFadeDelayFraction,
    BOOT_TIMING.splitFrames * BOOT_TIMING.identityFadeFraction) * 4 / 3);
  let identity = "ID CONFIRMED";
  if (fApp >= BOOT_FRAMES.nameStart)
    identity += " : " + typed(operator, fApp, BOOT_FRAMES.nameStart, BOOT_FRAMES.nameEnd);
  let processing = "START PROCESSING";
  if (fApp >= BOOT_FRAMES.dotsStart)
    processing += ".".repeat(Math.min(3, 1 + Math.floor((fApp - BOOT_FRAMES.dotsStart) / BOOT_TIMING.dotFrames)));
  if (BOOT_TIMING.glitchOffsets.some(offset => fApp === BOOT_FRAMES.dotsStart + offset))
    processing = "              SING...";
  const scan = scanTrack(frame);
  const scanOrbit = scanOrbitTrack(frame);
  const scanGlitch = at(f, [525, 526, 528, 529]);
  const welcomeIntro = [1, 0, 0.28, 0, 1, 0, 0];
  const flashIndex = f - 569;
  const exit = smooth(progress(t, 26.56, 26.92));
  return {
    t,
    f: fApp,
    step,
    auth: [
      { text: identity, opacity: identityOpacity,
        x: -BOOT_LAYOUT.identityTravel * splitRemaining(splitLocal), y: -BOOT_LAYOUT.linePitch },
      { text: "REQUEST RECEIVED", opacity: databaseBlinkOpacity(appFrame - BOOT_FRAMES.requestStart),
        x: 0, y: 0 },
      { text: processing, opacity: databaseBlinkOpacity(appFrame - BOOT_FRAMES.processingStart),
        x: 0, y: BOOT_LAYOUT.linePitch },
    ],
    authVisible: step === "auth",
    logoOpacity: frame >= 229 && step !== "scan" && step !== "welcome" ? 1 : 0,
    logo: bootLogoTrack(frame),
    logoLetters: typed(brandName, f, 232, 255),
    brand: [0, 1, 2].map((line) => brandTrack(frame, line)),
    poweredLetters: typed("POWERED BY RHINE LAB", f, 279, 295).length,
    scanVisible: t >= 19.48 && t < 22.76,
    scan,
    scanOrbit,
    scanRadius: scan.radius,
    ringScale: scanGlitch ? 1.94 : 1,
    ringOpacity: scanGlitch
      ? 0.32
      : track(
          [
            [487, 0],
            [488, 0.18],
            [490, 0.6],
            [493, 1],
          ],
          frame,
        ),
    ringBlur: scanGlitch ? 2.2 : 0,
    scanTracking: track(
      [
        [487, 40],
        [492, 28],
        [497, 18],
        [500, 14],
        [505, 8],
        [510, 4],
        [515, 1.7],
        [520, 0.5],
        [527, 0],
        [568, 0],
      ],
      frame,
    ),
    scanFont: 26.5,
    permissionOpacity:
      t < 21.8
        ? progress(t, 19.48, 19.88)
        : track(
            [
              [545, 1],
              [546, 0.4],
              [547, 0.3],
              [548, 0.25],
              [549, 0.1],
              [550, 0.04],
              [551, 0],
            ],
            frame,
          ),
    ornament: t >= 21.84,
    coreRadius: scanOrbit.coreRadius,
    welcomeVisible: t >= 22.76 && t < 26.92,
    welcomePanel:
      flashIndex >= 0 && flashIndex < 7 ? welcomeIntro[flashIndex] : 0,
    welcomeInk:
      flashIndex >= 0 && flashIndex < 7
        ? [0, 0, 0.2, 1, 0, 0, 0.25][flashIndex]
        : 1,
    companyVisible: f >= 588 && !at(f, [590, 591]),
    companyMask: at(f, [594, 595]),
    highlight: companyTrack(frame),
    databaseOpacity: databaseBlinkOpacity(frame - 626),
    welcomeLogo: f >= 588,
    welcomeScale: 1 - 0.46 * exit,
    welcomeOpacity: 1 - Math.pow(exit, 3),
    exitBlur: 8 * exit,
    exit,
    backgroundOpacity: t < 26.92 ? 1 : 0,
    white: smooth(progress(t, 26.16, 26.88)),
  };
}
