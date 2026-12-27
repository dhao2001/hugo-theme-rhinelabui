// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
/** Exact state comparison. This never changes or snaps the animation state. */
export class RenderState {
  private values: (number | string | undefined)[] = [];
  private cursor = 0;
  private changed = true;
  begin() { this.cursor = 0; }
  add(...values: (number | string | undefined)[]) {
    for (const value of values) {
      if (this.values[this.cursor] !== value) this.changed = true;
      this.values[this.cursor++] = value;
    }
  }
  addFloat(value: number | undefined) {
    // Match GPU float uniforms. IDs and monotonically increasing versions use
    // add() so long-running sessions never lose counter precision.
    const rounded = value === undefined ? undefined : Math.fround(value);
    if (this.values[this.cursor] !== rounded) this.changed = true;
    this.values[this.cursor++] = rounded;
  }
  addFloats(values: ArrayLike<number>) {
    for (let i = 0; i < values.length; i++) {
      const rounded = Math.fround(values[i]);
      if (this.values[this.cursor] !== rounded) this.changed = true;
      this.values[this.cursor++] = rounded;
    }
  }
  floats(...values: (number | undefined)[]) {
    for (let i = 0; i < values.length; i++) this.addFloat(values[i]);
  }
  end() {
    const changed = this.changed || this.values.length !== this.cursor;
    this.values.length = this.cursor;
    this.changed = false;
    return changed;
  }
  invalidate() { this.changed = true; }
}
