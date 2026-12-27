type Widths = { start: number; center: number; end: number };

const stackedTier = 5;

export function selectHudTier(width: number, gap: number, rows: Widths[], minTier = 0) {
  for (let tier = minTier; tier < Math.min(rows.length, stackedTier); tier++) {
    const { start, center, end } = rows[tier];
    const required = center ? start + center + end + 2 * gap : start + gap + end;
    if (required <= width - 1) {
      const symmetric = !center || center + 2 * (Math.max(start, end) + gap) <= width - 1;
      return { tier, symmetric };
    }
  }
  return { tier: stackedTier, symmetric: false };
}

const widthOf = (element: Element) => element.getBoundingClientRect().width;

function measure(hud: HTMLElement, floating: boolean): Widths[] {
  const host = document.createElement("div");
  host.className = "rl-hud-probes";
  host.inert = true;
  const template = hud.cloneNode(true) as HTMLElement;
  template.removeAttribute("id");
  template.className = "rl-hud-row";
  delete template.dataset.rlHudAlign;
  for (const node of template.querySelectorAll("[id],[data-rl-action],[href]")) {
    node.removeAttribute("id");
    node.removeAttribute("data-rl-action");
    node.removeAttribute("href");
  }
  const powered = template.querySelector(".rl-powered");
  if (floating) powered?.remove();
  else powered?.classList.remove("rl-floating");
  // A hidden clock may have empty spans, or still contain rolling digits.
  const clock = template.querySelector(".rl-clock");
  if (clock) clock.innerHTML = "<span>88</span>:<span>88</span>:<span>88</span>";
  for (let i = 0; i < stackedTier; i++) {
    const row = template.cloneNode(true) as HTMLElement;
    row.dataset.rlHudTier = String(i);
    host.append(row);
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
  const portraitPhone = matchMedia("(orientation: portrait) and (width < 600px)");
  const powered = hud.querySelector(".rl-powered");
  const mode = () => [root.dataset.rlKind, ...["rl-live", "rl-lite", "rl-listview"].map(c => root.classList.contains(c))].join("/");
  const cache = new Map<string, Widths[]>();
  let previous = mode();
  let pending = false;

  function solve() {
    pending = false;
    const card = screen.matches && root.matches('[data-rl-kind="home"]:is(.rl-live,.rl-lite):not(.rl-listview)');
    if (!card) {
      delete hud.dataset.rlHudTier;
      hud.classList.remove("rl-hud-empty");
      delete hud.dataset.rlHudAlign;
      powered?.classList.remove("rl-floating");
      return;
    }
    const css = getComputedStyle(hud);
    const width = widthOf(hud) - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
      - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth);
    const gap = parseFloat(css.columnGap);
    const floating = !!powered && getComputedStyle(powered).position === "fixed";
    const key = `${floating}|${css.fontSize}|${css.letterSpacing}|${css.getPropertyValue("--rl-info-gap")}|${gap}`;
    let rows = cache.get(key);
    if (!rows) {
      rows = measure(hud, floating);
      cache.set(key, rows);
    }
    const { tier, symmetric } = selectHudTier(width, gap, rows, portraitPhone.matches ? 3 : 0);
    hud.dataset.rlHudAlign = symmetric ? "center" : "gap";
    powered?.classList.toggle("rl-floating", floating);
    hud.classList.toggle("rl-hud-empty", !(rows[tier] ?? rows[stackedTier - 1]).center);
    if (hud.dataset.rlHudTier !== String(tier)) hud.dataset.rlHudTier = String(tier);
  }

  function schedule() {
    if (!pending) requestAnimationFrame(solve);
    pending = true;
  }
  function invalidate() {
    cache.clear();
    schedule();
  }
  let width = -1;
  new ResizeObserver(([entry]) => {
    if (width === entry.contentRect.width) return;
    width = entry.contentRect.width;
    schedule();
  }).observe(hud);
  new MutationObserver(() => {
    const next = mode();
    if (previous === next) return;
    previous = next;
    invalidate();
  }).observe(root, { attributeFilter: ["class", "data-rl-kind"] });
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node instanceof Element && (node.tagName === "STYLE" || node.matches("link[rel~='stylesheet']"))) {
          invalidate();
          return;
        }
      }
    }
  }).observe(document.head, { childList: true });
  window.addEventListener("orientationchange", schedule);
  document.addEventListener("rl:navigate", invalidate);
  screen.addEventListener("change", schedule);
  document.fonts.ready.then(invalidate);
  document.fonts.addEventListener("loadingdone", invalidate);
  for (const badge of hud.querySelectorAll(".rl-footer-link-icon")) {
    badge.addEventListener("load", invalidate);
    badge.addEventListener("error", invalidate);
  }
  schedule();
}
