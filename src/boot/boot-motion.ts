// Reference artwork retains its original 25 fps clock; editorial phases use app frames.
import { brandTrack, companyTrack, databaseBlinkOpacity, scanTrack, track } from "./boot-tracks";
import { BOOT_FRAMES, BOOT_TIMING } from "./boot-timing";
import { scanOrbitTrack } from "./boot-orbit-tracks";
import { bootLogoTrack } from "./boot-logo-tracks";
export const progress = (t: number, a: number, b: number) =>
  Math.max(0, Math.min(1, (t - a) / (b - a)));
export const smooth = (p: number) => p * p * (3 - 2 * p);
function typed(text: string | string[], f: number, start: number, end: number) {
  if (f < start) return "";
  const count = 1 + Math.floor(((f - start) * (text.length - 1)) / (end - start));
  const prefix = text.slice(0, count);
  return typeof prefix === "string" ? prefix : prefix.join("");
}

// Segment once per configured name, even when multiple RAFs sample a typing frame.
let lastOperator = "";
let glyphs: string[] = [];
function operatorGlyphs(operator: string) {
  if (operator !== lastOperator) {
    glyphs = typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter().segment(operator), part => part.segment)
      : Array.from(operator);
    lastOperator = operator;
  }
  return glyphs;
}

function authText(f: number, operator: string) {
  const b = BOOT_FRAMES;
  if (f < b.colon) return typed("ID CONFIRMED", f, b.identityStart, b.identityEnd);
  if (f < b.requestStart) {
    const name = f >= b.nameEnd ? operator : typed(operatorGlyphs(operator), f, b.nameStart, b.nameEnd);
    return "ID CONFIRMED : " + name;
  }
  if (f < b.clearStart) return typed("REQUEST RECEIVED", f, b.requestStart, b.requestEnd);
  if (f < b.dotsStart) return typed("START PROCESSING", f, b.processingStart, b.processingEnd);
  if (f === b.glitchStart || f >= b.glitchRepeat) return "              SING...";
  const dots = Math.min(3, 1 + Math.floor((f - b.dotsStart) / BOOT_TIMING.dotFrames));
  return "START PROCESSING" + ".".repeat(dots);
}

const welcomeIntro = [1, 0, 0.28, 0, 1, 0, 0] as const;
const welcomeInkFrames = [0, 0, 0.2, 1, 0, 0, 0.25] as const;
const ringOpacityKeys = [
  [487, 0], [488, 0.18], [490, 0.6], [493, 1],
] as const;
const scanTrackingKeys = [
  [487, 40], [492, 28], [497, 18], [500, 14], [505, 8],
  [510, 4], [515, 1.7], [520, 0.5], [527, 0], [568, 0],
] as const;
const permissionOpacityKeys = [
  [545, 1], [546, 0.4], [547, 0.3], [548, 0.25], [549, 0.1], [550, 0.04], [551, 0],
] as const;
const IDLE_LOGO = {
  offsetX: -2, start: 0, length: 0, strokeWidth: 0,
  symbolScale: 0, plusX: 0, minusX: 0, minusWidth: 0, plusAngle: 0,
};
const IDLE_SCAN = {
  radius: 0, whiteRadius: 0, outerStart: 0, outerSweep: 0,
  whiteStart: 0, whiteSweep: 0, innerRadius: 0, innerStart: 0, innerSweep: 0,
  orbit: 0, orbitRadius: 0, dotRadius: 0, blackCap: 0, whiteCap: 0,
};
const IDLE_SCAN_ORBIT = {
  sides: [
    { x: 0, y: 0, radius: 0, start: 0, sweep: 0 },
    { x: 0, y: 0, radius: 0, start: 0, sweep: 0 },
  ],
  sideVisible: false,
  coreRadius: 0,
  satellites: [
    { x: 0, y: 0, radius: 0 },
    { x: 0, y: 0, radius: 0 },
    { x: 0, y: 0, radius: 0 },
    { x: 0, y: 0, radius: 0 },
    { x: 0, y: 0, radius: 0 },
    { x: 0, y: 0, radius: 0 },
  ],
};

export function bootMotion(appTime: number, operator: string, brandName: string) {
  const appFrame = appTime * BOOT_TIMING.fps;
  const fApp = Math.floor(appFrame + 0.00001);
  const step = fApp < BOOT_FRAMES.splitStart ? "logo"
    : fApp < BOOT_FRAMES.scanStart ? "auth"
    : fApp < BOOT_FRAMES.welcomeStart ? "scan" : "welcome";
  // Anchor the moving cut to scan so all 67 reference frames survive the shorter auth.
  const scanFrame = appFrame - BOOT_FRAMES.scanStart + BOOT_TIMING.referenceScanStart;
  const frame = fApp < BOOT_FRAMES.scanStart
    ? appFrame + BOOT_TIMING.referenceLogoStart
    : scanFrame;
  const t = frame / BOOT_TIMING.fps;
  const f = Math.floor(frame + 0.00001);
  const auth = step === "auth" ? authText(fApp, operator) : "";
  const inScan = step === "scan";
  const inLogo = step === "logo" || step === "auth";
  const scan = inScan ? scanTrack(frame) : IDLE_SCAN;
  const scanOrbit = inScan ? scanOrbitTrack(frame) : IDLE_SCAN_ORBIT;
  const scanGlitch = inScan && (f === 525 || f === 526 || f === 528 || f === 529);
  const flashIndex = f - 569;
  const exit = smooth(progress(t, 26.56, 26.92));
  return {
    t,
    f: fApp,
    step,
    auth,
    authVisible: auth !== "",
    logoOpacity: frame >= 229 && inLogo ? 1 : 0,
    logo: inLogo ? bootLogoTrack(frame, scanFrame) : IDLE_LOGO,
    logoLetters: inLogo ? typed(brandName, f, 232, 255) : "",
    brand: [brandTrack(frame, 0), brandTrack(frame, 1), brandTrack(frame, 2)],
    poweredLetters: typed("POWERED BY RHINE LAB", f, 279, 295).length,
    scanVisible: inScan,
    scan,
    scanOrbit,
    scanRadius: scan.radius,
    ringScale: scanGlitch ? 1.94 : 1,
    ringOpacity: inScan ? (scanGlitch ? 0.32 : track(ringOpacityKeys, frame)) : 0,
    ringBlur: scanGlitch ? 2.2 : 0,
    scanTracking: inScan ? track(scanTrackingKeys, frame) : 0,
    scanFont: 26.5,
    permissionOpacity: inScan
      ? (t < 21.8 ? progress(t, 19.48, 19.88) : track(permissionOpacityKeys, frame))
      : 0,
    ornament: t >= 21.84,
    coreRadius: scanOrbit.coreRadius,
    welcomeVisible: step === "welcome" && fApp < BOOT_FRAMES.welcomeEnd,
    welcomePanel:
      flashIndex >= 0 && flashIndex < 7 ? welcomeIntro[flashIndex] : 0,
    welcomeInk:
      flashIndex >= 0 && flashIndex < 7 ? welcomeInkFrames[flashIndex] : 1,
    companyVisible: f >= 588 && f !== 590 && f !== 591,
    companyMask: f === 594 || f === 595,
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
