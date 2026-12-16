/** Rendering controls are independent of lighting, materials and animation. */
export type RenderQuality = {
  scale: number;
  pixelRatio: number;
  shadows: number;
  aoSamples: number;
  aoResolution: number;
  depthOfField: number;
  transmission: number;
  anisotropy: number;
  msaa: 0 | 2 | 4;
};

import type { AntialiasPreference, QualityLevel } from "../shared/contract";
export const qualityPresets: Record<QualityLevel, RenderQuality> = {
  high: { scale: 100, pixelRatio: 1.5, shadows: 2048, aoSamples: 32, aoResolution: 1, depthOfField: 100, transmission: 1, anisotropy: 16, msaa: 4 },
  medium: { scale: 100, pixelRatio: 1.5, shadows: 1024, aoSamples: 16, aoResolution: .5, depthOfField: 0, transmission: .75, anisotropy: 8, msaa: 4 },
  low: { scale: 100, pixelRatio: 1, shadows: 0, aoSamples: 0, aoResolution: .5, depthOfField: 0, transmission: .5, anisotropy: 4, msaa: 0 },
};
/** Low bypasses the composer entirely. SMAA and off never allocate scene MSAA. */
export function sceneSamples(quality: RenderQuality, preference: AntialiasPreference, direct: boolean, maxSamples: number) {
  if (direct) return 0;
  const requested = preference === "auto" ? quality.msaa : preference === "4x" ? 4 : preference === "2x" ? 2 : 0;
  return Math.min(requested, maxSamples);
}

export function renderDimensions(
  quality: RenderQuality,
  width: number,
  height: number,
  stageScale: number,
  deviceRatio: number,
  maxTextureSize: number,
  pixelBudget = 8_294_400,
) {
  const requested =
    (Math.min(deviceRatio, quality.pixelRatio) * stageScale * quality.scale) /
    100;
  // Bound all full-resolution postprocessing targets to 8.3 MP and device limits.
  const ratio = Math.min(
    requested,
    Math.sqrt(pixelBudget / Math.max(1, width * height)),
    maxTextureSize / Math.max(1, width, height),
  );
  return {
    ratio,
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
    limited: ratio < requested - 0.0001,
  };
}
