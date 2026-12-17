// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import { sampleCurve } from "./decryption.ts";
import { smooth } from "./motion.ts";

// Source frames, not elapsed browser frames. Rounded from the Visit-Full lens
// solve (tide.py + carriages). Keep the web cassette rigid and move the eye.
// frame, azimuth, elevation, px/unit, front centre x/y in 1080p, distance
const lens = [
  [673, 90, 18.94, 152, 595, 978, 43],
  [680, 90, 18.94, 152, 626, 978, 43],
  [685, 90, 18.94, 152, 912, 978, 43],
  [690, 90, 18.94, 152, 1019, 978, 43],
  [698, 88, 18.7, 152, 1121, 980, 43],
  [710, 85.75, 18.66, 152, 1178, 997, 43],
  [723, 84, 18.3, 152, 1177, 997, 43],
  [730, 77.6, 18, 154, 1131, 997, 44],
  [736, 74.2, 18.2, 159, 1045, 941, 43.5],
  [740, 72.9, 19, 164, 1001, 762, 42.5],
  [744, 71.6, 19, 168, 988, 571, 41],
  [751, 71.8, 18.4, 174, 986, 535, 40],
  [760, 71.9, 18.1, 176, 978, 544, 39.8],
  [765, 71.2, 18.2, 175, 948, 538, 40],
  [771, 68.8, 17.9, 172, 826, 562, 40.8],
  [778, 66.9, 17.9, 168, 746, 545, 41.5],
  [789, 66.4, 18, 166, 731, 498, 41.5],
  [811, 66.2, 18, 166, 732, 513, 41.4],
];
const channels = lens[0]
  .slice(1)
  .map((_, i) => lens.map((k) => [k[0], k[i + 1]] as const));

export function filmLens(frame: number) {
  const [yaw, elevation, scale, x, y, distance] = channels.map((c) =>
    sampleCurve(c, frame),
  );
  return {
    yaw: (yaw * Math.PI) / 180,
    elevation: (elevation * Math.PI) / 180,
    span: 1080 / scale,
    x,
    y,
    distance,
  };
}

// The web pitch is 0.62. Refit the leading and trailing slopes to that
// pitch, preserving the measured lane delays and the return's broad V.
export function filmField(row: number, lane: number, f: number) {
  const l = Math.max(-2, Math.min(2, lane));
  const peak = 700.5 - l * 2.65 + row * (0.37 + 0.023 * l);
  const outgoing =
    2.66 * Math.exp(-0.5 * ((f - peak) / (f < peak ? 2.55 : 3.5)) ** 2);
  const rest =
    0.85 * Math.exp(-0.5 * ((f - 703) / 4.5) ** 2) * (1 - smooth(Math.abs(l)));
  const arrival = 740 - l * 2.4;
  const crest = Math.max(0, arrival + 4 - f) * 0.87;
  const distance = Math.abs(row - crest);
  const envelope = Math.max(
    -0.23,
    2.15 - 0.164 * (Math.sqrt(distance * distance + 0.68) - 0.825),
  );
  const rise = smooth((f - arrival + 14) / 17);
  const release =
    smooth((f - 763) / 21) * (1 - Math.exp(-0.5 * (l / 0.51) ** 2));
  const age = Math.max(0, f - 752 - Math.abs(row) * 0.81) / 25;
  return (
    outgoing +
    rest +
    envelope *
      rise *
      (1 - 0.735 * release) *
      (1 + 0.076 * Math.sin(age * 6) * Math.exp(-age * 1.93))
  );
}

// Stop at the first stroke. Only navigation can start extraction.
export function filmLift(f: number) {
  return sampleCurve(
    [
      [765, 0],
      [772, 0.055],
      [778, 0.19],
      [785, 0.36],
      [792, 0.4],
    ],
    f,
  );
}
