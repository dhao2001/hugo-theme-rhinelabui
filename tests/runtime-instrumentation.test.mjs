import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { instrumentBoot, instrumentScene, instrumentLoader } from "../scripts/instrumentation/boot-prepare.mjs";
import { projectPath } from "../scripts/runtime/paths.mjs";

test("measurement hooks cover the current scene, lighting and GLTFLoader in memory", async () => {
  const bundle = await instrumentBoot(projectPath("src"), { intro: true, glCalls: true });
  for (const stage of ["module eval", "GLB parse", "PMREM fromScene", "scene constructor",
    "scene load", "initialize", "hidden frame", "GPU drain", "calibration", "warm"]) {
    for (const edge of ["start", "end"]) assert.ok(bundle.includes(`measure:${stage} ${edge}`), stage);
  }
  assert.match(bundle, /cinematic = false/);
});

test("missing loader, method or intro anchors fail explicitly", async () => {
  const scene = await readFile(projectPath("src/scene/index.ts"), "utf8");
  assert.throws(() => instrumentLoader(""), /parse anchor missing/);
  assert.throws(() => instrumentScene(scene.replace("async warmTier", "async different")), /anchor missing: warm/);
  assert.throws(() => instrumentScene(scene.replace("time = 60, distant", "time = 0, distant"), true), /anchor missing/);
});
