import * as THREE from "three";
import type { SceneRect } from "../shared/contract";

export const detailDirection = new THREE.Vector3(-.277, .238, .931);
export const detailDistance = 66;
// Shared by the bounds snapshot and the live detail pose, in radians around world Y.
export const detailRotation = .06;

/** Preserve the long-lens perspective. Reframe only the camera, never the card. */
export function archiveFraming(width: number, height: number, span: number, detail: number, compact: boolean) {
  const aspect = width / height;
  const portrait = aspect < 1.05;
  const baseSpan = span + (7.0 - span) * detail;
  const portraitDetailSpan = Math.max(6.3 / aspect, 3.7 * height / Math.max(100, 0.54 * height - 156));
  const viewSpan = portrait
    ? Math.max(baseSpan, 8.4 / aspect + (portraitDetailSpan - 8.4 / aspect) * detail)
    : Math.max(baseSpan, baseSpan * (16 / 9) / aspect);
  return {
    span: viewSpan,
    portrait,
    // Portrait selection is deliberately above its title and navigation.
    previewY: portrait ? 0.36 : 0.5,
    detailX: portrait ? 0.5 : 0.22,
    detailY: portrait ? 0.46 : compact ? 0.49 : 560 / 1080,
  };
}

/** Cache the eight corners of the extracted card in the final camera basis.
 * Perspective scales both the local coordinates and the camera's pan. */
export function detailProjection(bounds: THREE.Box3) {
  const back = detailDirection.clone().normalize();
  const right = new THREE.Vector3(back.z, 0, -back.x).normalize();
  const up = back.clone().cross(right);
  const corners = Array.from({ length: 8 }, (_, i) => {
    const point = new THREE.Vector3(
      i & 1 ? bounds.max.x : bounds.min.x,
      i & 2 ? bounds.max.y : bounds.min.y,
      i & 4 ? bounds.max.z : bounds.min.z,
    );
    return { x: point.dot(right), y: point.dot(up), scale: detailDistance / (detailDistance - point.dot(back)) };
  });

  return (width: number, height: number, rect: SceneRect) => {
    const cx = rect.left + (rect.width - width) / 2;
    const cy = (height - rect.height) / 2 - rect.top;
    let panX = 0, panY = 0, pixels = 1;
    // Refine the pan after fitting. The near and far corners have slightly
    // different magnification even with the long lens. Leave 4.5% per edge.
    for (let pass = 0; pass < 4; pass++) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const corner of corners) {
        const x = (corner.x - panX) * corner.scale;
        const y = (corner.y - panY) * corner.scale;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      pixels = .91 * Math.min(rect.width / (x1 - x0), rect.height / (y1 - y0));
      panX += (x0 + x1) / 2 - cx / pixels;
      panY += (y0 + y1) / 2 - cy / pixels;
    }
    return { span: height / pixels, panX, panY };
  };
}
