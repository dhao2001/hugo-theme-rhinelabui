// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import type { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import type { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { SharedDepthAO } from "./shared-depth";
import type { CardAppearance } from "./appearance";
import type { RenderQuality } from "./render-quality";
import type { QualityLevel } from "../shared/contract";
import { smootherstep as ease } from "../shared/math";

/** Resume in a fresh task after a paint; hidden tabs must not wait for a suspended RAF. */
export function yieldPreparation(): Promise<void> {
  // The supported ES2022 library has no Promise.withResolvers().
  return new Promise<void>(resolve => {
    if (document.hidden) setTimeout(resolve, 0);
    else {
      const resume = () => {
        cancelAnimationFrame(frame);
        document.removeEventListener("visibilitychange", resume);
        setTimeout(resolve, 0);
      };
      const frame = requestAnimationFrame(resume);
      document.addEventListener("visibilitychange", resume);
    }
  });
}

export function tierVariantKey(level: QualityLevel, quality: RenderQuality): string {
  return [level, quality.shadows > 0, quality.aoSamples, quality.depthOfField].join(":");
}

export interface TierCompileHost {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly model: THREE.Group;
  readonly appearance: CardAppearance;
  readonly bokeh: BokehPass;
  readonly activeLevel: QualityLevel;
  readonly liftValue: number;
  readonly disposed: boolean;
  readonly compileMaterials: THREE.Material[];
  setSuperPerformance(enabled: boolean): void;
  modelClarity(): number;
}

/** Freeze material variants for compileAsync: live renders must not replace
 * the currentProgram that Three polls while an asynchronous compile is pending. */
export async function compileTierVariant(
  host: TierCompileHost,
  level: QualityLevel,
  quality: RenderQuality,
): Promise<boolean> {
  const started = performance.now();
  const parallelShaderCompile = host.renderer.extensions.has("KHR_parallel_shader_compile");
  performance.mark("rl:prepare compile start", { detail: { level, parallelShaderCompile } });
  const direct = level === "low";
  // Three r183 chooses ACES and display encoding only for the default
  // framebuffer or a display target. Mirror the latter in a 1px scratch
  // target, keeping both program submissions off the live buffers.
  const linear = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const display = Object.assign(new THREE.WebGLRenderTarget(1, 1), { isXRRenderTarget: true });
  display.texture.colorSpace = host.renderer.outputColorSpace;
  const work: { scene: THREE.Scene; camera: THREE.Camera; target: THREE.WebGLRenderTarget; lighting?: THREE.Scene }[] = [];
  const geometry = new THREE.PlaneGeometry(2, 2);
  const post = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const variants = new THREE.Scene();
  const snapshot = (source: THREE.Scene, transmissionBackfaces = false) => {
    // Object3D.clone JSON-serializes userData, including our environment target.
    // Compile snapshots need none of that application state.
    const userData = new Map<THREE.Object3D, THREE.Object3D["userData"]>();
    source.traverse(object => { userData.set(object, object.userData); object.userData = {}; });
    let copy: THREE.Scene;
    try { copy = source.clone(true); }
    finally { for (const [object, value] of userData) object.userData = value; }
    const materials = new Map<THREE.Material, THREE.Material>();
    copy.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const cloneMaterial = (material: THREE.Material) => {
        let clone = materials.get(material);
        if (!clone) {
          if (material instanceof THREE.ShaderMaterial) {
            const uniforms = material.uniforms;
            material.uniforms = {};
            try { clone = material.clone(); }
            finally { material.uniforms = uniforms; }
            const shaderClone = clone as THREE.ShaderMaterial;
            shaderClone.uniforms = uniforms;
          } else clone = material.clone();
          // PhysicalMaterial.copy resets custom defines such as RHINE_RACK.
          if (material instanceof THREE.MeshStandardMaterial && clone instanceof THREE.MeshStandardMaterial)
            clone.defines = { ...material.defines };
          clone.onBeforeCompile = material.onBeforeCompile;
          clone.customProgramCacheKey = material.customProgramCacheKey.bind(material);
          // Opaque DoubleSide glass is also drawn BackSide into the linear
          // transmission capture; Three.compile only handles transparent sides.
          if (transmissionBackfaces && clone instanceof THREE.MeshPhysicalMaterial &&
              clone.transmission > 0 && clone.side === THREE.DoubleSide) clone.side = THREE.BackSide;
          materials.set(material, clone);
          host.compileMaterials.push(clone);
        }
        return clone;
      };
      object.material = Array.isArray(object.material) ? object.material.map(cloneMaterial) : cloneMaterial(object.material);
    });
    return copy;
  };
  const addOverride = (material: THREE.Material) => {
    host.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const mesh = object instanceof THREE.InstancedMesh ?
        new THREE.InstancedMesh(object.geometry, material, object.count) : new THREE.Mesh(object.geometry, material);
      variants.add(mesh);
    });
  };
  try {
    host.setSuperPerformance(direct);
    for (const amount of [0, 1]) {
      host.appearance.apply(host.model, amount);
      host.appearance.setClarity(host.model, amount);
      const renderTargets = direct ? [linear, display] : [linear];
      for (const renderTarget of renderTargets) {
        work.push({ scene: snapshot(host.scene), camera: host.camera, target: renderTarget });
      }
      work.push({ scene: snapshot(host.scene, true), camera: host.camera, target: linear });
    }
    if (quality.aoSamples) {
      // This temporary pass has its own packed-depth define. Changing
      // sharing on the live pass would dispose its MRT during compilation.
      const ao = new SharedDepthAO(host.scene, host.camera, 1, 1, quality.aoSamples);
      ao.setSharing(quality.aoResolution === 1 && quality.depthOfField > 0);
      addOverride(ao.normalMaterial);
      for (const material of [ao.ssaoMaterial, ao.blurMaterial, ao.copyMaterial])
        post.add(new THREE.Mesh(geometry, material));
      ao.dispose();
    }
    if (!direct) {
      addOverride(host.bokeh.materialDepth);
      post.add(new THREE.Mesh(geometry, host.bokeh.materialBokeh));
    }
    if (quality.shadows) {
      host.scene.traverse(object => {
        if (!(object instanceof THREE.Mesh) || !object.castShadow) return;
        object.customDepthMaterial ??= new THREE.MeshDepthMaterial();
        const material = object.material as THREE.Material;
        object.customDepthMaterial.side = material.shadowSide ?? (material.side === THREE.FrontSide ? THREE.BackSide : THREE.FrontSide);
        const mesh = object instanceof THREE.InstancedMesh ?
          new THREE.InstancedMesh(object.geometry, object.customDepthMaterial, object.count) :
          new THREE.Mesh(object.geometry, object.customDepthMaterial);
        variants.add(mesh);
      });
    }
    for (const pass of host.composer.passes) {
      if (pass instanceof OutputPass && !direct) {
        post.add(new THREE.Mesh(geometry, pass.material));
      }
    }
    work.push({ scene: snapshot(variants), camera: host.camera, target: linear, lighting: host.scene });
    const fullscreen = snapshot(post);
    fullscreen.traverse(mesh => {
      if (mesh instanceof THREE.Mesh && mesh.material instanceof THREE.RawShaderMaterial)
        mesh.material.defines = { SRGB_TRANSFER: "", ACES_FILMIC_TONE_MAPPING: "" };
    });
    work.push({ scene: fullscreen, camera: postCamera, target: linear });
  } finally {
    host.setSuperPerformance(host.activeLevel === "low");
    host.appearance.apply(host.model, ease(host.liftValue / .4));
    host.appearance.setClarity(host.model, host.modelClarity());
  }
  try {
    for (let index = 0; index < work.length; index++) {
      const item = work[index];
      await yieldPreparation();
      let compiling: Promise<unknown>;
      // Only KHR completion polling is asynchronous. Scene traversal, shader
      // submission/linking and drivers without KHR can still block this task.
      // Restore the visible tier before awaiting the returned Promise.
      const detail = { level, index, parallelShaderCompile };
      performance.mark("rl:prepare compile submit start", { detail });
      if (host.disposed) return false;
      const target = host.renderer.getRenderTarget();
      const shadows = host.renderer.shadowMap.enabled;
      try {
        host.renderer.shadowMap.enabled = quality.shadows > 0;
        host.renderer.setRenderTarget(item.target);
        compiling = host.renderer.compileAsync(item.scene, item.camera, item.lighting);
      } finally {
        host.renderer.shadowMap.enabled = shadows;
        host.renderer.setRenderTarget(target);
        performance.mark("rl:prepare compile submit end", { detail });
      }
      await compiling;
    }
  }
  finally {
    linear.dispose();
    display.dispose();
    geometry.dispose();
    variants.traverse(object => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
    variants.clear();
    post.clear();
  }
  performance.mark("rl:prepare compile end", { detail: {
    level, ms: performance.now() - started, programs: host.renderer.info.programs?.length ?? 0 } });
  return true;
}
