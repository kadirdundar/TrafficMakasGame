// One run only. Wall times include driver waits. GPU samples never block the frame.
export function distribution(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const round = x => Math.round(x * 100) / 100;
  return {
    n: values.length,
    avg: round(values.reduce((a, b) => a + b, 0) / values.length),
    p95: round(sorted[Math.floor(sorted.length * .95)]),
  };
}

export class PassTimings {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.pending = [];
    this.cpu = { world: [], main: [], mirror: [], readback: [] };
    this.gpu = { main: [], mirror: [] };
    this.frames = 0;
    this.discarded = 0;
  }

  startFrame() {
    this.world = 0;
    // Odd stride samples both mirror and non-mirror frames.
    this.sample = !!this.ext && this.frames++ % 11 === 0;
    if (this.sample) this.poll();
  }

  begin(pass) {
    if (!this.sample || this.pending.length >= 8) return;
    const query = this.gl.createQuery();
    if (!query) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.active = { pass, query };
  }

  end() {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  poll() {
    const gl = this.gl;
    if (!this.pending.length) return;
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
      this.discarded += this.pending.length;
      this.dispose();
      return;
    }
    while (this.pending.length && gl.getQueryParameter(this.pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { pass, query } = this.pending.shift();
      const ns = gl.getQueryParameter(query, gl.QUERY_RESULT);
      if (Number.isFinite(ns) && ns > 0) this.gpu[pass].push(ns / 1e6);
      else this.discarded++;
      gl.deleteQuery(query);
    }
  }

  dispose() {
    this.end();
    for (const { query } of this.pending) this.gl.deleteQuery(query);
    this.pending.length = 0;
  }

  finish() {
    this.poll();
    this.dispose();
    const stats = group => Object.fromEntries(Object.entries(group).map(([k, v]) => [k, distribution(v)]));
    return { cpuMs: stats(this.cpu), gpuMs: stats(this.gpu), gpuSupported: !!this.ext, discarded: this.discarded };
  }
}
