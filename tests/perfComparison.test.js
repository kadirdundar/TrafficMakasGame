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
