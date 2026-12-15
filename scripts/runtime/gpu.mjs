export function classifyRenderer(renderer, webgl2 = true) {
  if (!webgl2) return "unavailable";
  if (!renderer) return "unknown";
  if (/swiftshader|llvmpipe|softpipe|\bwarp\b|microsoft basic render driver|software|swrast|lavapipe/i.test(renderer)) return "software";
  const families = /\b(geforce|quadro|radeon|adreno|mali|powervr|videocore|tegra)\b|apple (?:m\d|a\d|gpu)/i;
  const desktop = /nvidia [a-z]*[ -]?\d|nvidia (?:rtx|tesla)|intel.*(?:graphics|iris|arc|\buhd\b|\bhd\b)/i;
  if (families.test(renderer) || desktop.test(renderer)) return "hardware";
  return "unknown";
}

export async function probe(browser, revealHardware = false) {
  const page = await browser.newPage();
  try {
    const result = await page.evaluate(async () => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const timer = { supported: false, verified: false };
      if (!gl) return { webgl2: false, drawVerified: false, maxSamples: 0, timer };
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
      const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
      timer.supported = !!ext;
      const query = ext && gl.createQuery();
      if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      gl.clearColor(1, 0, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (query) gl.endQuery(ext.TIME_ELAPSED_EXT);
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const drawVerified = pixel.join() === "255,0,255,255" && gl.getError() === gl.NO_ERROR;
      if (query) {
        for (let i = 0; i < 50; i++) {
          await new Promise(resolve => setTimeout(resolve, 10));
          if (gl.isContextLost() || gl.getParameter(ext.GPU_DISJOINT_EXT)) break;
          if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
            timer.verified = gl.getQueryParameter(query, gl.QUERY_RESULT) > 0;
            break;
          }
        }
        gl.deleteQuery(query);
      }
      return { webgl2: true, drawVerified, renderer, timer, maxSamples: gl.getParameter(gl.MAX_SAMPLES) };
    });
    const { renderer, ...caps } = result;
    return { ...caps, actual: classifyRenderer(renderer, caps.webgl2), ...(revealHardware && { renderer }) };
  } finally { await page.close(); }
}

export function summary(caps) {
  return [
    `Requested renderer: ${caps.requested}`,
    `Actual renderer: ${caps.actual}`,
    `Fallback: ${caps.fallback ? "yes (" + caps.fallbackReason + ")" : "no"}`,
    `WebGL2 draw verified: ${caps.drawVerified}`,
    `GPU timer: supported=${caps.timer.supported}, verified=${caps.timer.verified}`,
    `MSAA maxSamples: ${caps.maxSamples}`,
  ].join("\n");
}
