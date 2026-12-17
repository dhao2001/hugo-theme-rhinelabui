type Widths = { start: number; center: number; end: number };

export function selectHudTier(width: number, gap: number, rows: Widths[]): number {
  const tier = rows.findIndex(({ start, center, end }) => {
    const required = center ? center + 2 * (Math.max(start, end) + gap) : start + gap + end;
    return required <= width - 1;
  });
  return tier < 0 ? 4 : tier;
}

const widthOf = (element: Element) => element.getBoundingClientRect().width;

function measure(hud: HTMLElement, floating: boolean, portrait: boolean): Widths[] {
  const host = document.createElement("div");
  host.className = "rl-hud-probes";
  host.inert = true;
  const template = hud.cloneNode(true) as HTMLElement;
  template.removeAttribute("id");
  template.className = "rl-hud-row";
  template.removeAttribute("data-rl-hud-tier");
  for (const node of template.querySelectorAll("[id],[data-rl-action],[href]")) {
    node.removeAttribute("id");
    node.removeAttribute("data-rl-action");
    node.removeAttribute("href");
  }
  if (floating) template.querySelector(".rl-powered")?.remove();
  // A hidden clock may have empty spans, or still contain rolling digits.
  const clock = template.querySelector(".rl-clock");
  if (clock) clock.innerHTML = "<span>88</span>:<span>88</span>:<span>88</span>";
  template.querySelector(".rl-copy-tight")?.classList.remove("rl-copy-tight");
  if (portrait) {
    template.querySelector(".rl-footer-custom")?.remove();
    host.append(template);
  } else {
    for (let i = 0; i < 4; i++) {
      const row = template.cloneNode(true) as HTMLElement;
      row.dataset.rlHudTier = String(i);
      host.append(row);
    }
  }
  hud.after(host);
  try {
    return Array.from(host.children, row => {
      const [start, center, end] = row.children;
      return { start: widthOf(start), center: widthOf(center), end: widthOf(end) };
    });
  } finally {
    host.remove();
  }
}

export function mountHudFit(hud: HTMLElement) {
  const root = document.documentElement;
  const screen = matchMedia("screen");
  const portrait = matchMedia("(orientation: portrait) and (max-width: 599px)");
  const powered = hud.querySelector(".rl-powered");
  const copy = hud.querySelector(".rl-footer-copy");
  const mode = () => [root.dataset.rlKind, ...["rl-live", "rl-lite", "rl-listview"].map(c => root.classList.contains(c))].join("/");
  let previous = mode();
  let pending = false;

  function solve() {
    pending = false;
    const card = screen.matches && root.matches('[data-rl-kind="home"]:is(.rl-live,.rl-lite):not(.rl-listview)');
    if (!card || portrait.matches) {
      delete hud.dataset.rlHudTier;
      hud.classList.remove("rl-hud-empty");
      if (!card || !copy) return;
    }
    const css = getComputedStyle(hud);
    const width = widthOf(hud) - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
      - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth);
    const gap = parseFloat(css.columnGap);
    const floating = !!powered && getComputedStyle(powered).position === "fixed";
    const rows = measure(hud, floating, portrait.matches);
    if (portrait.matches) {
      copy?.classList.toggle("rl-copy-tight", rows[0].center > width);
      return;
    }
    const tier = selectHudTier(width, gap, rows);
    powered?.classList.toggle("rl-floating", floating);
    hud.classList.toggle("rl-hud-empty", !(rows[tier] ?? rows[3]).center);
    if (hud.dataset.rlHudTier !== String(tier)) hud.dataset.rlHudTier = String(tier);
  }

  function schedule() {
    if (!pending) requestAnimationFrame(solve);
    pending = true;
  }
  let width = -1;
  new ResizeObserver(([entry]) => {
    if (width === entry.contentRect.width) return;
    width = entry.contentRect.width;
    schedule();
  }).observe(hud);
  new MutationObserver(() => {
    if (previous === mode()) return;
    previous = mode();
    schedule();
  }).observe(root, { attributeFilter: ["class", "data-rl-kind"] });
  for (const event of ["resize", "orientationchange"]) window.addEventListener(event, schedule);
  screen.addEventListener("change", schedule);
  document.fonts.ready.then(schedule);
  document.fonts.addEventListener("loadingdone", schedule);
  for (const badge of hud.querySelectorAll(".rl-footer-link-icon")) {
    badge.addEventListener("load", schedule);
    badge.addEventListener("error", schedule);
  }
  schedule();
}
