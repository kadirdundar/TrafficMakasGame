import test from 'node:test';
import assert from 'node:assert/strict';
import { Color, RGFormat } from 'three';
import { channelPair } from '../src/packedTexture.js';
import { GarageHall } from '../src/garageScene.js';
import { HighwayWorld } from '../src/world.js';

test('packed masks retain the selected channels and canvas orientation', () => {
  const ctx = {
    canvas: { width: 2, height: 1 },
    getImageData: () => ({ data: Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8) }),
  };
  const mask = channelPair(ctx, 0, 3);
  assert.equal(mask.format, RGFormat);
  assert.deepEqual(mask.image.data, Uint8Array.of(1, 4, 5, 8));
  assert.equal(mask.flipY, true);
  assert.equal(mask.generateMipmaps, true);
});

test('shorter road tiles preserve asphalt density across layouts', t => {
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
  for (const roadMode of ['highway', 'twoway', 'track']) {
    const world = { roadMode, drawRoadMarkings() {} };
    const map = HighwayWorld.prototype.createRoadCanvasTexture.call(world);
    assert.equal(map.image.height, roadMode === 'track' ? 1024 : 256);
    assert.equal(map.repeat.y * map.image.height, 22 * 1024);
  }
});

test('garage reflections bake on first use and only on colour changes thereafter', () => {
  let bakes = 0;
  const hall = {
    scene: {}, count: 0, accent: new Color(), ledMat: { color: new Color() },
    reflections: { update() { this.target = {}; return ++bakes; } },
  };
  for (const color of [0xffffff, 0xffffff, 0xff0000, 0xff0000]) {
    GarageHall.prototype.setAccent.call(hall, new Color(color));
  }
  assert.equal(bakes, 2);
  assert.equal(hall.scene.environment, 2);
});
