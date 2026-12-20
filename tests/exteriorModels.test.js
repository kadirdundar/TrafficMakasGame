import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

test('garage exteriors retain baked paint, valid indices and versioned model URLs', async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const files = readdirSync('public/models').filter(f => f.endsWith('.glb') && !f.endsWith('-cockpit.glb'));
  for (const file of files) {
    const car = file.slice(0, -4);
    const id = { 'bmw-m4': 'm4', 'audi-a8': 'a8' }[car] ?? car;
    const source = readFileSync('src/cars/' + id + '/car.js', 'utf8');
    const bytes = readFileSync('public/models/' + file);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
    assert.ok(source.includes('models/' + file + '?v=' + hash), file);
    const doc = await io.readBinary(bytes);
    let paint = 0;
    let triangles = 0;
    for (const node of doc.getRoot().listNodes()) {
      for (const prim of node.getMesh()?.listPrimitives() ?? []) {
        const count = prim.getAttribute('POSITION').getCount();
        const indices = prim.getIndices().getArray();
        triangles += indices.length / 3;
        assert.ok(indices.every(i => i < count), file);
        for (const attr of prim.listAttributes()) assert.equal(attr.getCount(), count, file);
        if (prim.getMaterial()?.getName() === 'paint') {
          paint++;
          assert.ok(prim.getAttribute('COLOR_0')?.getNormalized(), file);
        }
      }
    }
    assert.ok(paint > 0, file);
    assert.ok(triangles < (car === 'corolla' ? 27000 : 53000), file);
  }
});
