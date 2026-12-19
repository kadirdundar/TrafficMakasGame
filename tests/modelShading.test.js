import test from 'node:test';
import assert from 'node:assert/strict';
import { Document } from '@gltf-transform/core';
import { bakeAmbientOcclusion, cabinShade, shadeTraffic } from '../tools/lib/ambient-occlusion.mjs';

function panel(doc, name, z, tint) {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const attr = (type, data) => doc.createAccessor().setType(type).setArray(data).setBuffer(buffer);
  const prim = doc.createPrimitive()
    .setMaterial(doc.createMaterial(name))
    .setIndices(attr('SCALAR', new Uint16Array([0, 1, 2])))
    .setAttribute('POSITION', attr('VEC3', new Float32Array([0, 0, z, 1, 0, z, 0, 1, z])))
    .setAttribute('NORMAL', attr('VEC3', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])));
  if (tint) prim.setAttribute('COLOR_0', attr('VEC4', new Uint8Array(tint)).setNormalized(true));
  doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim));
  return prim;
}

test('traffic shading respects LOD boundaries and preserves tint alpha', () => {
  const doc = new Document();
  const tint = [180, 120, 60, 210, 180, 120, 60, 210, 180, 120, 60, 210];
  const near = panel(doc, 'trim', 0, tint);
  const far = panel(doc, 'trim_far', 0, tint);
  const roof = panel(doc, 'body_far', 0.01);
  shadeTraffic(doc);
  assert.deepEqual([...near.getAttribute('COLOR_0').getArray()], tint);
  const shaded = far.getAttribute('COLOR_0').getArray();
  assert.ok(shaded[0] < tint[0] && shaded[0] > shaded[1] && shaded[1] > shaded[2]);
  assert.equal(shaded[3], tint[3]);
  assert.equal(roof.getAttribute('COLOR_0'), null);
});

test('cabin shading uses compact RGB and leaves screens and mirrors alone', () => {
  const doc = new Document();
  const dash = panel(doc, 'dash', 0);
  const screen = panel(doc, 'screen', 0.01);
  const mirror = panel(doc, 'MirrorMaterial', 0.02);
  bakeAmbientOcclusion(doc, cabinShade);
  const colors = dash.getAttribute('COLOR_0');
  assert.equal(colors.getNormalized(), true);
  assert.equal(colors.getArray().byteLength, 9);
  assert.ok(colors.getArray()[0] < 255);
  for (const p of [screen, mirror]) assert.equal(p.getAttribute('COLOR_0'), null);
});
