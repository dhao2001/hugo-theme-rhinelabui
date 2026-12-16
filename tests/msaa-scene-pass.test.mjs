import test from "node:test";
import assert from "node:assert/strict";
import { HalfFloatType, PerspectiveCamera, Scene, WebGLRenderTarget } from "three";
import { qualityPresets, sceneSamples } from "../src/scene/render-quality.ts";
import { MSAAScenePass } from "../src/scene/msaa-scene-pass.ts";

test("zero samples leave the scene target unallocated, including resize and disposal", () => {
  const buffer = new WebGLRenderTarget(320, 180, { type: HalfFloatType });
  const pass = new MSAAScenePass(new Scene(), new PerspectiveCamera(), buffer);
  assert.equal(pass.samples, 0);
  assert.equal(pass.target, undefined);
  pass.setSize(1920, 1080);
  pass.setSamples(0);
  assert.equal(pass.target, undefined, "low/off must not allocate an unused scene target");
  pass.dispose();
  assert.equal(pass.target, undefined);
  assert.equal(buffer.samples, 0);
  buffer.dispose();
});

test("scene MSAA supports 2/4 samples and physical dimensions without multisampling the composer", () => {
  const buffer = new WebGLRenderTarget(320, 180, { type: HalfFloatType });
  const pass = new MSAAScenePass(new Scene(), new PerspectiveCamera(), buffer);
  pass.setSize(960, 540);
  pass.setSamples(2);
  assert.equal(pass.samples, 2);
  assert.equal(pass.target.samples, 2);
  assert.deepEqual([pass.target.width, pass.target.height], [960, 540], "activation keeps a prior resize");
  assert.equal(pass.target.texture.type, buffer.texture.type);
  assert.equal(pass.target.texture.generateMipmaps, false, "must not be classified as transmission capture");
  assert.equal(pass.target.resolveDepthBuffer, false, "AO/Bokeh own their depth; no unused depth resolve");
  assert.notEqual(pass.target.texture, buffer.texture);
  assert.equal(buffer.samples, 0);
  pass.setSamples(4);
  assert.equal(pass.samples, 4);
  assert.equal(pass.target.samples, 4);
  pass.setSize(1920, 1080);
  assert.deepEqual([pass.target.width, pass.target.height], [1920, 1080]);
  assert.deepEqual([buffer.width, buffer.height], [320, 180]);
  let disposed = 0;
  pass.target.addEventListener("dispose", () => disposed++);
  pass.setSamples(0);
  assert.equal(pass.samples, 0);
  assert.equal(pass.target, undefined, "turning AA off releases the MSAA target");
  assert.equal(disposed, 1);
  pass.setSize(640, 360);
  pass.setSamples(2);
  assert.deepEqual([pass.target.width, pass.target.height], [640, 360], "reactivation uses the latest size");
  let finalDisposed = false;
  pass.target.addEventListener("dispose", () => finalDisposed = true);
  pass.dispose();
  assert.equal(pass.target, undefined);
  assert.equal(pass.samples, 0);
  assert.equal(finalDisposed, true);
  assert.equal(buffer.samples, 0);
  buffer.dispose();
});

for (const samples of [0, 2, 4]) {
  test(`${samples} scene samples ${samples ? "resolve and copy" : "use RenderPass directly"} without a composer swap`, () => {
    const scene = new Scene(), camera = new PerspectiveCamera();
    const read = new WebGLRenderTarget(32, 18, { type: HalfFloatType });
    const write = read.clone();
    const pass = new MSAAScenePass(scene, camera, read);
    pass.setSamples(samples);
    const calls = [];
    const renderer = {
      autoClear: true, autoClearColor: true, autoClearDepth: true, autoClearStencil: true,
      setRenderTarget(target) { calls.push(["target", target]); },
      clear(...flags) { calls.push(["clear", ...flags]); },
      render(renderedScene, renderedCamera) { calls.push(["render", renderedScene, renderedCamera]); },
      initRenderTarget(target) { calls.push(["init", target]); },
      copyTextureToTexture(source, destination) { calls.push(["copy", source, destination]); },
    };
    pass.render(renderer, write, read);
    assert.deepEqual(calls, samples ? [
      ["target", pass.target], ["clear", true, true, true], ["render", scene, camera],
      ["init", read], ["copy", pass.target.texture, read.texture], ["target", read],
    ] : [
      ["target", read], ["clear", true, true, true], ["render", scene, camera],
    ]);
    assert.equal(pass.target?.samples ?? 0, samples);
    assert.equal(renderer.autoClear, true);
    assert.equal(pass.needsSwap, false);
    assert.equal(read.samples, 0);
    assert.equal(write.samples, 0);
    pass.dispose(); read.dispose(); write.dispose();
  });
}


test("SMAA excludes scene MSAA and manual MSAA ignores automatic sample reductions", () => {
  const quality = { ...qualityPresets.medium, msaa: 2 };
  assert.equal(sceneSamples(quality, "auto", false, 8), 2);
  assert.equal(sceneSamples(quality, "4x", false, 8), 4);
  assert.equal(sceneSamples(quality, "4x", false, 2), 2);
  assert.equal(sceneSamples(qualityPresets.high, "2x", false, 8), 2);
  for (const preference of ["smaa", "off"])
    assert.equal(sceneSamples(qualityPresets.high, preference, false, 8), 0);
  for (const preference of ["auto", "4x", "2x", "smaa", "off"])
    assert.equal(sceneSamples(qualityPresets.low, preference, true, 8), 0);
});
