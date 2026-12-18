// Adapted from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
const label = "SELECTING FILES...";
const typing = [674, 676, 678, 679, 681, 683, 684, 686, 688, 691, 691, 693, 694, 696, 698];
const dips = [[701], [695, 733], [721], [], [709], [], [716]];

// Left edge measured in 1920px film coordinates. Borrow the later withdrawal
// 72 frames early so it completes before the interactive HUD takes over.
const entry = [
  [676, 1920], [677, 1900], [678, 1796], [680, 1616], [685, 1349], [690, 1200],
  [695, 1105], [700, 1040], [705, 998], [710, 969], [715, 952], [718, 944], [725, 942],
];
const exit = [942, 943, 947, 953, 965, 981, 1001, 1028, 1061, 1104, 1160, 1232, 1328, 1464, 1675, 1920]
  .map((x, i) => [818 + i, x]);

function edge(keys: number[][], frame: number) {
  if (frame <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [end, x] = keys[i];
    if (frame > end) continue;
    const [start, from] = keys[i - 1];
    return from + (x - from) * (frame - start) / (end - start);
  }
  return keys[keys.length - 1][1];
}

function smooth(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

export function sampleIntroOverlay(frame: number, reduced = false) {
  if (frame < 674 || frame >= 762) {
    return { text: "", textOpacity: 0, lineScale: 0, squares: dips.map(() => 0) };
  }
  const f = Math.floor(frame + 1e-5);
  let length = 0;
  while (length < typing.length && f >= typing[length]) length++;
  const dots = Math.max(0, Math.min(3, 1 + Math.floor((f - (f < 726 ? 703 : 741)) / 5)));
  const x = frame < 746 ? edge(entry, frame) : edge(exit, frame + 72);
  const fade = 1 - smooth((frame - 746) / 4);
  const squares = dips.map((starts, i) => {
    const age = frame - (674 + i);
    if (age < 0) return 0;
    let opacity = .35 + .65 * smooth(age / 6);
    if (!reduced) {
      for (const start of starts) {
        const phase = (frame - start) / 7;
        if (phase > 0 && phase < 1) opacity *= 1 - .45 * Math.sin(Math.PI * phase) ** 2;
      }
    }
    return opacity * fade;
  });
  return {
    text: label.slice(0, length + dots),
    textOpacity: 1 - smooth((frame - 753) / 9),
    lineScale: (1920 - x) / 978,
    squares,
  };
}

export function introOverlayLayout(width: number, height: number, { top = 0, bottom = 0, left = 0, right = 0 } = {}) {
  const s = Math.min(width / 1920, height / 1080);
  const a = Math.max(.5, s);
  const compact = width < 600;
  const limit = width - Math.max(16, right + 8) - 370 * a;
  const x = compact ? limit : Math.min(limit, width / 2 - 18 * a);
  const outer = Math.max(left + 8, compact ? 16 : 80 * s);
  const inner = outer + (compact ? Math.min(90, .65 * (x - outer)) : 360 * a);
  const min = top + 68 * a;
  const max = height - bottom - 62 * a;
  const center = Math.max(min, Math.min(height / 2, max));
  const high = center - 68 * a, low = center + 26 * a;
  const squares: [number, number][] = [
    [outer, low], [outer, high], [inner, low],
    [x, high], [x + 360 * a, high], [x, low], [x + 360 * a, low],
  ];
  return {
    a, center, x, squares, textX: x + 66 * a, lineY: center + 60 * a,
    showL: x - inner - 10 * a >= 12,
    visible: min <= max && x >= left + 8,
  };
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K) {
  return document.createElementNS("http://www.w3.org/2000/svg", tag);
}

export class IntroOverlay {
  private root = document.createElement("div");
  private text = document.createElement("span");
  private squares = dips.map(() => svg("rect"));
  private line = svg("line");
  private last?: ReturnType<typeof sampleIntroOverlay>;
  private fontScale = 0;

  constructor(container: HTMLElement, width: number, height: number) {
    this.root.className = "rl-intro-overlay";
    this.root.setAttribute("aria-hidden", "true");
    const marks = svg("svg");
    marks.setAttribute("focusable", "false");
    marks.append(...this.squares, this.line);
    this.root.append(marks, this.text);
    container.append(this.root);
    try {
      this.resize(width, height);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  resize(width: number, height: number) {
    // CSS resolves the safe area, including the floating power label on desktop.
    const style = getComputedStyle(this.root);
    const layout = introOverlayLayout(width, height, {
      left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight),
      top: parseFloat(style.paddingTop), bottom: parseFloat(style.paddingBottom),
    });
    const { a, visible, showL, squares, lineY, center, textX, x } = layout;
    this.root.style.visibility = visible ? "" : "hidden";
    const snap = (n: number) => Math.round(n * devicePixelRatio) / devicePixelRatio;
    this.squares.forEach((rect, i) => {
      const [left, top] = squares[i];
      rect.style.display = i < 3 && !showL ? "none" : "";
      rect.setAttribute("x", String(snap(left)));
      rect.setAttribute("y", String(snap(top)));
      rect.setAttribute("width", String(snap(a * 10)));
      rect.setAttribute("height", String(snap(a * 10)));
    });
    const weight = snap(2 * a);
    const y = snap(lineY) + weight / 2;
    this.line.setAttribute("x1", String(snap(x)));
    this.line.setAttribute("x2", String(width));
    this.line.setAttribute("y1", String(y));
    this.line.setAttribute("y2", String(y));
    this.line.setAttribute("stroke-width", String(weight));
    this.text.style.left = textX + "px";
    this.text.style.top = center - 32 * a + "px";
    if (this.fontScale !== a) {
      this.fontScale = a;
      this.text.style.fontSize = 28 * a + "px";
      this.text.style.lineHeight = 32 * a + "px";
      this.text.style.letterSpacing = .25 * a + "px";
      this.text.style.transform = "none";
      this.text.textContent = label;
      const fit = Math.min(1, 282 * a / this.text.getBoundingClientRect().width);
      this.text.style.transform = `scaleX(${fit})`;
      this.text.textContent = this.last?.text ?? "";
    }
  }

  render(frame: number, reduced: boolean) {
    const sample = sampleIntroOverlay(frame, reduced);
    const last = this.last;
    if (last?.text !== sample.text) this.text.textContent = sample.text;
    if (last?.textOpacity !== sample.textOpacity) this.text.style.opacity = String(sample.textOpacity);
    if (last?.lineScale !== sample.lineScale) this.line.style.transform = `scaleX(${sample.lineScale})`;
    sample.squares.forEach((opacity, i) => {
      if (last?.squares[i] !== opacity) this.squares[i].style.opacity = String(opacity);
    });
    this.last = sample;
  }

  dispose() {
    this.root.remove();
  }
}
