// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import { ArchiveDrag, type DragAxis, type DragPosition, type DragProjection } from "./archive-drag";
import { COLUMN_SPACING, ROW_SPACING, sameCell, type ArchiveCell } from "./archive-loop";

export function trackCoordinate(axis: DragAxis, value: number): number {
  return axis === "lane"
    ? value / COLUMN_SPACING + 2
    : (-value - 2.17) / ROW_SPACING + 15.5;
}

export function trackPosition(axis: DragAxis, coordinate: number): number {
  return axis === "lane"
    ? (coordinate - 2) * COLUMN_SPACING
    : -2.17 - (coordinate - 15.5) * ROW_SPACING;
}

export function computeDragProjection(
  model: THREE.Object3D,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
): DragProjection {
  model.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const center = model.localToWorld(new THREE.Vector3(0, 1.85, 0));
  const rect = canvas.getBoundingClientRect();
  const project = (motion: THREE.Vector3) => {
    const from = center
      .clone()
      .addScaledVector(motion, -0.5)
      .project(camera);
    const to = center
      .clone()
      .addScaledVector(motion, 0.5)
      .project(camera);
    return {
      x: ((to.x - from.x) * rect.width) / 2,
      y: (-(to.y - from.y) * rect.height) / 2,
    };
  };
  // Positive navigation moves the array along -X for columns and -Z for rows.
  return {
    lane: project(new THREE.Vector3(-COLUMN_SPACING, 0, 0)),
    row: project(new THREE.Vector3(0, 0, -ROW_SPACING)),
  };
}

export function pickCellAt(
  x: number,
  y: number,
  canvas: HTMLCanvasElement,
  cursor: THREE.Vector2,
  raycaster: THREE.Raycaster,
  camera: THREE.Camera,
  instance: THREE.InstancedMesh,
  model: THREE.Group,
  outgoing: readonly { group: THREE.Group; cell: ArchiveCell }[],
  drawnCells: readonly ArchiveCell[],
  selectedCell: ArchiveCell,
): ArchiveCell | null {
  const r = canvas.getBoundingClientRect();
  cursor.set(
    ((x - r.left) / r.width) * 2 - 1,
    (-(y - r.top) / r.height) * 2 + 1,
  );
  raycaster.setFromCamera(cursor, camera);
  const hit = raycaster.intersectObjects(
    [instance, model, ...outgoing.filter(o => o.group.visible).map(o => o.group)],
    true,
  )[0];
  if (!hit) return null;
  if (hit.instanceId !== undefined) return { ...drawnCells[hit.instanceId] };
  let object: THREE.Object3D | null = hit.object;
  while (object) {
    const copy = outgoing.find((o) => o.group === object);
    if (copy) return { ...copy.cell };
    object = object.parent;
  }
  return { ...selectedCell };
}

export interface PointerHost {
  readonly canvas: HTMLCanvasElement;
  readonly signal: AbortSignal;
  readonly pointer: THREE.Vector2;
  readonly columnCamera: { value: number; velocity: number };
  readonly rail: { value: number; velocity: number };
  readonly hoverCell: ArchiveCell | null;
  readonly selectedCell: ArchiveCell;
  readonly clock: number;
  readonly idleGain: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  readonly dragMomentum: boolean;
  readonly hasMomentum: boolean;
  dragTrack: DragPosition | null;
  holdingArchive: boolean;
  lastInteraction: number;
  wakeCadence(): void;
  canBrowse(): boolean;
  tracksAligned(tolerance: number): boolean;
  setHover(cell: ArchiveCell | null): void;
  pickCell(x: number, y: number): ArchiveCell | null;
  dragProjection(): DragProjection;
  navigatePlane(coordinate: DragPosition): void;
  stopMomentum(): void;
  startMomentum(coordinate: DragPosition, velocity: DragPosition): void;
  activateSelected(): void;
  chooseCell(cell: ArchiveCell): void;
  withNavigatingDrag(fn: () => void): void;
  onVisibilityChange(hidden: boolean): void;
}

export interface PointerController {
  cancel(keepMouse?: boolean): void;
  clearHover(keepMouse?: boolean): void;
  flushHover(): void;
}

export function bindPointer(host: PointerHost): PointerController {
  const { canvas, signal } = host;
  const archiveDrag = new ArchiveDrag();
  let activePointer: number | null = null;
  let startX = 0, startY = 0, moved = false;
  let browse = false,
    cancelled = false;
  let startTrack = { lane: 0, row: 0 };
  let wheelTotal = 0,
    wheelTime = 0;
  const pointers = new Set<number>();
  let mouse: Pick<PointerEvent, "clientX" | "clientY"> | null = null;
  let pendingHover = false;
  let lastPick = -Infinity;

  const clearHover = (keepMouse = false) => {
    if (!keepMouse) mouse = null;
    pendingHover = false;
    lastPick = -Infinity;
    host.setHover(null);
    canvas.style.cursor = host.canBrowse() ? "grab" : "default";
  };

  const flushHover = () => {
    if (!mouse) return;
    if (document.hidden || host.paused || activePointer !== null || host.hasMomentum ||
        canvas.closest("[inert]") || document.documentElement.matches(
          ".rl-modal-open,.rl-booting,.rl-boot-pending,.rl-swapping,[data-rl-view-change]")) {
      clearHover();
      return;
    }
    if (pendingHover) {
      const r = canvas.getBoundingClientRect();
      host.pointer.set(
        (mouse.clientX - r.left) / r.width - 0.5,
        (mouse.clientY - r.top) / r.height - 0.5,
      );
    }
    // Detail still uses the mouse for parallax. Only archive tracks need a hit.
    if (!host.canBrowse() || document.documentElement.classList.contains("rl-listview")) {
      clearHover();
      return;
    }
    if (host.seeking || !host.tracksAligned(.06)) {
      if (pendingHover || host.hoverCell || Number.isFinite(lastPick)) clearHover(true);
      return;
    }
    // Pick against the last presented matrices once after settlement, then
    // sample breathing at most 10 Hz, skipping empty space above the rack.
    if (!pendingHover && Number.isFinite(lastPick) &&
        (!host.idleGain || host.clock - lastPick < .1 || (!host.hoverCell && host.pointer.y < -.4))) return;
    pendingHover = false;
    lastPick = host.clock;
    const cell = host.pickCell(mouse.clientX, mouse.clientY);
    host.setHover(cell);
    canvas.style.cursor = cell ? "pointer" : "grab";
  };

  const reset = (keepMouse = false) => {
    clearHover(keepMouse);
    const id = activePointer;
    activePointer = null;
    host.dragTrack = null;
    host.holdingArchive = false;
    browse = false;
    if (id !== null && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
  };

  const cancel = (keepMouse = false) => {
    cancelled = true;
    host.stopMomentum();
    pointers.clear();
    wheelTotal = 0;
    reset(keepMouse);
  };

  const moveArchive = (e: PointerEvent) => {
    const pending = !archiveDrag.active;
    for (const sample of e.getCoalescedEvents?.() ?? []) {
      archiveDrag.move(sample.clientX, sample.clientY, sample.timeStamp);
    }
    archiveDrag.move(e.clientX, e.clientY, e.timeStamp);
    moved ||= archiveDrag.moved;
    if (!archiveDrag.active) return;
    if (pending) {
      startTrack = { lane: host.columnCamera.value, row: host.rail.value };
    }
    host.setHover(null);
    host.lastInteraction = host.clock;
    canvas.style.cursor = "grabbing";
    const track = {
      lane: startTrack.lane + archiveDrag.value.lane * COLUMN_SPACING,
      row: startTrack.row - archiveDrag.value.row * ROW_SPACING,
    };
    host.dragTrack = track;
    host.columnCamera.value = track.lane;
    host.rail.value = track.row;
    host.columnCamera.velocity = host.rail.velocity = 0;
    host.navigatePlane({
      lane: trackCoordinate("lane", host.columnCamera.value),
      row: trackCoordinate("row", host.rail.value),
    });
  };

  canvas.addEventListener("pointerdown", (e) => {
    host.wakeCadence();
    clearHover();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (!host.canBrowse()) return;
    host.lastInteraction = host.clock;
    pointers.add(e.pointerId);
    if (pointers.size > 1) {
      cancelled = true;
      reset();
      return;
    }
    activePointer = e.pointerId;
    cancelled = false;
    moved = host.hasMomentum;
    startX = e.clientX;
    startY = e.clientY;
    browse = host.canBrowse();
    host.stopMomentum();
    if (browse) {
      host.columnCamera.velocity = 0;
      host.rail.velocity = 0;
    }
    host.holdingArchive = browse;
    startTrack = { lane: host.columnCamera.value, row: host.rail.value };
    archiveDrag.start(e.clientX, e.clientY, host.dragProjection(), e.timeStamp);
    canvas.setPointerCapture(e.pointerId);
  }, { signal });

  canvas.addEventListener("pointermove", (e) => {
    host.wakeCadence();
    if (activePointer !== null && e.pointerId !== activePointer) return;
    if (activePointer === null) {
      // Coalesce uncaptured hover only; dragging and release velocity stay immediate.
      if (e.pointerType !== "mouse" || e.buttons || pointers.size || host.hasMomentum) {
        clearHover();
        return;
      }
      if (host.canBrowse()) host.lastInteraction = host.clock;
      mouse = { clientX: e.clientX, clientY: e.clientY };
      pendingHover = true;
      return;
    }
    if (cancelled) return;
    moved ||= Math.hypot(e.clientX - startX, e.clientY - startY) > 7;
    if (browse) {
      if (!host.canBrowse()) {
        cancel();
        return;
      }
      moveArchive(e);
      return;
    }
  }, { signal });

  canvas.addEventListener("pointerup", (e) => {
    host.wakeCadence();
    pointers.delete(e.pointerId);
    if (e.pointerId !== activePointer) return;
    if (!cancelled && browse && host.canBrowse()) {
      moveArchive(e);
      if (archiveDrag.active) {
        if (host.dragMomentum) {
          host.startMomentum(
            { lane: trackCoordinate("lane", host.columnCamera.value), row: trackCoordinate("row", host.rail.value) },
            archiveDrag.releaseVelocity(e.timeStamp, false),
          );
        }
      } else if (!moved) {
        const cell = host.pickCell(e.clientX, e.clientY);
        if (cell) {
          if (sameCell(cell, host.selectedCell)) host.activateSelected();
          else host.chooseCell(cell);
        }
      }
    }
    reset();
  }, { signal });

  canvas.addEventListener("pointercancel", (e) => {
    clearHover();
    pointers.delete(e.pointerId);
    if (e.pointerId === activePointer) {
      cancelled = true;
      reset();
    }
  }, { signal });

  canvas.addEventListener("lostpointercapture", (e) => {
    pointers.delete(e.pointerId);
    if (e.pointerId === activePointer) {
      cancelled = true;
      reset();
    }
  }, { signal });

  canvas.addEventListener("pointerleave", () => {
    host.wakeCadence();
    clearHover();
    host.pointer.set(0, 0);
  }, { signal });

  canvas.addEventListener(
    "wheel",
    (e) => {
      host.wakeCadence();
      if (
        !host.canBrowse() ||
        activePointer !== null ||
        e.ctrlKey ||
        Math.abs(e.deltaX) > Math.abs(e.deltaY)
      )
        return;
      e.preventDefault();
      if (host.hasMomentum) host.stopMomentum();
      const now = performance.now();
      const delta = THREE.MathUtils.clamp(
        e.deltaY *
          (e.deltaMode === 1
            ? 40
            : e.deltaMode === 2
              ? canvas.clientHeight
              : 1),
        -300,
        300,
      );
      if (now - wheelTime > 180 || Math.sign(delta) !== Math.sign(wheelTotal))
        wheelTotal = 0;
      wheelTime = now;
      wheelTotal += delta;
      const steps = Math.min(3, Math.floor(Math.abs(wheelTotal) / 100));
      if (!steps) return;
      const direction = Math.sign(wheelTotal);
      wheelTotal -= direction * steps * 100;
      host.withNavigatingDrag(() => {
        for (let i = 0; i < steps; i++) host.chooseCell({ lane: host.selectedCell.lane, row: host.selectedCell.row + direction });
      });
    },
    { passive: false, signal },
  );

  matchMedia("screen and (hover: hover) and (pointer: fine) and (orientation: landscape) and (min-width: 1200px) and (min-height: 700px)")
    .addEventListener("change", () => clearHover(), { signal });
  window.addEventListener("blur", () => cancel(), { signal });
  document.addEventListener("visibilitychange", () => {
    host.onVisibilityChange(document.hidden);
  }, { signal });
  window.addEventListener("resize", () => cancel(), { signal });
  // After multi-touch cancels capture, a finger can finish outside the canvas.
  window.addEventListener("pointerup", (e) => pointers.delete(e.pointerId), { signal });
  window.addEventListener("pointercancel", (e) =>
    pointers.delete(e.pointerId), { signal }
  );

  return { cancel, clearHover, flushHover };
}
