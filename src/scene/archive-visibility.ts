// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from 'three';
import { COLUMN_SPACING, ROW_SPACING, type ArchiveCell } from './archive-loop.ts';

const edges = [[0,1],[0,2],[0,4],[1,3],[1,5],[2,3],[2,6],[3,7],[4,5],[4,6],[5,7],[6,7]];
/** A view-aligned pool, clipped to the height slab the array can occupy. */
export class ArchiveVisibility {
  private camera = new THREE.PerspectiveCamera();
  private frustum = new THREE.Frustum();
  private matrix = new THREE.Matrix4();
  private box = new THREE.Box3();
  private inverse = new THREE.Matrix4();
  private vertices = Array.from({ length: 8 }, () => new THREE.Vector3());
  private slab = new THREE.Box3();
  private edgePoint = new THREE.Vector3();
  candidates = 0;
  private previous = new Float64Array(38);
  private hasPrevious = false;
  private cachedCells: ArchiveCell[] = [];
  private cellPool: ArchiveCell[] = [];
  update(source: THREE.PerspectiveCamera, far: number, trackX: number, trackZ: number, extra: boolean): ArchiveCell[] {
    const proj = source.projectionMatrix.elements;
    const view = source.matrixWorldInverse.elements;
    const extraNum = extra ? 1 : 0;
    const prev = this.previous;
    if (this.hasPrevious &&
        prev[32] === source.near && prev[33] === source.far && prev[34] === far &&
        prev[35] === trackX && prev[36] === trackZ && prev[37] === extraNum) {
      let same = true;
      for (let i = 0; i < 16; i++) {
        if (prev[i] !== proj[i] || prev[16 + i] !== view[i]) { same = false; break; }
      }
      if (same) return this.cachedCells;
    }
    for (let i = 0; i < 16; i++) {
      prev[i] = proj[i];
      prev[16 + i] = view[i];
    }
    prev[32] = source.near;
    prev[33] = source.far;
    prev[34] = far;
    prev[35] = trackX;
    prev[36] = trackZ;
    prev[37] = extraNum;
    this.hasPrevious = true;
    this.camera.copy(source, false);
    this.camera.far = Math.min(source.far, Math.max(source.near + 1, far + 8));
    this.camera.updateProjectionMatrix();
    // Screen-space overscan plus the complete card bounds keep silhouettes and
    // off-screen shadow casters alive before they reach an edge.
    const margin = extra ? 1.5 : 1.18;
    this.camera.projectionMatrix.elements[0] /= margin;
    this.camera.projectionMatrix.elements[5] /= margin;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.matrix.multiplyMatrices(this.camera.projectionMatrix, source.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
    this.inverse.copy(this.matrix).invert();
    const vertices = this.vertices;
    for (let i = 0; i < 8; i++) {
      vertices[i].set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1).applyMatrix4(this.inverse);
    }
    const slab = this.slab.makeEmpty();
    const bottom = -6.5, top = 6.5;
    for (let i = 0; i < 8; i++) {
      const point = vertices[i];
      if (point.y >= bottom && point.y <= top) slab.expandByPoint(point);
    }
    for (let e = 0; e < edges.length; e++) {
      const [a, b] = edges[e];
      const start = vertices[a], end = vertices[b], dy = end.y - start.y;
      if (Math.abs(dy) < 1e-9) continue;
      const t0 = (bottom - start.y) / dy;
      if (t0 >= 0 && t0 <= 1) slab.expandByPoint(this.edgePoint.lerpVectors(start, end, t0));
      const t1 = (top - start.y) / dy;
      if (t1 >= 0 && t1 <= 1) slab.expandByPoint(this.edgePoint.lerpVectors(start, end, t1));
    }
    const cells = this.cachedCells;
    cells.length = 0;
    if (slab.isEmpty()) { this.candidates = 0; return cells; }
    const minLane = Math.floor((slab.min.x - 2.8 + trackX) / COLUMN_SPACING + 2) - 1;
    const maxLane = Math.ceil((slab.max.x + 2.8 + trackX) / COLUMN_SPACING + 2) + 1;
    const minRow = Math.floor((slab.min.z - .6 - trackZ) / ROW_SPACING + 15.5) - 2;
    const maxRow = Math.ceil((slab.max.z + .6 - trackZ) / ROW_SPACING + 15.5) + 2;
    let count = 0;
    const pool = this.cellPool;
    // The camera looks from -X, +Z. Emit the nearest rows first so the
    // depth test can reject covered laminate before shading it.
    for (let lane = minLane; lane <= maxLane; lane++) {
      for (let row = maxRow; row >= minRow; row--) {
        const x = (lane - 2) * COLUMN_SPACING - trackX, z = (row - 15.5) * ROW_SPACING + trackZ;
        this.box.min.set(x - 2.8, bottom, z - 1.2);
        this.box.max.set(x + 2.8, top, z + 1.2);
        if (this.frustum.intersectsBox(this.box)) {
          let cell = pool[count];
          if (cell) { cell.lane = lane; cell.row = row; }
          else { cell = { lane, row }; pool[count] = cell; }
          cells[count++] = cell;
        }
      }
    }
    this.candidates = count;
    return cells;
  }
  intersects(x: number, y: number, z: number) {
    // Conservative over the subtle x-axis lean and normal wave amplitude.
    // Additional depth keeps adjacent offscreen shadow casters in the set.
    this.box.min.set(x-2.8,y-.3,z-1.2);
    this.box.max.set(x+2.8,y+4.1,z+1.2);
    return this.frustum.intersectsBox(this.box);
  }
}
