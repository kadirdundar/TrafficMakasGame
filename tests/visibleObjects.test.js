import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { skipHiddenTransforms } from '../src/visibleTransforms.js';
import { DrawBatcher } from '../src/drawBatcher.js';

test('hidden road zones and inactive cars skip transforms and catch up on their first visible frame', () => {
  const root = new Group(), zone = new Group(), part = new Mesh();
  root.add(zone);
  zone.add(part);
  part.position.z = -2;
  skipHiddenTransforms(root);
  root.updateMatrixWorld();
  const initial = part.matrixWorld.clone();
  for (const hidden of [root, zone, part]) {
    hidden.visible = false;
    root.position.x += 10;
    zone.rotation.y += .15;
    part.position.z -= 2;
    root.updateMatrixWorld(true);
    assert.ok(initial.equals(part.matrixWorld));
    hidden.visible = true;
    root.updateMatrixWorld();
    const expected = root.matrix.clone().multiply(zone.matrix).multiply(part.matrix);
    assert.ok(expected.equals(part.matrixWorld));
    initial.copy(expected);
  }
});

test('instancing retains the union of main and mirror views, respects layers and follows replay', () => {
  const scene = new Scene(), root = new Group();
  const geo = new BoxGeometry(), mat = new MeshBasicMaterial();
  const front = new Mesh(geo, mat), back = new Mesh(geo, mat), side = new Mesh(geo, mat);
  front.position.z = -10;
  back.position.z = 10;
  side.position.x = 10;
  const posts = [new Mesh(geo, mat), new Mesh(geo, mat)];
  posts.forEach((m, i) => { m.layers.set(1); m.position.z = i ? 10 : -10; });
  scene.add(root);
  root.add(front, back, side, ...posts);
  const batcher = new DrawBatcher(scene);
  batcher.watch(() => root.parent ? [root] : []);
  const main = new PerspectiveCamera(), mirror = new PerspectiveCamera(), drone = new PerspectiveCamera();
  main.layers.enable(1);
  mirror.rotation.y = Math.PI;
  drone.rotation.y = -Math.PI / 2;
  scene.add(main, mirror, drone);
  scene.updateMatrixWorld();
  function submit(camera, first = camera) {
    batcher.frame(camera);
    scene.onBeforeRender(null, scene, first);
    scene.onBeforeRender(null, scene, camera);
  }
  submit(main, mirror);
  const traffic = batcher.proxies.get(front).batch.mesh;
  const roadside = batcher.proxies.get(posts[0]).batch.mesh;
  assert.equal(traffic.count, 2);
  assert.equal(roadside.count, 1);
  submit(main);
  assert.equal(traffic.count, 1);
  submit(drone);
  assert.equal(traffic.count, 1);
  assert.equal(roadside.count, 0);
  const instance = new Matrix4();
  traffic.getMatrixAt(0, instance);
  assert.ok(instance.equals(side.matrixWorld));
  root.visible = false;
  submit(main, mirror);
  assert.equal(traffic.count, 0);
  root.visible = true;
  submit(main, mirror);
  assert.equal(traffic.count, 2);
});

test('a hidden subtree leaves its batch and returns with current geometry and position', () => {
  const scene = new Scene(), parent = new Group(), root = new Group();
  const mat = new MeshBasicMaterial();
  const a = new Mesh(new BoxGeometry(), mat), b = new Mesh(new BoxGeometry(2, 2, 2), mat);
  scene.add(parent);
  parent.add(root);
  root.add(a, b);
  const batcher = new DrawBatcher(scene);
  batcher.watch(() => root.parent ? [root] : []);
  batcher.update();
  const p = batcher.proxies.get(a);
  assert.equal(p.batch.mesh.getVisibleAt(p.id), true);
  parent.visible = false;
  a.geometry = b.geometry;
  a.position.z = 22;
  scene.updateMatrixWorld();
  batcher.update();
  batcher.syncGeometries();
  assert.equal(p.batch.mesh.getVisibleAt(p.id), false);
  assert.notEqual(p.geometry, a.geometry);
  parent.visible = true;
  batcher.update();
  assert.equal(p.batch.mesh.getVisibleAt(p.id), true);
  assert.equal(p.geometry, a.geometry);
  const m = new Matrix4();
  p.batch.mesh.getMatrixAt(p.id, m);
  assert.ok(m.equals(a.matrixWorld));
  scene.remove(parent);
  parent.remove(root);
  batcher.update();
  assert.equal(p.batch.mesh.visible, false);
  batcher.refresh();
  batcher.update();
  assert.equal(batcher.proxies.size, 0);
});
