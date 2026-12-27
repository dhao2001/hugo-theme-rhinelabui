// Shared pure math and interpolation helpers used across shell, scene, and boot bundles.
export type Knot = readonly [number, number];

export const pad = (value: number) => String(value).padStart(2, "0");

export function smoothstep(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

export function smootherstep(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * t * (t * (6 * t - 15) + 10);
}

// Monotone cubic Hermite interpolation preserving measured speeds without overshoot.
// Boot tracks extrapolate endpoint slopes from secants; decryption clamps endpoint slopes to zero.
export function sampleHermite(keys: readonly Knot[], value: number, zeroEndpoints = false): number {
  if (value <= keys[0][0]) return keys[0][1];
  const last = keys.length - 1;
  if (value >= keys[last][0]) return keys[last][1];
  const slope = (i: number) =>
    (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]);
  const tangent = (i: number) => {
    if (i === 0) return zeroEndpoints ? 0 : slope(0);
    if (i === last) return zeroEndpoints ? 0 : slope(last - 1);
    const a = slope(i - 1),
      b = slope(i);
    if (a * b <= 0) return 0;
    const h0 = keys[i][0] - keys[i - 1][0],
      h1 = keys[i + 1][0] - keys[i][0];
    const w0 = 2 * h1 + h0,
      w1 = h1 + 2 * h0;
    return (w0 + w1) / (w0 / a + w1 / b);
  };
  let i = 0;
  while (value > keys[i + 1][0]) i++;
  const h = keys[i + 1][0] - keys[i][0],
    t = (value - keys[i][0]) / h,
    t2 = t * t,
    t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * keys[i][1] +
    (t3 - 2 * t2 + t) * h * tangent(i) +
    (-2 * t3 + 3 * t2) * keys[i + 1][1] +
    (t3 - t2) * h * tangent(i + 1)
  );
}
