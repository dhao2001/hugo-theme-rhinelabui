import { reducedMotion, shouldPlayBoot } from "../shared/boot-policy";
import type { MotionPreference } from "../shared/boot-policy";
import type { Config } from "./settings";

// Inlined in <head>: no imports or network waits survive the independent bundle.
try {
  const config = JSON.parse(document.getElementById("rl-config")!.textContent!) as Config;
  let motion: MotionPreference | undefined;
  try { motion = JSON.parse(localStorage.getItem("rl-settings") || "{}").motion; } catch { /* Optional storage. */ }
  if (shouldPlayBoot(document.documentElement.dataset.rlKind === "home", config.boot,
    reducedMotion(motion, matchMedia("(prefers-reduced-motion: reduce)").matches))) {
    document.documentElement.classList.add("rl-boot-pending");
  }
} catch { /* Keep the server-rendered content visible if preflight cannot run. */ }
