import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { renderDimensions, type RenderQuality } from "./render-quality";

const rendererSize = new THREE.Vector2();

export function applyTextureQuality(
  root: THREE.Object3D,
  renderer: THREE.WebGLRenderer,
  quality: RenderQuality,
) {
  const maximum = Math.min(
    quality.anisotropy,
    renderer.capabilities.getMaxAnisotropy(),
  );
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(object.material)
      ? object.material
      : [object.material]) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture && !value.isRenderTargetTexture)
          textures.add(value);
      }
    }
  });
  for (const texture of textures) {
    if (texture.anisotropy === maximum) continue;
    texture.anisotropy = maximum;
    texture.needsUpdate = true;
  }
}

export function resizeQuality(
  renderer: THREE.WebGLRenderer,
  composer: EffectComposer,
  host: HTMLElement,
  width: number,
  height: number,
  quality: RenderQuality,
  superPerformance = false,
  resolutionScale = 1,
  dynamicLow = false,
) {
  const dimensions = renderDimensions(
    resolutionScale === 1 ? quality : { ...quality, scale: quality.scale * resolutionScale },
    width,
    height,
    1, // The shell's fixed viewport host is not a transformed reference stage.
    devicePixelRatio,
    renderer.capabilities.maxTextureSize,
    superPerformance && !dynamicLow ? 921_600 : 8_294_400,
  );
  renderer.getSize(rendererSize);
  const ratioChanged = renderer.getPixelRatio() !== dimensions.ratio;
  const sizeChanged = rendererSize.x !== width || rendererSize.y !== height;
  if (ratioChanged || sizeChanged) {
    // setPixelRatio internally calls setSize, clearing the canvas at the old
    // dimensions first. Commit both values together and retain the CSS box.
    renderer.setDrawingBufferSize(width, height, dimensions.ratio);
    if (ratioChanged) composer.setPixelRatio(dimensions.ratio);
    if (sizeChanged) composer.setSize(width, height);
  }
  renderer.transmissionResolutionScale = quality.transmission;
  host.dataset.renderQuality = JSON.stringify({
    ...dimensions,
    transmission: quality.transmission,
    anisotropy: Math.min(
      quality.anisotropy,
      renderer.capabilities.getMaxAnisotropy(),
    ),
    superPerformance,
    resolutionScale,
  });
  return dimensions;
}

