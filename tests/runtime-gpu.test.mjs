import test from "node:test";
import assert from "node:assert/strict";
import { classifyRenderer, probe } from "../scripts/runtime/gpu.mjs";

test("software signatures take precedence over native vendor and API strings", () => {
  for (const name of ["ANGLE (Vulkan SwiftShader)", "llvmpipe", "softpipe", "WARP",
    "Microsoft Basic Render Driver", "Software Rasterizer", "Mesa swrast", "Intel Graphics (software)"]) {
    assert.equal(classifyRenderer(name), "software");
  }
});

test("unavailable, masked and identifiable hardware renderers remain distinct", () => {
  assert.equal(classifyRenderer(null, false), "unavailable");
  for (const name of [undefined, "", "WebKit WebGL", "ANGLE", "Mesa", "Vulkan", "Generic GPU", "NVIDIA", "ANGLE (Generic)"]) {
    assert.equal(classifyRenderer(name), "unknown");
  }
  for (const name of ["ANGLE (Intel, Intel Iris Graphics)", "AMD Radeon", "ANGLE (NVIDIA GeForce)", "Apple GPU", "Adreno", "Mali-G"]) {
    assert.equal(classifyRenderer(name), "hardware");
  }
});

test("timer verification cannot certify hardware and renderer details are opt-in", async () => {
  let closed = 0;
  const browser = { newPage: async () => ({
    evaluate: async () => ({ renderer: "SwiftShader", webgl2: true, drawVerified: true,
      timer: { supported: true, verified: true }, maxSamples: 4 }),
    close: async () => { closed++; },
  }) };
  const caps = await probe(browser);
  assert.equal(caps.actual, "software");
  assert.ok(!("renderer" in caps));
  assert.equal((await probe(browser, true)).renderer, "SwiftShader");
  assert.equal(closed, 2);
});
