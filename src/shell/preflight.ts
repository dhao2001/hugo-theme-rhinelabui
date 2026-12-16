import { reducedMotion, shouldPlayBoot } from "../shared/boot-policy";
import { compactScreen } from "./device";
import type { Config, Preferences } from "./settings";

// Inlined in <head>: no imports or network waits survive the independent bundle.
try {
  const config = JSON.parse(document.getElementById("rl-config")!.textContent!) as Config;
  const html = document.documentElement;
  let values: Preferences = {};
  try { values = JSON.parse(localStorage.getItem("rl-settings") || "{}") ?? {}; } catch { /* Optional storage. */ }
  if (html.dataset.rlKind === "home") {
    if (shouldPlayBoot(true, config.boot, reducedMotion(values.motion, matchMedia("(prefers-reduced-motion: reduce)").matches))) {
      html.classList.add("rl-boot-pending");
    } else if (config.liveBackground !== "off" && !(values.listView ?? compactScreen())) {
      html.classList.add("rl-scene-pending");
    }
    // A failed module download must leave the server-rendered links usable.
    document.addEventListener("DOMContentLoaded", () => {
      if (!html.classList.contains("js")) html.classList.remove("rl-boot-pending", "rl-scene-pending");
    });
  }
} catch { /* Keep the server-rendered content visible if preflight cannot run. */ }
