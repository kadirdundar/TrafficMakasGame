import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRun } from '../src/perfComparison.js';

function storage() {
  const data = new Map();
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
}

function run(changes) {
  return {
    at: '2026-12-01T00:00:00Z', zones: { coast: { sec: 60 } }, inView: { avg: 7 },
    fps: { avg: 50, low1: 40 }, frameMs: { p95: 20 }, hitches: { over50: 0 },
    draws: { avg: 55 }, tris: { avg: 74000 }, pixelRatio: { start: 2, min: 2, end: 2 },
    mirror: { passes: 10 }, weather: 'night', camera: 'standard', ...changes,
  };
}

test('automatically picks the latest similar drive and shows signed changes', () => {
  const store = storage();
  assert.equal(compareRun(run(), store).rows, undefined);
  for (const changes of [{ camera: 'wide' }, { weather: 'day' }, { mirror: { passes: 0 } },
    { zones: { city: { sec: 60 } } }, { inView: { avg: 12 } }]) {
    assert.equal(compareRun(run(changes), store).rows, undefined);
  }
  const result = compareRun(run({ fps: { avg: 52, low1: 38 } }), store);
  assert.equal(result.rows[0][1], '50 → 52 (+2)');
  assert.equal(result.rows[1][1], '40 → 38 (-2)');
  assert.equal(compareRun(run(), store).rows[0][1], '52 → 50 (-2)');
});

test('mixed settings, invalid data and blocked storage do not break results', () => {
  const store = storage();
  compareRun(run({ settingsChanged: true }), store);
  assert.equal(compareRun(run(), store).rows, undefined);
  store.getItem = () => 'corrupt';
  assert.equal(compareRun(run(), store).rows, undefined);
  store.setItem = () => { throw Error('quota'); };
  assert.match(compareRun(run(), store).message, /kaydedilemedi/);
});

test('history is bounded to twelve recent runs', () => {
  const store = storage();
  compareRun(run(), store);
  for (let i = 0; i < 12; i++) compareRun(run({ camera: i }), store);
  assert.equal(compareRun(run(), store).rows, undefined);
});

test('engine revisions are reported without preventing matched comparisons', () => {
  const store = storage();
  compareRun(run({ threeRevision: '170' }), store);
  const next = compareRun(run({ threeRevision: '184' }), store);
  assert.equal(next.previousThreeRevision, '170');
  assert.match(next.message, /r170 → r184/);
  const repeat = compareRun(run({ threeRevision: '184' }), store);
  assert.equal(repeat.previousThreeRevision, '184');
  assert.match(repeat.message, /r184 → r184/);
});

test('a missing historical revision stays unknown', () => {
  const store = storage();
  compareRun(run(), store);
  const result = compareRun(run({ threeRevision: '184' }), store);
  assert.equal(result.previousThreeRevision, null);
  assert.match(result.message, /sürüm bilinmiyor → r184/);
});

test('comparison shows hundredths of milliseconds only for passes present in both runs', () => {
  const store = storage();
  const timings = { cpuMs: { world: { avg: .08 } }, gpuMs: {} };
  compareRun(run({ timings }), store);
  timings.cpuMs.world.avg = .06;
  timings.gpuMs.main = { avg: 5 };
  const { rows } = compareRun(run({ timings }), store);
  assert.deepEqual(rows.at(-1), ['Çevre CPU ort (ms)', '0,08 → 0,06 (-0,02)']);
  assert.ok(!rows.some(([name]) => name.includes('GPU')));
});

test('paired graphics tests compare only matching routes and fixed resolutions', () => {
  const store = storage();
  const classic = { graphics: 'classic', adaptive: false };
  const candidate = { graphics: 'coast', adaptive: false, compareGraphics: true };
  compareRun(run(classic), store);
  assert.equal(compareRun(run({ ...candidate, adaptive: true }), store).rows, undefined);
  assert.equal(compareRun(run({ ...candidate, inView: { avg: 12 } }), store).rows, undefined);
  assert.equal(compareRun(run({ ...candidate, compareGraphics: false }), store).rows, undefined);
  const paired = compareRun(run(candidate), store);
  assert.equal(paired.previousGraphics, 'classic');
  assert.match(paired.message, /Klasik → Detaylı/);
});
