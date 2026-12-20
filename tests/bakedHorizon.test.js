import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { CompressedTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { loadHorizon } from '../src/bakedSurfaces.js';
import { createHorizon } from '../src/coastalRoute.js';
import { HighwayWorld } from '../src/world.js';

test('Blender panorama fits the three existing sky rows', async () => {
  const image = sharp('src/surfaces/bogaz.webp');
  const { width, height, hasAlpha } = await image.metadata();
  assert.deepEqual([width, height, hasAlpha], [2048, 576, false]);
  const pixels = await image.removeAlpha().raw().toBuffer();
  // The sky in the top row of the atlas is daylight; the last row is night.
  const luminance = row => {
    const start = (row * 192 + 45) * width * 3;
    return pixels.subarray(start, start + width * 3).reduce((a, b) => a + b);
  };
  assert.ok(luminance(0) > luminance(1) && luminance(1) > luminance(2));
});

test('swapping the panorama keeps one map, the active fade and the road-level waterline', () => {
  const world = Object.create(HighwayWorld.prototype);
  const kept = [];
  const keep = asset => { kept.push(asset); return asset; };
  const mesh = world.horizon = createHorizon(keep, true, { width: 2048, height: 576 });
  const { map } = mesh.material;
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
  mesh.material.onBeforeCompile(shader);
  mesh.setSky('day', 'sunset', 0.5);
  const image = { width: 2048, height: 576 };
  const version = map.version;
  world.installHorizon(image);
  assert.equal(map, mesh.material.map);
  assert.equal(map.image, image);
  assert.equal(map.version, version + 1);
  assert.equal(map.wrapS, RepeatWrapping);
  assert.equal(map.colorSpace, SRGBColorSpace);
  assert.equal(kept.filter(a => a.isTexture).length, 1);
  assert.equal(mesh.position.y, 42);
  assert.deepEqual(shader.uniforms.horizonRows.value.toArray(), [2 / 3, 1 / 3, 0.5, 0]);
  mesh.setSky('night', 'rain', 0.7);
  assert.deepEqual(shader.uniforms.horizonRows.value.toArray(), [0, 0, 0.7, 0.7]);
  world.horizon = null;
  world.installHorizon(image);
  assert.equal(createHorizon(keep, true, world.bakedHorizon).material.map.image, image);
});

test('invalid or unavailable panorama leaves the fallback available', async t => {
  const previous = globalThis.Image;
  t.after(() => {
    if (previous === undefined) delete globalThis.Image;
    else globalThis.Image = previous;
  });
  globalThis.Image = class { async decode() { throw new Error('offline'); } };
  assert.equal(await loadHorizon(), null);
  globalThis.Image = class { async decode() { this.naturalWidth = 2048; this.naturalHeight = 192; } };
  assert.equal(await loadHorizon(), null);
});

test('compressed coast atlas has three rows and a complete mip chain', async () => {
  const file = await readFile('src/surfaces/bogaz.ktx2');
  assert.equal(file.toString('ascii', 1, 7), 'KTX 20');
  assert.deepEqual([20, 24, 40].map(offset => file.readUInt32LE(offset)), [3072, 864, 12]);
});

test('compressed horizon releases the fallback and survives a road layout rebuild', () => {
  const world = Object.create(HighwayWorld.prototype);
  const assets = world._sceneryDisposables = new Set();
  const keep = asset => { assets.add(asset); return asset; };
  world.horizon = createHorizon(keep, true, { width: 2048, height: 576 });
  const oldMap = world.horizon.material.map;
  let disposed = false;
  oldMap.addEventListener('dispose', () => { disposed = true; });
  const map = new CompressedTexture([], 3072, 864);
  world.installHorizon(map);
  assert.ok(disposed && !assets.has(oldMap) && assets.has(map));
  assert.equal(world.horizon.material.map, map);
  assert.equal(map.wrapS, RepeatWrapping);
  assert.equal(map.colorSpace, SRGBColorSpace);
  for (const item of assets) item.dispose();
  assets.clear();
  const rebuilt = createHorizon(keep, true, world.bakedHorizon);
  assert.equal(rebuilt.material.map, map);
  assert.ok(assets.has(map));
});
