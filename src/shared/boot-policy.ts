// Shared by the head preflight and the shell; keep this dependency-free.
export const BOOT_SESSION_KEY = "rl-booted";
export type MotionPreference = "auto" | "reduced" | "full";
export function reducedMotion(preference: MotionPreference | undefined, systemReduced: boolean) {
  return preference === "reduced" || (preference !== "full" && systemReduced);
}
export function shouldPlayBoot(home: boolean, boot: "session" | "always" | "off", reduced: boolean) {
  if (!home || reduced || boot === "off") return false;
  if (boot === "always") return true;
  try { return sessionStorage.getItem(BOOT_SESSION_KEY) !== "1"; }
  catch { return true; } // Storage is optional, just as when recording completion.
}
