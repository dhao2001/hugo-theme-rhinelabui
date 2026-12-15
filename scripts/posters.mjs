// Keep the standalone entry point on the same preview-by-default CLI.
process.argv.splice(2, 0, "posters");
await import("./run.mjs");
