import test from 'node:test';
import assert from 'node:assert/strict';
import { PassTimings } from '../src/passTimings.js';
import { PerfProbe } from '../src/perfProbe.js';

function context() {
  return {
    getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }),
    QUERY_RESULT_AVAILABLE: 3, QUERY_RESULT: 4,
    deleted: [], ready: false, disjoint: false,
    createQuery: () => ({}),
    beginQuery(target, q) { assert.equal(target, 1); assert.ok(!this.current); this.current = q; },
    endQuery() { assert.ok(this.current); this.current = null; },
    getParameter() { return this.disjoint; },
    getQueryParameter(q, key) {
      if (key === 3) return this.ready;
      assert.ok(this.ready);
      return 1230000;
    },
    deleteQuery(q) { this.deleted.push(q); },
  };
}

test('unavailable timer leaves CPU metrics intact and GPU measurements empty', () => {
  const timings = new PassTimings({ getExtension: () => null });
  timings.startFrame();
  timings.begin('main');
  timings.end();
  timings.cpu.main.push(1, 2);
  const result = timings.finish();
  assert.equal(result.gpuSupported, false);
  assert.equal(result.gpuMs.main, null);
  assert.deepEqual(result.cpuMs.main, { n: 2, avg: 1.5, p95: 2 });
});

test('GPU samples are asynchronous, separate per pass and released', () => {
  const gl = context();
  const timings = new PassTimings(gl);
  timings.startFrame();
  for (const pass of ['mirror', 'main']) {
    timings.begin(pass);
    timings.end();
  }
  timings.poll();
  assert.equal(gl.deleted.length, 0);
  gl.ready = true;
  const result = timings.finish();
  assert.equal(result.gpuMs.main.avg, 1.23);
  assert.equal(result.gpuMs.mirror.n, 1);
  assert.equal(new Set(gl.deleted).size, 2);
});

test('disjoint and unfinished queries are never reported as valid', () => {
  for (const disjoint of [true, false]) {
    const gl = context();
    const timings = new PassTimings(gl);
    timings.startFrame();
    timings.begin('main');
    timings.end();
    gl.disjoint = disjoint;
    gl.ready = disjoint;
    assert.equal(timings.finish().gpuMs.main, null);
    assert.equal(gl.deleted.length, 1);
  }
});

test('skip warmup and background intervals, clean up queries when rearmed', () => {
  const gl = context();
  const p = new PerfProbe({ renderer: { getContext: () => gl } });
  p.showBadge = () => {};
  p.arm();
  assert.equal(p.beginFrame(.02), undefined);
  p.state = 'recording';
  p.drivenSec = 2.98;
  assert.equal(p.beginFrame(.01), undefined);
  assert.equal(p.beginFrame(2), undefined);
  const timings = p.beginFrame(.03);
  timings.begin('main');
  timings.end();
  p.arm();
  assert.equal(gl.deleted.length, 1);
});
