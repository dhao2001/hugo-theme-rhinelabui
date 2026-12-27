// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import { labelMarkSvg } from "../shared/brand";
import type { VisitStock } from "./visit-stock";

export const LABEL_WIDTH = 1536;
export const LABEL_HEIGHT = 660;

export async function loadLabelMark(image: HTMLImageElement): Promise<void> {
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(labelMarkSvg)}`;
  await image.decode();
}

export function createLabelMaterial(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  isVisit: boolean,
): THREE.MeshBasicMaterial {
  const map = new THREE.CanvasTexture(canvas);
  // Film filters premultiplied ink before compositing it over lit paper.
  if (isVisit) map.premultiplyAlpha = true;
  else map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;
  // Three premultiplies the final paper after theme and withdrawal opacity.
  return new THREE.MeshBasicMaterial({
    map, toneMapped: false, transparent: true, premultipliedAlpha: true, depthWrite: false,
  });
}

export function cloneOutgoingLabelCanvas(
  source: HTMLCanvasElement,
  alpha: boolean,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width / 3;
  canvas.height = source.height / 3;
  canvas.getContext("2d", { alpha })!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function drawCardLabel(
  canvas: HTMLCanvasElement,
  texture: THREE.Texture,
  brand: string,
  id: string,
  mark: HTMLImageElement,
  stock?: VisitStock,
): void {
  const c = canvas.getContext("2d", { alpha: !!stock })!;
  if (stock) {
    stock.draw(c, brand, id);
    texture.needsUpdate = true;
    return;
  }
  c.setTransform(1.5, 0, 0, 1.5, 0, 0);
  const paper = "#eeeae1", ink = "#171713";
  c.fillStyle = paper;
  c.fillRect(0, 0, 1024, 440);
  c.fillStyle = c.strokeStyle = ink;
  c.lineWidth = 6;
  c.strokeRect(15, 15, 994, 410);
  c.fillRect(764, 16, 4, 406);
  c.fillRect(16, 194, 992, 4);
  c.font = "800 88px system-ui, sans-serif";
  c.fillText(brand, 36, 112, 706);
  c.font = "600 38px system-ui, sans-serif";
  c.fillText("INTERNAL DATABASE", 38, 168, 706);
  c.font = "800 148px system-ui, sans-serif";
  c.fillText("NO." + (id.replace(/\D/g, "") || id || "—"), 32, 352, 710);
  c.fillRect(38, 374, 704, 6);
  for (let i = 0; i <= 32; i++) c.fillRect(38 + i * 22, 380, 4, i % 4 ? 10 : 22);
  c.fillRect(766, 16, 244, 62);
  c.fillStyle = paper;
  c.font = "bold 32px system-ui, sans-serif";
  c.fillText("R L / I S", 820, 58, 182);
  c.fillStyle = ink;
  c.font = "bold 76px system-ui, sans-serif";
  c.fillText("INFO", 788, 164, 200);
  c.drawImage(mark, 784, 260, 210, 98);
  texture.needsUpdate = true;
}
