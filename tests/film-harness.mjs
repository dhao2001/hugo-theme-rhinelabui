import assert from "node:assert/strict";

export async function exposeScene(page) {
  await page.route(/\/scene\.[^/?]+\.js$/, route => route.fulfill({
    contentType: "text/javascript",
    body: `import mount from ${JSON.stringify(route.request().url() + "?original")};
      export default async (...args) => window.scene = await mount(...args);`,
  }));
}

// Install after reveal. The browser discards its default buffer after compositing.
// Sample synchronously on submission, and separately flag clears without a repaint.
export function monitorFrames() {
  const { renderer, gpu } = window.scene;
  const gl = renderer.getContext();
  const canvas = renderer.domElement;
  const probe = window.film = { frames: [], gaps: [] };
  let dirty = false;
  function invalidate(reason) {
    if (dirty) return;
    dirty = true;
    queueMicrotask(() => {
      if (dirty) probe.gaps.push({ after: probe.frames.length, reason });
    });
  }
  for (const axis of ["width", "height"]) {
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, axis);
    Object.defineProperty(canvas, axis, {
      get, set(value) { set.call(this, value); invalidate(axis); },
    });
  }
  const clear = gl.clear;
  gl.clear = function (mask) {
    if ((mask & gl.COLOR_BUFFER_BIT) && !gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)) invalidate("clear");
    clear.call(this, mask);
  };
  const end = gpu.end;
  let pixels;
  gpu.end = function (...args) {
    end.apply(this, args);
    dirty = false;
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    if (pixels?.length !== width * height * 4) pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let min = 255, max = 0, sum = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const luma = .2126 * pixels[i] + .7152 * pixels[i+1] + .0722 * pixels[i+2];
      min = Math.min(min, luma);
      max = Math.max(max, luma);
      sum += luma;
    }
    probe.frames.push({ min, max, mean: sum / (width * height), error: gl.getError(),
      level: scene.getQuality().level, theme: scene.themeAmount, drag: !!scene.dragTrack,
      paused: scene.paused, width, height });
  };
}

export function assertDraws({ frames, gaps }, minimumContrast = 8) {
  assert.deepEqual(gaps, [], "a default-buffer clear must have a replacement draw in the same task");
  assert.ok(frames.length > 0, "monitor observed WebGL submissions");
  for (const [i, frame] of frames.entries()) {
    assert.equal(frame.error, 0);
    assert.ok(frame.mean > 3 && frame.mean < 252 && frame.max - frame.min > minimumContrast,
      `blank frame ${i} ${JSON.stringify(frame)}`);
  }
}
