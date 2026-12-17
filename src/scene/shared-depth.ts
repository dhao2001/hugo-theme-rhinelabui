// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from 'three';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { BokehPass, type BokehPassParameters } from 'three/addons/postprocessing/BokehPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** Emit BokehPass's original packed HalfFloat depth alongside the AO normal.
 * A raw hardware depth texture has different precision; do not substitute it.
 * The local three revision uses _renderOverride as the normal-pass extension.
 */
export class SharedDepthAO extends SSAOPass {
  private packed: THREE.Texture;
  private sharing = true;
  private savedColor = new THREE.Color();
  private depthClear = new Float32Array([1, 1, 1, 1]);
  constructor(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, kernel = 32) {
    super(scene, camera, width, height, kernel);
    // Multiplying AO after fog would draw dark seams back onto invisible
    // cards. Fade occlusion to neutral using the same view depth.
    this.ssaoMaterial.uniforms.archiveFog = { value: new THREE.Vector2() };
    this.ssaoMaterial.fragmentShader = 'uniform vec2 archiveFog;\n' + this.ssaoMaterial.fragmentShader
      .replace('float viewZ = getViewZ( depth );', `
        float viewZ = getViewZ( depth );
        if (-viewZ >= archiveFog.y) { gl_FragColor = vec4(1.); return; }`)
      .replace('1.0 - occlusion',
        '1.0 - occlusion * (1.0 - smoothstep(archiveFog.x, archiveFog.y, -viewZ))');
    // Both intermediates store a single linear occlusion factor. Expand it
    // only at the final multiply, fading to white during the Film handoff.
    for (const target of [this.ssaoRenderTarget, this.blurRenderTarget]) {
      target.depthBuffer = false;
      target.texture.format = THREE.RedFormat;
    }
    this.copyMaterial.fragmentShader = `
      uniform sampler2D tDiffuse;
      uniform float opacity;
      varying vec2 vUv;
      void main() {
        float ao = texture2D(tDiffuse, vUv).r;
        gl_FragColor = vec4(vec3(mix(1., ao, opacity)), 1.);
      }`;
    // A linear tap at ±1.5 averages texels ±1 and ±2. Taking the outer
    // product of weights [2,1,2] preserves the 5x5 box in nine taps.
    this.blurMaterial.fragmentShader = `
      uniform sampler2D tDiffuse;
      uniform vec2 resolution;
      varying vec2 vUv;
      void main() {
        vec2 stepUV = 1.5 / resolution;
        float sum = 0.;
        for (int i = -1; i <= 1; ++i)
          for (int j = -1; j <= 1; ++j) {
            vec2 uv = vUv + vec2(i, j) * stepUV;
            sum += texture2D(tDiffuse, uv).r * float((1 + abs(i)) * (1 + abs(j)));
          }
        gl_FragColor = vec4(sum / 25.);
      }`;
    this.packed = this.normalRenderTarget.texture.clone();
    this.packed.name = 'Archive.packedDepth';
    this.normalRenderTarget.textures.push(this.packed);
    this.normalMaterial.onBeforeCompile = shader => {
      if (!this.sharing) return;
      shader.vertexShader = 'varying vec2 vArchiveZW;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvArchiveZW = gl_Position.zw;');
      shader.fragmentShader = 'varying vec2 vArchiveZW;\nlayout(location = 1) out vec4 archivePackedDepth;\n#include <packing>\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'void main() {\narchivePackedDepth = packDepthToRGBA(0.5 * vArchiveZW.x / vArchiveZW.y + 0.5);');
    };
    this.normalMaterial.customProgramCacheKey = () => `archive-normal-packed-depth-v1-${this.sharing}`;
  }
  render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget, delta: number, mask: boolean) {
    const fog = this.scene.fog;
    if (fog instanceof THREE.Fog) this.ssaoMaterial.uniforms.archiveFog.value.set(fog.near, fog.far);
    const hidden: THREE.Object3D[] = [];
    this.scene.traverseVisible(object => { if (object.userData.excludeFromAO) hidden.push(object); });
    for (const object of hidden) object.visible = false;
    try { super.render(renderer, write, read, delta, mask); }
    finally { for (const object of hidden) object.visible = true; }
  }
  setSharing(enabled: boolean) {
    if (enabled === this.sharing) return;
    this.normalRenderTarget.dispose();
    this.sharing = enabled;
    this.normalRenderTarget.textures.length = 1;
    if (enabled) this.normalRenderTarget.textures.push(this.packed);
    this.normalMaterial.needsUpdate = true;
  }
  _renderOverride(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget, color: THREE.ColorRepresentation, alpha: number) {
    renderer.getClearColor(this.savedColor);
    const savedAlpha = renderer.getClearAlpha(), autoClear = renderer.autoClear;
    const override = this.scene.overrideMaterial;
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    renderer.setClearColor(color, alpha);
    renderer.clear();
    // AO's normal clear remains unchanged; the packed depth background is white.
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (this.sharing) gl.clearBufferfv(gl.COLOR, 1, this.depthClear);
    this.scene.overrideMaterial = material;
    try { renderer.render(this.scene, this.camera); }
    finally {
      this.scene.overrideMaterial = override;
      renderer.autoClear = autoClear;
      renderer.setClearColor(this.savedColor, savedAlpha);
    }
  }
}

export class SharedDepthBokeh extends BokehPass {
  private width = 1;
  private height = 1;
  private quad: FullScreenQuad;
  constructor(scene: THREE.Scene, camera: THREE.Camera, params: BokehPassParameters, private source: () => SharedDepthAO) {
    super(scene, camera, params);
    // r183 renamed the override material, while @types still exposes the
    // public name. Precompile the exact packed-depth variant used by render().
    this.materialDepth = (this as unknown as { _materialDepth: THREE.MeshDepthMaterial })._materialDepth;
    // The tilted cassette extends about one world unit either side of
    // its centre. Keep that entire depth interval in focus at inspection.
    this.materialBokeh.uniforms.focusRange = { value: 0 };
    this.materialBokeh.fragmentShader = 'uniform float focusRange;\n' +
      this.materialBokeh.fragmentShader
        .replace('factor * aperture', 'max(abs(factor) - focusRange, 0.) * aperture')
        // Once both lens and Film offsets vanish, all 41 samples coincide.
        // Keep the final colour wash in Visit.installFocus outside this branch.
        .replace('vec4 col = vec4( 0.0 );', `
          if (all(equal(dofblur, vec2(0.)))) {
            gl_FragColor = texture2D(tColor, vUv);
          } else {
            vec4 col = vec4(0.);`)
        .replace('gl_FragColor = col / 41.0;', 'gl_FragColor = col / 41.0; }');
    this.quad = new FullScreenQuad(this.materialBokeh);
  }
  setSize(width: number, height: number) { super.setSize(width, height); this.width = width; this.height = height; }
  render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget, delta: number, mask: boolean) {
    const ao = this.source(), uniforms = this.uniforms as Record<string, {value: any}>;
    // Lower resolution AO must retain the original full resolution depth pass.
    if (!ao.enabled || !ao.normalRenderTarget.textures[1] || ao.width !== this.width || ao.height !== this.height) {
      return super.render(renderer, write, read, delta, mask);
    }
    const originalDepth = uniforms.tDepth.value;
    uniforms.tDepth.value = ao.normalRenderTarget.textures[1];
    uniforms.tColor.value = read.texture;
    uniforms.nearClip.value = (this.camera as THREE.PerspectiveCamera).near;
    uniforms.farClip.value = (this.camera as THREE.PerspectiveCamera).far;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : write);
    if (!this.renderToScreen) renderer.clear();
    try { this.quad.render(renderer); }
    finally { uniforms.tDepth.value = originalDepth; renderer.autoClear = autoClear; }
  }
  dispose() { super.dispose(); this.quad.dispose(); }
}
