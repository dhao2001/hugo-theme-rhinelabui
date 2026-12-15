import { WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from "three";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";

/** Only beauty geometry is multisampled; the composer ping-pong buffers stay single-sample. */
export class MSAAScenePass extends RenderPass {
  target?: WebGLRenderTarget;
  samples = 0;
  private width: number;
  private height: number;
  private readonly buffer: WebGLRenderTarget;

  constructor(scene: Scene, camera: Camera, buffer: WebGLRenderTarget) {
    super(scene, camera);
    this.buffer = buffer;
    this.width = buffer.width;
    this.height = buffer.height;
  }

  setSamples(samples: number) {
    if (samples === this.samples) return;
    this.target?.dispose();
    this.target = undefined;
    this.samples = samples;
    if (!samples) return;
    this.target = this.buffer.clone();
    this.target.samples = samples;
    this.target.resolveDepthBuffer = false;
    this.target.texture.generateMipmaps = false;
    this.target.texture.name = "Rhine.scene-msaa";
    this.target.setSize(this.width, this.height);
  }

  override setSize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.target?.setSize(width, height);
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget) {
    if (!this.target) {
      super.render(renderer, writeBuffer, readBuffer, 0, false);
      return;
    }
    // Native resolve followed by the public GPU copy keeps multisampling out of
    // all post-processing targets, without touching renderer framebuffer state.
    super.render(renderer, writeBuffer, this.target, 0, false);
    renderer.initRenderTarget(readBuffer);
    renderer.copyTextureToTexture(this.target.texture, readBuffer.texture);
    renderer.setRenderTarget(readBuffer);
  }

  override dispose() {
    this.target?.dispose();
  }
}
