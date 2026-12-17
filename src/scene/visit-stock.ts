// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import type { VisitHero } from "./visit-hero";

type Layer = [number, string, string, number, string];
type Stock = { label: Layer[]; layers: Layer[]; samples: number[][] };
type Shader = Parameters<THREE.Material["onBeforeCompile"]>[0];

// These solid returns belong to the resin backing under the clear sheet.
const backingFills = new Set(["Frame / crown", "Frame / left", "Inlay / return", "Inlay / right"]);
function isCoverMark([, name]: Layer) {
  return !backingFills.has(name);
}

// The drawing uses the 1584-unit die, measured from the top centre (938,136).
const dx = 5 / 1584, dy = 3.654 / 1050;
export const paperWidth = 276.2 * dx, paperHeight = 118.54 * dy;
export const paperLeft = (319.8 - 938) * dx, paperTop = 3.698 - (232 - 136) * dy;

function paint(c: CanvasRenderingContext2D, layer: Layer, color: string | CanvasGradient) {
  const path = new Path2D(layer[4]);
  if (layer[3]) {
    c.strokeStyle = color;
    c.lineWidth = layer[3];
    c.stroke(path);
  } else {
    c.fillStyle = color;
    c.fill(path, "evenodd");
  }
}

// Rasterise the local splines once, independently of camera and viewport.
// The transparent areas still transmit the actual WebGL scene.
function moulding(layers: Layer[], filtering: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 2376;
  canvas.height = 1593;
  const c = canvas.getContext("2d")!;
  c.scale(1.5, 1.5);
  c.translate(-146, -136);
  c.lineJoin = "round";
  for (const layer of layers) {
    const [, name, color] = layer;
    if (color === "enamel") {
      const face = new Path2D(layer[4]);
      c.save();
      c.lineWidth = 5;
      c.strokeStyle = "#78593f";
      c.translate(3, 4);
      c.stroke(face);
      c.translate(-4, -5);
      c.strokeStyle = "#fffaf3";
      c.stroke(face);
      c.lineWidth = 2.3;
      c.strokeStyle = "#8c735f";
      c.stroke(face);
      c.restore();
      // Retain the glyph's coverage, including its transparent counters.
      c.globalCompositeOperation = "destination-out";
      c.fillStyle = "#000";
      c.fill(face, "evenodd");
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = .54;
      paint(c, layer, "#dfd3c6");
      c.globalAlpha = 1;
    } else {
      const vent = name.startsWith("Vent");
      paint(c, layer, color.startsWith("#") ? color :
        vent ? name.includes("reflection") ? "#957d6e" : "#d5c6bc" : "#cbb29f");
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, filtering);
  return texture;
}

export class VisitStock {
  readonly hero: VisitHero;
  readonly mould: THREE.CanvasTexture;
  readonly nodes = new Float32Array(27);
  private readonly data: Stock;

  constructor(data: Stock, filtering: number, hero: VisitHero) {
    this.data = data;
    this.hero = hero;
    this.mould = moulding(data.layers.filter(isCoverMark), filtering);
    this.update(null);
  }

  update(frame: number | null) {
    const t = THREE.MathUtils.clamp(((frame ?? 900) - 756) * .5, 0, 134);
    const a = this.data.samples[Math.floor(t)], b = this.data.samples[Math.ceil(t)];
    for (let i = 0; i < this.nodes.length; i++)
      this.nodes[i] = THREE.MathUtils.lerp(a[i], b[i], t % 1);
  }

  // The GLB groups a line of raised ink and the reel supports in a single
  // mesh. Keep the supports behind the clear cover and discard the old type
  // at z=.246, otherwise it depth-tests in front of the new label at z=.22.
  stripRaisedInk(geometry: THREE.BufferGeometry) {
    const position = geometry.getAttribute("position");
    const indices = geometry.getIndex();
    const keep: number[] = [];
    for (let i = 0; i < (indices?.count ?? position.count); i += 3) {
      const a = indices?.getX(i) ?? i;
      if (position.getZ(a) < .22)
        keep.push(a, indices?.getX(i + 1) ?? i + 1, indices?.getX(i + 2) ?? i + 2);
    }
    geometry.setIndex(keep);
  }

  // Preserve the rigid web model. Match the projected top of Film's scaled
  // carriage, without scaling its contents or changing neighbouring rows.
  topOffset() {
    // Register the lower rule, 0.75 below the crown. The shorter Film
    // jacket also leaves more room between the sheet and the next tray.
    return this.nodes[25] + 2.4 * (this.nodes[26] - 1);
  }

  // Keep both the shelf insert and the removable label in the same type boxes.
  private lettering(c: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, height: number) {
    if (!text.trim()) return;
    c.save();
    c.font = "800 100px system-ui, sans-serif";
    const m = c.measureText(text);
    c.translate(x, y);
    c.scale(width / Math.max(1, m.actualBoundingBoxRight + m.actualBoundingBoxLeft),
      height / Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
    c.fillText(text, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent);
    c.restore();
  }

  insert(brand: string, id: string) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 256;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#fff";
    this.lettering(c, brand, 9, 7, 490, 54);
    this.lettering(c, id, 9, 170, 327, 79);
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = this.mould.anisotropy;
    return tex;
  }

  draw(c: CanvasRenderingContext2D, brand: string, id: string) {
    c.save();
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.scale(c.canvas.width / 276.2, c.canvas.height / 118.54);
    c.translate(-319.8, -232);
    const foil = c.createLinearGradient(512.8, 245, 590, 261);
    for (const [x, color] of [[0,"#222728"],[.55,"#272321"],[.68,"#665953"],
      [.72,"#ffeeda"],[.76,"#201e1d"],[.9,"#dacdc5"],[1,"#fff8f3"]] as const)
      foil.addColorStop(x, color);
    for (const layer of this.data.label) {
      const [, name, color] = layer;
      if (name === "Label / background") continue; // shader evaluates both paper lights
      if (name === "NO.001") {
        c.fillStyle = color;
        this.lettering(c, id, 331.33, 298.79, 117.1, 28.49);
      } else if (name === "RHINE LAB, LLC.") {
        c.fillStyle = color;
        this.lettering(c, brand, 329.4, 244.83, 174.59, 18.42);
      } else {
        paint(c, layer, name === "Label / cut seal" ? foil : color);
      }
    }
    c.restore();
  }

  mount(label: THREE.Mesh) {
    label.scale.set(paperWidth / .99, paperHeight / .46, 1);
    label.position.set(paperLeft + paperWidth / 2, paperTop - paperHeight / 2, .22);
  }

  print(mat: THREE.MeshBasicMaterial) {
    mat.toneMapped = true;
    mat.customProgramCacheKey = () => "visit-paper";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.stock = { value: this.nodes };
      shader.vertexShader = "uniform float stock[27];\n" + shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        transformed.xy += vec2(stock[23]*.99/276.2,stock[24]*.46/118.54);`,
      );
      this.hero.paper(shader);
    };
  }
}
