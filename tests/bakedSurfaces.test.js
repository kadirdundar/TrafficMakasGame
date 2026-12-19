import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { HighwayWorld } from '../src/world.js';
import { stampTrees, replacePixels } from '../src/bakedSurfaces.js';
import { finishBakedTrim } from '../src/cabinFinish.js';

test('bakes fit the existing texture areas, including transparent foliage and tyre contact', async () => {
  for (const [file, width, height, alpha] of [
    ['road.webp', 1024, 256, false], ['barrier.webp', 1024, 128, false],
    ['trees.webp', 1024, 96, true], ['contact.png', 64, 128, true],
  ]) {
    const image = sharp('src/surfaces/' + file);
    const meta = await image.metadata();
    assert.deepEqual([meta.width, meta.height, meta.hasAlpha], [width, height, alpha]);
    if (alpha) {
      const channel = (await image.stats()).channels[3];
      if (file === 'contact.png') {
        // The baked ray samples leave a faint penumbra on the outer texels.
        const pixels = await image.extractChannel(3).raw().toBuffer();
        for (let i = 0; i < pixels.length; i++) {
          if (i < width || i >= pixels.length - width || i % width === 0 || i % width === width - 1)
            assert.ok(pixels[i] < 8);
        }
      } else assert.equal(channel.min, 0);
      assert.equal(channel.max, 255);
    }
  }
});

test('foliage stays below signs and outside the rock, bank and sail samples', () => {
  const calls = [];
  const ctx = { clearRect: (...a) => calls.push(a), drawImage: (...a) => calls.push(a) };
  stampTrees(ctx, 'trees', 672);
  assert.deepEqual(calls, [[15, 672, 1009, 96], ['trees', 15, 0, 1009, 96, 15, 672, 1009, 96]]);
});

test('clear the procedural mask before drawing transparent contact pixels', () => {
  const calls = [];
  const ctx = { clearRect: (...a) => calls.push(a), drawImage: (...a) => calls.push(a) };
  const texture = { image: { width: 64, height: 128, getContext: () => ctx } };
  replacePixels(texture, 'contact');
  assert.deepEqual(calls, [[0, 0, 64, 128], ['contact', 0, 0]]);
  assert.ok(texture.needsUpdate);
});

test('a late bake preserves circuit markings and remains available on switching back', () => {
  const world = { roadMode: 'track', drawRoadMarkings: () => assert.fail() };
  HighwayWorld.prototype.installSurfaces.call(world, { road: 'road', trees: 'trees' });
  assert.equal(world.bakedRoad, 'road');
  assert.equal(world.bakedTrees, 'trees');
});

test('cabin finish leaves instruments and mirrors unchanged', () => {
  for (const name of ['MirrorMaterial', 'w206_screen', 'glass_metallic', 'gauge_chrome', 'AmbientLED']) {
    const material = { name };
    finishBakedTrim(material);
    assert.deepEqual(material, { name });
  }
});

test('both converted traffic detail levels carry a lens sample per tail vertex', async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const dir = 'public/models/traffic/';
  for (const file of readdirSync(dir).filter(name => name.endsWith('.glb'))) {
    const root = (await io.read(dir + file)).getRoot();
    const { lens } = root.listScenes()[0].getExtras();
    for (const [i, name] of ['tail', 'tail_far'].entries()) {
      const mesh = root.listMeshes().find(m => m.getName() === name);
      assert.equal(atob(lens[i]).length, mesh.listPrimitives()[0].getAttribute('POSITION').getCount(), file);
    }
  }
});
