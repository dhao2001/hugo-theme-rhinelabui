// Milliseconds. The archive lift runs slightly longer than the outgoing fade.
export const swapMs = 180;
export const liftMs = 190;
export const exitMs = 440;
export const sceneFade = { delay: 50, duration: 320 };

export const rackTiming = {
  period: 5000, firstSwing: 2800, stagger: 80, move: 900, hold: 800,
  feed: 950, feedStep: 24, slide: 540, sleeve: 200,
};

// Entrance cues are [delay, duration] before applying the banner scale.
export const bannerScale = .54;
export const entrance = {
  badge: 700, text: [220, 450], eyebrow: [260, 360], scan: 420,
  print: 1150, printStep: 560, printDuration: 690,
} as const;
export const articleSwitch = {
  badge: 420, text: [0, 450], eyebrow: [60, 360], scan: 100,
  print: 130, printStep: 110, printDuration: 500,
} as const;
export const scanDuration = 490;
export const subtitle = { delay: 300, duration: 300 };
export const chapterPrint = 820;
export const stageTiming = {
  rail: [0, 590], cursor: [410, 610], plate: [90, 780],
  terminal: [740, 350], log: [990, 280], secondTerminal: [1450, 370],
  secondLog: [1680, 280], label: [1870, 490],
} as const;
export const decoration = {
  spine: [520, 470], rule: [650, 230], ticks: [1570, 480], underline: [1720, 450],
} as const;
