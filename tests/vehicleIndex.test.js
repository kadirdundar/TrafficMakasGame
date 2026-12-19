import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { ensureIndexed } from '../src/vehicleIndex.js';

test('compaction preserves the exact triangle stream including UV, normals and wheel seams', () => {
  const part = new BufferGeometry();
  part.setAttribute('position', new Float32BufferAttribute([0, 1, 2, 1, 3, 2, 0, 1, 2].flatMap(x => [x, 0, 0]), 3));
  part.setAttribute('normal', new Float32BufferAttribute(Array.from({ length: 9 }, (_, i) => [0, i === 6 ? -1 : 1, 0]).flat(), 3));
  part.setAttribute('uv', new Float32BufferAttribute(Array.from({ length: 9 }, (_, i) => [i === 7 ? 1 : 0, 0]).flat(), 2));
  part.setAttribute('spin', new Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 1], 1));
  const original = part.clone();
  ensureIndexed(part);
  assert.deepEqual([...part.index.array], [0, 1, 2, 1, 3, 2, 4, 5, 6]);
  const idx = part.index;
  assert.equal(ensureIndexed(part).index, idx);
  const restored = part.toNonIndexed();
  for (const [name, attr] of Object.entries(original.attributes)) {
    assert.deepEqual(restored.attributes[name].array, attr.array);
  }
});
