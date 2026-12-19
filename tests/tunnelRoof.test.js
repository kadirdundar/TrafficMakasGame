import test from 'node:test';
import assert from 'node:assert/strict';
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { ROAD_HALF_WIDTHS, tunnelRoof } from '../src/world.js';

for (const mode of ['highway', 'twoway']) {
  test(`${mode} tunnel covers both shoulders and the seam between sections`, () => {
    const half = ROAD_HALF_WIDTHS[mode];
    const roof = new Mesh(tunnelRoof(half), new MeshBasicMaterial({ side: DoubleSide }));
    const ray = new Raycaster();
    for (const z of [-10.5, 0, 10.5]) {
      for (const x of [-half, 0, half]) {
        for (let degrees = -85; degrees <= 85; degrees += 5) {
          const angle = degrees * Math.PI / 180;
          ray.set(new Vector3(x, 1.25, z), new Vector3(Math.sin(angle), Math.cos(angle), 0));
          assert.ok(ray.intersectObject(roof).length, `open roof at x=${x}, z=${z}, angle=${degrees}`);
        }
      }
    }
    ray.set(new Vector3(0, 1.25, 0), new Vector3(0, 0, -1));
    assert.equal(ray.intersectObject(roof).length, 0);
  });
}
