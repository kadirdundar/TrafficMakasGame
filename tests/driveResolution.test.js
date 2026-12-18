import test from 'node:test';
import assert from 'node:assert/strict';
import { DriveResolution } from '../src/driveResolution.js';
import { nearScenery, roadsideShrubs } from '../src/coastalRoute.js';
import { shadePavement } from '../src/roadSurface.js';

function drive(controller, seconds, rate, target = 60) {
  for (let i = 0; i < seconds * rate; i++) controller.step(1 / rate, target);
  return controller.scale;
}

test('fixed quality and battery saver never adapt', () => {
  assert.equal(drive(new DriveResolution(), 12, 40), 1);
  assert.equal(drive(new DriveResolution(true), 12, 25, 30), 1);
});

test('ignore startup, drop at sustained low FPS and recover gradually', () => {
  const c = new DriveResolution(true);
  assert.equal(drive(c, 4, 40), 1);
  assert.equal(c.step(2, 60), 1);
  assert.equal(drive(c, 2, 40), .9);
  assert.equal(drive(c, 6, 40), .8);
  assert.equal(drive(c, 5, 60), .8);
  assert.equal(drive(c, 2, 60), .9);
  assert.equal(drive(c, 7, 60), 1);
});

test('adaptive viewport keeps the buffer and restores the full camera framing', () => {
  const canvas = { width: 1448, height: 559, style: {} };
  const calls = [];
  const r = { domElement: canvas, getPixelRatio: () => 1.7, setViewport: (...args) => calls.push(args) };
  const c = new DriveResolution(true);
  drive(c, 10, 45);
  c.apply(r);
  c.apply(r);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map(x => Math.round(x * 1.7)), [0, 0, 1158, 447]);
  assert.equal(canvas.style.transformOrigin, 'left bottom');
  c.reset();
  c.apply(r);
  assert.equal(canvas.style.transform, '');
  assert.deepEqual(calls[1].map(x => Math.round(x * 1.7)), [0, 0, 1448, 559]);
});

test('roadside details use a dead band, stay clear of lanes and share the tree atlas', () => {
  assert.equal(nearScenery(108, false), true);
  assert.equal(nearScenery(120, true), true);
  assert.equal(nearScenery(120, false), false);
  assert.equal(nearScenery(131, true), false);
  for (let i = 0; i < 21; i++) for (const side of [-1, 1]) {
    const mesh = roadsideShrubs(i, side);
    const { position, uv } = mesh.attributes;
    for (let j = 0; j < position.count; j++) {
      assert.ok(position.getX(j) * side > 9);
      assert.ok(uv.getY(j) < .125 && uv.getY(j) > 0);
    }
    mesh.dispose();
  }
});

test('wet highlights reuse the packed mask without extra texture samples', () => {
  const shader = { fragmentShader: '#include <emissivemap_fragment>' };
  shadePavement(shader, true);
  assert.match(shader.fragmentShader, /0.235 \* water/);
  assert.doesNotMatch(shader.fragmentShader, /texture2D/);
});
