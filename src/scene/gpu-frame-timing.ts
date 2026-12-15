// Frame fences bound submitted work even when software WebGL cannot keep up.
type TimerExt = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
interface PendingFrame { sync: WebGLSync; inserted: number; excluded: boolean }
interface TimedFrame { query: WebGLQuery; excluded: boolean }
export class GPUFrameTiming {
  private ext: TimerExt | null;
  private pending: PendingFrame[] = [];
  private queries: TimedFrame[] = [];
  private active: WebGLQuery | null = null;
  private gl: WebGL2RenderingContext;
  private sample: (ms: number, now: number, excluded?: boolean) => void;
  private probe: boolean;
  constructor(gl: WebGL2RenderingContext, sample: (ms: number, now: number, excluded?: boolean) => void, probe: boolean) {
    this.gl = gl; this.sample = sample; this.probe = probe;
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExt | null;
  }
  poll(now = performance.now()) {
    const gl = this.gl;
    if (gl.isContextLost()) { this.pending = []; this.queries = []; this.active = null; return false; }
    while (this.pending.length) {
      const frame = this.pending[0];
      const status = gl.clientWaitSync(frame.sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) break;
      this.pending.shift(); gl.deleteSync(frame.sync);
      if (status !== gl.WAIT_FAILED && !this.ext) this.sample(now - frame.inserted, now, frame.excluded);
    }
    if (this.ext && !this.probe) {
      const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
      if (disjoint) { for (const frame of this.queries) gl.deleteQuery(frame.query); this.queries = []; }
      while (this.queries.length && gl.getQueryParameter(this.queries[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const frame = this.queries.shift()!;
        this.sample(gl.getQueryParameter(frame.query, gl.QUERY_RESULT) / 1e6, now, frame.excluded);
        gl.deleteQuery(frame.query);
      }
    }
    return this.pending.length < 2;
  }
  get idle() { return this.pending.length === 0; }
  get hasPendingQueries() { return this.queries.length > 0; }
  begin() {
    if (!this.ext || this.probe || this.queries.length >= 8) return;
    this.active = this.gl.createQuery();
    if (this.active) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }
  end(excluded = false) {
    if (this.active && this.ext) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.queries.push({ query: this.active, excluded }); this.active = null;
    }
    const sync = this.gl.fenceSync(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) this.pending.push({ sync, inserted: performance.now(), excluded });
    this.gl.flush();
  }
  dispose() {
    if (this.active && this.ext) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.gl.deleteQuery(this.active); }
    for (const frame of this.pending) this.gl.deleteSync(frame.sync);
    for (const frame of this.queries) this.gl.deleteQuery(frame.query);
    this.pending = []; this.queries = []; this.active = null;
  }
}
