import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { compileGroup, roadWarmup } from '../src/roadWarmup.js';
import { DrawBatcher } from '../src/drawBatcher.js';

test('warmup covers hidden lights, keeps batch variants and respects view layers', () => {
  const scene = new Scene(), main = new PerspectiveCamera(), mirror = new PerspectiveCamera();
  main.layers.enable(1);
  const geo = new BoxGeometry(), mat = new MeshBasicMaterial();
  const road = new Mesh(geo, mat), copy = road.clone(), sign = road.clone(), lamp = new Mesh();
  const cabin = new Group(), wheel = new Mesh(), source = new Mesh();
  cabin.add(wheel);
  lamp.visible = false;
  sign.layers.set(1);
  source.layers.disableAll();
  const instances = new InstancedMesh(geo, mat, 3);
  scene.add(sign, road, copy, cabin, source, lamp, instances);
  const plan = roadWarmup(scene, main, mirror, cabin);
  assert.deepEqual(plan.main, [sign, wheel, lamp, instances]);
  assert.deepEqual(plan.mirror, [road, lamp, instances]);
  assert.ok(!plan.materials.has(source.material));
  assert.deepEqual(compileGroup(plan.main, 1, 2).children, [wheel, lamp]);
  assert.equal(wheel.parent, cabin);
  assert.equal(lamp.parent, scene);
});

test('batch collection keeps active proxies and restores a removed mesh layer', () => {
  const scene = new Scene(), batch = new DrawBatcher(scene);
  const a = new Mesh(new BoxGeometry(), new MeshBasicMaterial()), b = a.clone();
  scene.add(a, b);
  batch.watch(() => [a, b].filter(m => m.parent));
  batch.update();
  const first = batch.proxies.get(a);
  assert.equal(b.layers.mask, 0);
  scene.remove(b);
  batch.refresh();
  batch.update();
  assert.equal(batch.proxies.get(a), first);
  assert.equal(batch.proxies.has(b), false);
  assert.equal(b.layers.mask, 1);
});
