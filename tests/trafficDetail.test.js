import test from 'node:test';
import assert from 'node:assert/strict';
import { DrawBatcher } from '../src/drawBatcher.js';
import { Color, Scene } from 'three';
import { TrafficManager } from '../src/traffic.js';
import { applyPaint, trafficDetail } from '../src/vehicleModels.js';

test('distance tiers handle jumps, hysteresis and quality choices', () => {
  assert.deepEqual([24, 25, 60, 120].map(d => trafficDetail(d, 0)), [0, 1, 2, 3]);
  assert.equal(trafficDetail(58, 2), 2);
  assert.equal(trafficDetail(56, 2), 1);
  assert.equal(trafficDetail(4, 3), 0);
  assert.equal(trafficDetail(40, 0, 'performance'), 2);
  assert.equal(trafficDetail(40, 0, 'high'), 0);
});

function triangles(group) {
  let total = 0;
  group.traverseVisible(mesh => {
    const geo = mesh.geometry;
    if (geo) total += (geo.index || geo.attributes.position).count / 3;
  });
  return total;
}

test('standard traffic uses shared lighter meshes and restores lamps and geometry after the mirror', t => {
  stubCanvas(t);
  const traffic = new TrafficManager(new Scene(), { quality: 'performance' });
  assert.equal(traffic.modelRequest, undefined);
  assert.equal(traffic.vehicles.length, 24);
  for (const { visual, mesh } of traffic.vehicles) {
    mesh.visible = true;
    // The plate stays in the batch across the old 25 m cutoff, in every mode.
    const plate = visual.body.children.find(part => part.material.map);
    for (const mode of ['performance', 'balanced', 'high']) {
      for (const distance of [50, 49, 26, 24]) {
        visual.setDistance(distance, mode);
        assert.equal(plate.visible, distance < 50);
      }
    }
    const counts = [5, 40, 80, 150].map(d => {
      visual.setDistance(d);
      return triangles(mesh);
    });
    assert.ok(counts.every((n, i) => n > 0 && (!i || n < counts[i - 1])), visual.style);
    assert.ok(counts[3] <= 600);
    visual.setNight(true);
    visual.leftBlinker.visible = true;
    const meshes = [];
    mesh.traverseVisible(m => { if (m.geometry) meshes.push(m); });
    const lampsOff = meshes.map(m => m.geometry);
    visual.setBraking(true);
    assert.ok(meshes.some((m, i) => m.geometry !== lampsOff[i]));
    visual.setDistance(5);
    const before = triangles(mesh);
    const saved = [];
    mesh.traverseVisible(m => { if (m.geometry) saved.push([m, m.geometry]); });
    visual.setMirrorDetail(true);
    assert.ok(triangles(mesh) < before);
    visual.setMirrorDetail(false);
    for (const [part, geometry] of saved) {
      assert.equal(part.visible, true);
      assert.equal(part.geometry, geometry);
    }
  }
});

test('balanced traffic detail follows speed without overriding quality or flickering', () => {
  for (const [speed, threshold] of [[0, 30], [100, 30], [140, 25], [180, 20], [250, 15], [350, 15]]) {
    assert.equal(trafficDetail(threshold, 0, 'balanced', speed), 1);
    assert.equal(trafficDetail(threshold - 1, 0, 'balanced', speed), 0);
    assert.equal(trafficDetail(threshold - 1, 1, 'balanced', speed), 1);
    assert.equal(trafficDetail(threshold - 4, 1, 'balanced', speed), 0);
    assert.equal(trafficDetail(25, 0, 'high', speed), 0);
    assert.equal(trafficDetail(25, 0, 'performance', speed), 1);
  }
});


function stubCanvas(t) {
  // Canvas drawing is irrelevant to the geometry checks. Stub the plate and halo textures.
  const context = new Proxy({}, { get: () => () => ({ width: 100, addColorStop() {} }) });
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
}

test('distant metallic paint follows repaints even when the shell was hidden', t => {
  stubCanvas(t);
  const scene = new Scene();
  const traffic = new TrafficManager(scene, { quality: 'performance' });
  const batcher = new DrawBatcher(scene);
  batcher.watch(() => traffic.vehicles.map(car => car.mesh));
  const { visual, mesh, bodyMat } = traffic.vehicles[0];
  mesh.visible = true;
  const shell = visual.body.children.find(part => part.material.isMeshLambertMaterial);
  for (const [hex, distance] of [[0xb6bdc6, 160], [0x9c0e1b, 85], [0xf1f3f5, 160]]) {
    visual.setDistance(10);
    batcher.update();
    applyPaint(bodyMat, hex);
    visual.setDistance(distance);
    batcher.update();
    assert.ok(shell.visible);
    const proxy = batcher.proxies.get(shell);
    const tint = new Color();
    proxy.batch.mesh.getColorAt(proxy.id, tint);
    assert.equal(bodyMat.color.getHex(), hex);
    assert.ok(tint.toArray().every((component, i) =>
      Math.abs(component - bodyMat.color.toArray()[i] * (1 - bodyMat.metalness)) < 1e-6));
  }
});
