// Adapted from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import { SCAN_CORNERS, SCAN_FROM, SCAN_TO, type DecryptionFrame } from "./decryption";

function svg<K extends keyof SVGElementTagNameMap>(tag: K, name?: string) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (name) node.classList.add("rl-inspection-" + name);
  return node;
}

export class InspectionOverlay {
  readonly root = svg("svg", "marks");
  private lines = svg("path", "lines");
  private corners = svg("g", "corners");
  private squares = SCAN_CORNERS.map(() => svg("rect"));
  private point = svg("circle", "point");

  constructor() {
    this.root.setAttribute("aria-hidden", "true");
    Object.assign(this.root.style, {
      position: "absolute", inset: "0", width: "100%", height: "100%",
      pointerEvents: "none", opacity: "0", fill: "currentColor",
    });
    this.lines.setAttribute("stroke", "currentColor");
    this.lines.setAttribute("fill", "none");
    this.corners.append(...this.squares);
    this.root.append(this.lines, this.corners, this.point);
  }

  hide() {
    if (this.root.style.opacity !== "0") this.root.style.opacity = "0";
  }

  update({ intervals, markers, point }: DecryptionFrame, dark: number,
    project: (x: number, y: number) => [number, number]) {
    if (!intervals.length && !markers && !point) return this.hide();
    const at = (t: number) => project(
      SCAN_FROM[0] + (SCAN_TO[0] - SCAN_FROM[0]) * t,
      SCAN_FROM[1] + (SCAN_TO[1] - SCAN_FROM[1]) * t,
    );
    const a = at(0), b = at(1);
    const stroke = Math.max(1.2, Math.min(5, Math.hypot(b[0] - a[0], b[1] - a[1]) / 260));
    const size = stroke * 3;
    this.root.style.opacity = "1";
    this.root.style.color = `rgb(${36 + 219 * dark}, ${34 + 195 * dark}, ${31 + 146 * dark})`;
    this.lines.setAttribute("stroke-width", String(stroke));
    this.lines.setAttribute("d", intervals.map(([start, end]) => `M${at(start)}L${at(end)}`).join(""));
    this.corners.style.opacity = String(markers);
    SCAN_CORNERS.forEach(([x, y], i) => {
      const [px, py] = project(x, y);
      const rect = this.squares[i];
      rect.setAttribute("x", String(px - size / 2));
      rect.setAttribute("y", String(py - size / 2));
      rect.setAttribute("width", String(size));
      rect.setAttribute("height", String(size));
    });
    const [cx, cy] = at(.5);
    this.point.setAttribute("cx", String(cx));
    this.point.setAttribute("cy", String(cy));
    this.point.setAttribute("r", String(size / 2));
    this.point.style.opacity = String(point);
  }
}
