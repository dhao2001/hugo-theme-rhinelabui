export const defaults = {
  renderer: "auto",
  browser: { headless: true, channel: null },
  renderers: {
    software: { args: ["--use-angle=swiftshader"] },
    hardware: { args: ["--enable-gpu"] },
  },
  tests: { concurrency: 1, timeoutMs: 300000 },
  artifacts: { directory: ".rhine/artifacts", keepTemporary: false },
  diagnostics: { revealHardware: false, saveRawData: false },
};
