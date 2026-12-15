// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import type { ArchiveIndex, SceneSelection } from "../shared/contract";
export type ArchiveCell = { lane: number; row: number };
export type ArchiveNavigation = { axis: "row" | "lane"; direction: number } | { cell: ArchiveCell };
export const LOOP_COLUMNS = 9;
export const LOOP_ROWS = 32;
export const COLUMN_SPACING = 5.2;
export const ROW_SPACING = 0.62;
const POOL_LANES = [0, 1, 2, 3, 4, -2, -1, 5, 6];
export const wrap = (value: number, count: number) => ((value % count) + count) % count;
export const nearestOccurrence = (value: number, center: number, period: number) =>
  value + Math.floor((center - value + period / 2) / period) * period;
export const cellKey = (cell: ArchiveCell) => `${cell.lane}:${cell.row}`;
export const sameCell = (a: ArchiveCell, b: ArchiveCell) => a.lane === b.lane && a.row === b.row;
export const poolCell = (index: number): ArchiveCell => ({ lane: POOL_LANES[Math.floor(index / LOOP_ROWS)], row: index % LOOP_ROWS });

/** Mapping is per mounted scene; physical lanes/rows remain unbounded. */
export class ArchiveData {
  readonly columns: number[][];
  constructor(readonly index: ArchiveIndex) {
    this.columns = index.columns.map((_, column) => index.records
      .map((record, i) => ({ record, i }))
      .filter(({ record }) => record.column === column)
      .sort((a, b) => a.record.row - b.record.row)
      .map(({ i }) => i));
  }
  get empty() { return this.index.records.length === 0; }
  fileAtCell({ lane, row }: ArchiveCell) {
    const files = this.columns[wrap(lane, this.columns.length)];
    return files?.length ? files[wrap(row - 12, files.length)] : -1;
  }
  fileLocation(index: number) {
    const record = this.index.records[index];
    if (!record) return { lane: 2, row: 12, slot: -1 };
    const lane = record.column;
    return { lane, row: 12 + this.columns[lane].indexOf(index), slot: index };
  }
  selection(index: number): SceneSelection {
    const record = this.index.records[index];
    return { column: record.column, row: record.row };
  }
  find(selection: SceneSelection) {
    return this.index.records.findIndex(record => record.column === selection.column && record.row === selection.row);
  }
  selectionCell(index: number, current: ArchiveCell, navigation?: ArchiveNavigation): ArchiveCell {
    if (navigation && "cell" in navigation) return { ...navigation.cell };
    const next = this.fileLocation(index);
    return {
      lane: navigation?.axis === "lane" ? current.lane + navigation.direction : nearestOccurrence(next.lane, current.lane, this.columns.length),
      row: navigation?.axis === "row" ? current.row + navigation.direction : nearestOccurrence(next.row, current.row, this.columns[next.lane].length),
    };
  }
}
