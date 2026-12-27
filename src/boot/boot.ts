import { bootMotion } from "./boot-motion";
import { bootMarkContour } from "./brand";
import type { BootOptions } from "../shared/contract";
import { BootLettering } from "./boot-lettering";
import { BOOT_FRAMES, BOOT_LAYOUT } from "./boot-timing";
const ns = "http://www.w3.org/2000/svg";
const arc = (r: number, start: number, sweep: number, x = 960, y = 540) => {
  const point = (a: number) => `${x + Math.cos(a) * r},${y + Math.sin(a) * r}`;
  if (sweep >= Math.PI * 1.999)
    return `M${point(start)}A${r},${r} 0 1 1 ${point(start + Math.PI)}A${r},${r} 0 1 1 ${point(start + Math.PI * 2)}`;
  return `M${point(start)}A${r},${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${point(start + sweep)}`;
};

export class BootSequence {
  private nodes: Map<string, HTMLElement> = new Map();
  private contour: SVGPathElement;
  private letters: SVGTextElement;
  private plus: SVGPathElement;
  private minus: SVGPathElement;
  private brandLines: HTMLElement[];
  private scanPaths: SVGPathElement[];
  private orbitDots: SVGCircleElement[];
  private core: SVGCircleElement;
  private satellites: SVGCircleElement[];
  private caps: SVGCircleElement[];
  private companyInk: HTMLElement[];
  private authLettering: BootLettering;
  private authIdentity: string;
  private authScale = { identity: 1, request: 1, processing: 1 };
  private authScreen: keyof typeof this.authScale = "identity";
  private lastBootFrame = -1;
  constructor(private stage: HTMLElement, private options: BootOptions) {
    [
      ".rl-boot-boot-logo",
      ".rl-boot-auth-status",
      ".rl-boot-auth-line",
      ".rl-boot-auth-message",
      ".rl-boot-scan",
      ".rl-boot-scan > span",
      ".rl-boot-welcome",
      ".rl-boot-welcome-heading",
      ".rl-boot-welcome-panel",
      ".rl-boot-welcome-company",
      ".rl-boot-welcome-highlight",
      ".rl-boot-welcome-database",
      ".rl-boot-welcome-logo",
      ".rl-boot-brand",
      ".rl-boot-powered",
      ".rl-boot-background",
      ".rl-boot-background svg",
      ".rl-boot-boot-white",
    ].forEach((s) => this.nodes.set(s, stage.querySelector<HTMLElement>(s)!));
    const mark = stage.querySelector<SVGSVGElement>(".rl-boot-boot-logo svg")!;
    const original = mark.querySelector("path")!;
    this.contour = original;
    this.contour.setAttribute("d", bootMarkContour);
    this.contour.setAttribute("pathLength", "1");
    const symbols = mark.querySelector("path:not([pathLength])")!;
    this.plus = document.createElementNS(ns, "path");
    this.plus.setAttribute("d", "M44 70h50M69 45v50");
    this.minus = document.createElementNS(ns, "path");
    this.minus.setAttribute("d", "M219 70h44");
    [this.plus, this.minus].forEach((p) => {
      p.setAttribute("stroke", "currentColor");
      p.setAttribute("stroke-width", "15");
      mark.insertBefore(p, symbols);
    });
    symbols.remove();
    this.letters = mark.querySelector("text")!;
    this.letters.setAttribute("text-anchor", "start");
    this.letters.setAttribute("x", "20");
    this.brandLines = Array.from(
      stage.querySelector(".rl-boot-brand")!.children,
    ) as HTMLElement[];
    this.scanPaths = Array.from(
      stage.querySelectorAll<SVGPathElement>(".rl-boot-scan path"),
    );
    this.orbitDots = Array.from(
      stage.querySelectorAll<SVGCircleElement>(".rl-boot-scan .rl-boot-orbit-dot"),
    );
    this.core = stage.querySelector(".rl-boot-scan .rl-boot-scan-core")!;
    this.core.setAttribute("cx", "959.5");
    this.core.setAttribute("cy", "539.5");
    this.satellites = Array.from({ length: 6 }, () => {
      const dot = document.createElementNS(ns, "circle");
      dot.classList.add("rl-boot-satellite-dot");
      dot.setAttribute("fill", "var(--rl-ink)");
      dot.setAttribute("stroke", "none");
      // Draw beneath the core so its large flashes naturally cover the orbit.
      this.core.parentElement!.insertBefore(dot, this.core);
      return dot;
    });
    this.caps = ["var(--rl-ink)", "#fff"].map((fill) => {
      const cap = document.createElementNS(ns, "circle");
      cap.setAttribute("fill", fill);
      cap.setAttribute("stroke", "none");
      this.core.parentElement!.appendChild(cap);
      return cap;
    });
    this.companyInk = Array.from(
      stage.querySelectorAll<HTMLElement>(".rl-boot-welcome-company strong"),
    );
    this.companyInk.forEach((el) => {
      const ink = document.createElement("span");
      ink.textContent = el.textContent;
      el.replaceChildren(ink);
    });
    new BootLettering(this.brandLines[0], ["brand"], options.useLetteringArt).setText(options.brand.name);
    const brand = this.el(".rl-boot-brand");
    brand.style.opacity = "1";
    brand.style.transform = "none";
    // Bind after collecting the original ring paths. Phrase artwork also has
    // SVG paths, and must never be included in the scan's animated geometry.
    this.authIdentity = `ID CONFIRMED : ${options.operator}`;
    this.authLettering = BootLettering.auth(this.el(".rl-boot-auth-message"), this.authIdentity, options.useLetteringArt);
    const status = this.el(".rl-boot-auth-status");
    status.style.left = `${BOOT_LAYOUT.authLeft}px`;
    status.style.top = `${BOOT_LAYOUT.logoCenterY}px`;
    status.style.setProperty("--rl-boot-auth-font-size", `${BOOT_LAYOUT.authFontSize}px`);
    for (const [selector, key, text] of [
      [".rl-boot-scan > span", "permission", "PERMISSION AUTHORIZED"],
      [".rl-boot-welcome-heading", "welcome", "WELCOME TO"],
      [".rl-boot-welcome-database", "database", "INTERNAL DATABASE"],
    ] as const) new BootLettering(this.el(selector), [key], options.useLetteringArt).setText(text);
    this.companyInk.forEach((el) =>
      new BootLettering(el.querySelector("span")!, ["company"], options.useLetteringArt).setText(options.useLetteringArt ? "RHINE LAB.LLC." : options.brand.name),
    );
  }
  // Measure complete phrases in stage pixels only at mount and resize. The
  // padded glitch shares the processing scale, keeping its suffix stationary.
  fitAuth = () => {
    const line = this.el(".rl-boot-auth-line");
    const available = 1920 - BOOT_LAYOUT.authLeft - BOOT_LAYOUT.authRightMargin;
    const fit = (text: string) => Math.min(1, available / this.authLettering.measureLine(line, text));
    this.authScale.identity = fit(this.authIdentity);
    this.authScale.request = fit("REQUEST RECEIVED");
    this.authScale.processing = fit("START PROCESSING...");
    this.applyAuthScale();
  };
  private applyAuthScale() {
    this.el(".rl-boot-auth-line").style.setProperty("--rl-boot-auth-scale", String(this.authScale[this.authScreen]));
  }
  private el(selector: string) {
    return this.nodes.get(selector)!;
  }
  private opacity(selector: string, value: number | boolean) {
    this.el(selector).style.opacity = String(Number(value));
  }
  update(time: number) {
    const s = bootMotion(time, this.options.operator, this.options.brand.name === "RHINE LAB" ? "RHINE·LAB" : this.options.brand.name),
      t = s.t;
    if (s.f !== this.lastBootFrame) {
      this.lastBootFrame = s.f;
      this.stage.dataset.bootFrame = String(s.f);
    }
    this.opacity(".rl-boot-boot-logo", s.logoOpacity);
    this.el(".rl-boot-boot-logo").style.transform =
      `translate(${s.logo.offsetX}px, 1px)`;
    this.contour.style.strokeDasharray = `${s.logo.length} ${1 - s.logo.length}`;
    this.contour.style.strokeDashoffset = String(-s.logo.start);
    this.contour.setAttribute("stroke-width", String(s.logo.strokeWidth));
    // Preserve the SVG text node once each revealed letter is in place. Replacing
    // it every frame invalidates glyph rasterization under the moving HUD.
    if (this.letters.textContent !== s.logoLetters)
      this.letters.textContent = s.logoLetters;
    this.plus.style.opacity = this.minus.style.opacity =
      s.logo.symbolScale > 0 ? "1" : "0";
    this.plus.setAttribute(
      "transform",
      `translate(${s.logo.plusX} 70) rotate(${s.logo.plusAngle}) scale(${s.logo.symbolScale}) translate(-69 -70)`,
    );
    this.minus.setAttribute(
      "d",
      `M${-s.logo.minusWidth / 2} 0h${s.logo.minusWidth}`,
    );
    this.minus.setAttribute(
      "transform",
      `translate(${s.logo.minusX} 70) scale(${s.logo.symbolScale})`,
    );
    this.opacity(".rl-boot-auth-status", s.authVisible);
    const screen = s.f < BOOT_FRAMES.requestStart ? "identity"
      : s.f < BOOT_FRAMES.processingStart ? "request" : "processing";
    if (screen !== this.authScreen) {
      this.authScreen = screen;
      this.applyAuthScale();
    }
    this.authLettering.setText(s.auth);
    this.brandLines.forEach((node, i) => {
      node.style.opacity = String(s.brand[i].opacity);
      node.style.transform = `translateX(${s.brand[i].x}px)`;
    });
    this.opacity(".rl-boot-powered", s.poweredLetters > 0);
    this.el(".rl-boot-powered").style.clipPath =
      `inset(0 ${100 * (1 - s.poweredLetters / 19)}% 0 0)`;
    this.opacity(".rl-boot-scan", s.scanVisible);
    if (s.scanVisible) this.renderScan(s);
    this.opacity(".rl-boot-welcome", s.welcomeVisible ? s.welcomeOpacity : 0);
    this.el(".rl-boot-welcome").style.transform = `scale(${s.welcomeScale})`;
    this.el(".rl-boot-welcome").style.filter = s.exit === 0
      ? ""
      : `blur(${s.exitBlur}px) invert(${s.exit * 0.22}) sepia(${s.exit}) saturate(${1 + s.exit * 5}) hue-rotate(${s.exit * 115}deg)`;
    this.opacity(".rl-boot-welcome-panel", s.welcomePanel);
    this.opacity(".rl-boot-welcome-heading", 1);
    this.el(".rl-boot-welcome-heading").style.color =
      `rgb(${255 * (1 - s.welcomeInk)} ${255 * (1 - s.welcomeInk)} ${255 * (1 - s.welcomeInk)})`;
    this.opacity(".rl-boot-welcome-company", s.companyVisible);
    this.el(".rl-boot-welcome-company").style.opacity = String(
      s.companyVisible ? (s.companyMask ? 0.65 : 1) : 0,
    );
    this.companyInk[1].querySelector("span")!.style.opacity = s.companyMask
      ? ".06"
      : "1";
    this.el(".rl-boot-welcome-highlight").style.clipPath =
      `inset(0 ${100 * (1 - s.highlight)}% 0 0)`;
    this.opacity(".rl-boot-welcome-database", s.databaseOpacity);
    this.opacity(".rl-boot-welcome-logo", s.welcomeLogo);
    this.opacity(".rl-boot-background", s.backgroundOpacity);
    this.opacity(".rl-boot-boot-white", s.white);
    this.el(".rl-boot-background svg").style.transform =
      `translate(${Math.sin(t * 0.16) * 18}px, ${-(t - 6) * 5}px) scale(1.08)`;
    return s;
  }
  private renderScan(s: ReturnType<typeof bootMotion>) {
    const { scan } = s,
      r = scan.radius;
    const group = this.scanPaths[0].parentElement!;
    group.setAttribute(
      "transform",
      `translate(960 540) scale(${s.ringScale}) translate(-960 -540)`,
    );
    group.style.opacity = String(s.ringOpacity);
    group.style.filter = s.ringBlur === 0 ? "" : `blur(${s.ringBlur}px)`;
    this.scanPaths[0].setAttribute(
      "d",
      arc(r, scan.outerStart, scan.outerSweep),
    );
    this.scanPaths[0].setAttribute("stroke-width", "2.4");
    this.scanPaths[1].setAttribute(
      "d",
      arc(scan.whiteRadius, scan.whiteStart, scan.whiteSweep),
    );
    this.scanPaths[1].setAttribute("stroke-width", "4");
    const inner = scan.innerStart;
    this.scanPaths[2].setAttribute(
      "d",
      arc(scan.innerRadius, inner, scan.innerSweep),
    );
    this.scanPaths[3].setAttribute(
      "d",
      arc(scan.innerRadius, inner + Math.PI, scan.innerSweep),
    );
    s.scanOrbit.sides.forEach((side, i) => {
      this.scanPaths[i + 4].setAttribute(
        "d",
        arc(side.radius, side.start, side.sweep, side.x, side.y),
      );
      this.scanPaths[i + 4].style.opacity = s.scanOrbit.sideVisible ? "1" : "0";
    });
    s.scanOrbit.satellites.forEach((point, i) => {
      const dot = this.satellites[i];
      dot.setAttribute("cx", String(point.x));
      dot.setAttribute("cy", String(point.y));
      dot.setAttribute("r", String(point.radius));
    });
    this.core.style.opacity = s.ornament ? "1" : "0";
    this.core.setAttribute("r", String(s.coreRadius));
    const orbit = scan.orbit;
    this.orbitDots.forEach((dot, i) => {
      dot.setAttribute(
        "cx",
        String(960 + Math.cos(orbit + i * Math.PI) * scan.orbitRadius),
      );
      dot.setAttribute(
        "cy",
        String(540 + Math.sin(orbit + i * Math.PI) * scan.orbitRadius),
      );
      dot.setAttribute("r", String(scan.dotRadius));
    });
    this.caps.forEach((cap, i) => {
      const angle = i ? scan.whiteStart : scan.outerStart + scan.outerSweep;
      const radius = i ? scan.whiteRadius : r;
      cap.setAttribute("cx", String(960 + Math.cos(angle) * radius));
      cap.setAttribute("cy", String(540 + Math.sin(angle) * radius));
      cap.setAttribute("r", String(i ? scan.whiteCap : scan.blackCap));
    });
    this.opacity(".rl-boot-scan > span", s.permissionOpacity);
    this.el(".rl-boot-scan > span").style.letterSpacing = `${s.scanTracking}px`;
    this.el(".rl-boot-scan > span").style.setProperty("--rl-boot-phrase-tracking", `${s.scanTracking}px`);
    this.el(".rl-boot-scan > span").style.fontSize = `${s.scanFont}px`;
  }
}
