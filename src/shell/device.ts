export function liteEffects(full: "on" | "off" | "auto", compact: boolean) {
  return full === "off" || (full === "auto" && compact);
}

// The inline preflight and Settings must agree on the default home view.
export function compactScreen() {
  return matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;
}
