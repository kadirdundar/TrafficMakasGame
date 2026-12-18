import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, MeshBasicMaterial, Scene } from 'three';
import { DrawBatcher } from '../src/drawBatcher.js';
import { getZoneAt } from '../src/world.js';
import { sceneryVariant } from '../src/coastalRoute.js';
import { probeZone } from '../src/perfProbe.js';

test('zone measurements use the actual route, including replay seeks and loop seams', () => {
  for (const [s, expected] of [[-1, 'forest'], [0, 'coast'], [3000, 'bridge'], [4500, 'city'],
    [6000, 'tunnel'], [7000, 'forest'], [10000, 'coast']]) {
    assert.equal(probeZone({ roadMode: 'highway', worldDistM: s, currentZone: getZoneAt(s) }), expected);
  }
  assert.equal(probeZone({ roadMode: 'twoway', currentZone: 'highway' }), 'twoway');
});

test('each full scenery cycle reuses the pool in a different order and repeats on the next lap', () => {
  let last;
  for (let start = 0; start + 360 < 10000; start += 360) {
    const ids = Array.from({ length: 18 }, (_, i) => sceneryVariant(start + i * 20 + 10, 18));
    assert.equal(new Set(ids).size, 18);
    assert.notDeepEqual(ids, last);
    assert.equal(ids[0], sceneryVariant(10000 + start + 10, 18));
    last = ids;
  }
});

test('hidden batch members resume with the correct geometry and paint', () => {
  const scene = new Scene();
  const bat = new DrawBatcher(scene);
  const a = new BoxGeometry();
  const b = new BoxGeometry(2, 1, 1);
  const cars = [a, b].map(g => {
    const mesh = new Mesh(g, new MeshBasicMaterial());
    mesh.userData.batchTint = true;
    mesh.userData.batchGeometries = [a, b];
    scene.add(mesh);
    return mesh;
  });
  bat.watch(() => cars);
  bat.update();
  const car = cars[0];
  const p = bat.proxies.get(car);
  car.visible = false;
  car.geometry = b;
  car.material.color.setHex(0xff0000);
  bat.update();
  bat.syncGeometries();
  assert.equal(p.visible, false);
  assert.equal(p.geometry, a);
  car.visible = true;
  bat.update();
  assert.equal(p.visible, true);
  assert.equal(p.geometry, b);
  assert.equal(p.color.getHex(), 0xff0000);
});
