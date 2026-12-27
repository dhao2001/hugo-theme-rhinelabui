import { runSnapshot } from "../scripts/runtime/config.mjs";

export const getCapabilities = () => runSnapshot().capabilities;

export function capabilitySkip(name) {
  const caps = getCapabilities();
  switch (name) {
    case "hardware": return caps?.actual === "hardware" && caps.drawVerified ? false : "requires verified hardware";
    case "gpuTimer": return caps?.timer.verified ? false : "requires verified GPU timer";
    default: throw Error("Unknown capability: " + name);
  }
}
