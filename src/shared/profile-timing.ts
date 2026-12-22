export const pendingMs = 1200;
export const swapMs = 180;
export const liftMs = 190;
export const sceneFade = { delay: 50, duration: 320 };
export const exit = {
  home: 700, page: 500, banner: 380, switch: 240,
  reel: 650, flow: [0, 360], badge: [120, 440], tail: [480, 220],
} as const;

export const rackTiming = {
  gap: [5000, 10000], stagger: 80, move: 900, hold: 800,
  pulse: 225, step: 200,
} as const;
export const consoleTiming = {
  gaps: [[7000, 12000], [9000, 14000], [6000, 11000]],
  separation: 1800, chapter: 180, burst: 400, blink: 360,
} as const;

// Cues are [delay, duration] in milliseconds.
export type Cue = readonly [number, number];
export const entrance = {
  text: 360, rail: [0, 520], cursor: [340, 820], feed: [120, 1160], badge: 920,
  scan: [1720, 520], subtitle: [2040, 360], read: [1680, 2425],
  plate: [1680, 720], plaque: [1720, 520], letters: [1840, 440], stagger: 180,
  bars: [[4480, 340], [4780, 350]], logs: [[4660, 460], [4940, 380]],
} as const;
export const decoration = {
  spine: [240, 540], rule: [4400, 220], ticks: [4700, 400], underline: [4860, 340],
  cue: [160, 1],
} as const;
export const labelTiming = { select: [180, 380], blink: 1300, clear: [3880, 180], reveal: [4060, 400] } as const;
export const banner = {
  text: 260, rail: [0, 320], cursor: [180, 560], feed: [60, 760], badge: 620,
  scan: [1050, 360], subtitle: [1280, 260], read: [1040, 1320],
  plate: [1020, 460], plaque: [1050, 360], letters: [1130, 300], stagger: 120,
  bars: [[2420, 240]], logs: [[2540, 340]],
} as const;
export const switchRoll = {
  wide: { travel: 24, duration: 2100, accel: .14, cruise: .44, power: 1.8 },
  banner: { travel: 14, duration: 1400, accel: .14, cruise: .44, power: 1.8 },
  retireFlip: 110, retireRead: 80,
} as const;
export const articleSwitch = {
  text: 280, locator: 420, select: [20, 320], blink: 960, badge: 620, breath: 180,
  plate: [0, 680], scan: [40, 520], subtitle: [360, 360],
  plaque: [40, 520], letters: [160, 440], stagger: 180, read: [0, 2425],
  clear: [2200, 180], reveal: [2380, 400], logs: [[2780, 460], [3060, 380]],
} as const;
export const bannerSwitch = {
  text: 220, locator: 420, badge: 420, breath: 120,
  plate: [0, 440], scan: [20, 360], subtitle: [250, 260],
  plaque: [20, 360], letters: [100, 300], stagger: 120, read: [0, 1320],
  logs: [[1400, 340]],
} as const;
