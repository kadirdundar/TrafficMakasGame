import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, Scene } from 'three';
import { cacheVehicleParts, renderMainView } from '../src/vehicleTransforms.js';

test('rigid parts track moving parents, including hidden parts and nonzero offsets', () => {
  const body = new Group();
  const lamp = new Mesh();
  const trim = new Mesh();
  trim.position.x = 2;
  body.add(lamp, trim);
  cacheVehicleParts(body, null, true);
  assert.equal(lamp.matrixAutoUpdate, false);
  assert.equal(body.matrixAutoUpdate, true);
  for (const angle of [0.1, 0.6, -0.2]) {
    lamp.visible = angle < 0;
    body.position.z += 2;
    body.rotation.y = angle;
    body.updateMatrixWorld();
    assert.ok(lamp.matrixWorld.equals(body.matrixWorld));
    assert.ok(trim.matrixWorld.equals(body.matrixWorld.clone().multiply(trim.matrix)));
  }
});

test('wipers and steering can move while cabin trim stays locally fixed', () => {
  const root = new Group(), pivot = new Group(), trim = new Mesh(), wiper = new Mesh();
  pivot.add(trim);
  root.add(pivot, wiper);
  cacheVehicleParts(root, new Set([wiper, pivot]));
  pivot.rotation.z = 0.4;
  wiper.rotation.x = 0.3;
  root.updateMatrixWorld();
  assert.equal(trim.matrixAutoUpdate, false);
  assert.ok(trim.matrixWorld.equals(pivot.matrixWorld));
  assert.ok(!wiper.matrixWorld.equals(root.matrixWorld));
});

test('only reuse transforms after a mirror pass and restore scene flags even on failure', () => {
  const scene = new Scene();
  const states = [];
  const renderer = { render(s) { states.push(s.matrixWorldAutoUpdate); } };
  for (const drawn of [false, true, undefined]) renderMainView(renderer, scene, null, drawn);
  assert.deepEqual(states, [true, false, true]);
  assert.throws(() => renderMainView({ render() { throw Error('render'); } }, scene, null, true));
  assert.equal(scene.matrixWorldAutoUpdate, true);
  scene.matrixWorldAutoUpdate = false;
  renderMainView(renderer, scene, null, true);
  assert.equal(scene.matrixWorldAutoUpdate, false);
});
