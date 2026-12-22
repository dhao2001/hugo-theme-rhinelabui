export const pendingMs = 1200;
export const swapMs = 180;
export const liftMs = 190;
export const sceneFade = { delay: 50, duration: 320 };
export const exit = {
  home: 700, page: 500, banner: 380,
  reel: 650, flow: [0, 360], badge: [120, 440], tail: [480, 220],
} as const;

export const rackTiming = {
  gap: [5000, 10000], stagger: 80, move: 900, hold: 800,
  pulse: 540, step: 85,
} as const;
export const consoleTiming = {
  gaps: [[7000, 12000], [9000, 14000], [6000, 11000]],
  separation: 1800, chapter: 180, burst: 400, blink: 360,
} as const;

// Cues are [delay, duration] in milliseconds.
export type Cue = readonly [number, number];
export const entrance = {
  text: 360, rail: [0, 520], cursor: [340, 820], feed: [120, 1160], badge: 920,
  scan: [1720, 520], subtitle: [2100, 340], read: [1780, 1100],
  plate: [3300, 760], plaque: [3460, 660], letters: [3640, 540], stagger: 140,
  bars: [[4700, 350], [5040, 360]], logs: [[4900, 500], [5220, 380]],
} as const;
export const decoration = {
  spine: [240, 540], rule: [4600, 240], ticks: [4960, 420], underline: [5120, 360],
  cue: [160, 1],
} as const;
export const labelTiming = { select: [180, 380], blink: 1300, clear: [2320, 180], reveal: [2500, 420] } as const;
export const banner = {
  text: 260, rail: [0, 320], cursor: [180, 570], feed: [60, 780], badge: 620,
  scan: [1050, 360], subtitle: [1300, 280], read: [1030, 620],
  plate: [1800, 440], plaque: [1850, 340], letters: [1940, 290], stagger: 70,
  bars: [[2350, 250]], logs: [[2500, 350]],
} as const;
export const articleSwitch = {
  text: 280, badge: 420, scan: [100, 360], subtitle: [280, 220],
  plaque: [60, 310], letters: [120, 260], stagger: 60,
  bars: [[100, 220], [190, 220]], logs: [[160, 380], [260, 380]],
} as const;
