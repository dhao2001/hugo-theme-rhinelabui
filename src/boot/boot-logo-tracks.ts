import { splitRemaining, track } from "./boot-tracks";
import { BOOT_LAYOUT, BOOT_TIMING } from "./boot-timing";

// Position along the single shared contour, unwrapped across its closing point.
// These are the visible stroke's trailing/leading ends, not whole-logo opacity.
const draw = [
  [229, -0.02, -0.0198],
  [230, -0.0195, -0.011],
  [231, -0.016, 0.009],
  [232, -0.0095, 0.047],
  [233, 0.0025, 0.1135],
  [234, 0.0215, 0.2205],
  [235, 0.048, 0.365],
  [236, 0.0735, 0.504],
  [237, 0.094, 0.6155],
  [238, 0.109, 0.7045],
  [239, 0.122, 0.7755],
  [240, 0.133, 0.835],
  [241, 0.1425, 0.884],
  [242, 0.1505, 0.927],
  [243, 0.1575, 0.964],
  [244, 0.164, 0.996],
  [245, 0.1695, 1.023],
  [246, 0.1745, 1.0475],
  [247, 0.1785, 1.0685],
  [248, 0.183, 1.087],
  [249, 0.187, 1.103],
  [250, 0.19, 1.1175],
  [251, 0.1935, 1.13],
  [252, 0.196, 1.1405],
  [253, 0.1985, 1.15],
  [254, 0.201, 1.1575],
  [255, 0.203, 1.1645],
  [256, 0.205, 1.17],
  [257, 0.2065, 1.1745],
  [258, 0.208, 1.1785],
  [259, 0.2095, 1.181],
  [260, 0.2105, 1.183],
  [261, 0.2115, 1.184],
  [264, 0.211, 1.1835],
] as const;
const drawStart = draw.map(([f, start]) => [f, start] as const);
const drawEnd = draw.map(([f, , end]) => [f, end] as const);
const movingCut = [
  [420, 0.1835],
  [425, 0.184],
  [430, 0.1885],
  [435, 0.2],
  [440, 0.2205],
  [450, 0.2925],
  [455, 0.3485],
  [460, 0.421],
  [465, 0.5095],
  [470, 0.614],
  [475, 0.722],
  [480, 0.827],
  [485, 0.9195],
  [486, 0.9365],
] as const;

export function bootLogoTrack(frame: number, contourFrame: number) {
  const cut = track(movingCut, contourFrame);
  const start = contourFrame < movingCut[0][0] ? track(drawStart, frame) : cut + 0.0275;
  const end = contourFrame < movingCut[0][0] ? track(drawEnd, frame) : cut + 1;
  return {
    offsetX: BOOT_LAYOUT.logoTravel * splitRemaining(
      frame - BOOT_TIMING.referenceLogoStart - BOOT_TIMING.logoFrames,
    ) - 2,
    start,
    length: Math.max(0, Math.min(1, end - start)),
    strokeWidth: track(
      [
        [229, 0.25],
        [230, 2.8],
        [231, 8],
        [232, 16],
        [233, 23.5],
        [234, 26],
      ],
      frame,
    ),
    symbolScale: track(
      [
        [246, 0],
        [247, 0.4],
        [248, 0.63],
        [249, 0.75],
        [250, 0.83],
        [251, 0.89],
        [252, 0.94],
        [254, 0.985],
        [256, 1],
      ],
      frame,
    ),
    plusX: track(
      [
        [246, 155],
        [247, 123.3],
        [248, 104],
        [249, 93.53],
        [250, 86.52],
        [251, 81.78],
        [252, 78.48],
        [254, 74.26],
        [256, 72.96],
        [260, 72.6],
      ],
      frame,
    ),
    minusX: track(
      [
        [246, 155],
        [247, 186.82],
        [248, 206.14],
        [249, 216.66],
        [250, 223.47],
        [251, 228.21],
        [252, 231.77],
        [254, 236.06],
        [256, 237.57],
        [260, 237.1],
      ],
      frame,
    ),
    minusWidth: track(
      [
        [246, 15],
        [256, 15],
        [257, 23],
        [258, 31],
        [259, 35.5],
        [260, 38],
        [262, 42],
        [264, 44],
        [268, 46],
      ],
      frame,
    ),
    plusAngle: track(
      [
        [255, 0],
        [256, -3],
        [257, -22],
        [258, -45],
        [259, -62],
        [260, -70],
        [262, -80],
        [265, -87],
        [270, -90],
      ],
      frame,
    ),
  };
}
