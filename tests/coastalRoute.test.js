import test from 'node:test';
import { PlaneGeometry } from 'three';
import assert from 'node:assert/strict';
import { HighwayWorld, getZoneAt, ZONE_CYCLE_LENGTH } from '../src/world.js';

const highway = Object.create(HighwayWorld.prototype);
highway.roadMode = 'highway';

test('highway zones repeat at the trip odometer boundaries', () => {
  for (const lap of [-1, 0, 1, 9]) {
    for (const [metres, zone] of [
      [0, 'highway'], [2999.99, 'highway'], [3000, 'bridge'], [4499.99, 'bridge'],
      [4500, 'highway'], [5999.99, 'highway'], [6000, 'tunnel'], [6999.99, 'tunnel'],
      [7000, 'highway'], [9999.99, 'highway'],
    ]) assert.equal(getZoneAt(lap * ZONE_CYCLE_LENGTH + metres), zone);
  }
  assert.equal(getZoneAt(3000, 'twoway'), 'highway');
  assert.equal(getZoneAt(5500, 'twoway'), 'tunnel');
  assert.equal(getZoneAt(12500, 'twoway'), 'bridge');
  assert.equal(getZoneAt(6000, 'track'), 'track');
});

test('the bridge and approach follow a straight centreline', () => {
  for (let s = 2000; s <= 4500; s += 5) {
    assert.equal(highway.evalRoadCenterX(s), 0);
    assert.equal(highway.evalRoadDeriv1(s), 0);
  }
});

test('road, steering and camera stay continuous across the route and loop seam', () => {
  let last = highway.evalRoadCenterX(-1);
  for (let s = 0; s <= 10001; s++) {
    const { c, d1, d2 } = highway.evalRoadProfile(s);
    assert.ok(Math.abs(c - last) < 0.38, 'discontinuity at ' + s);
    assert.equal(c, highway.evalRoadCenterX(s + 10000));
    assert.equal(d1, highway.evalRoadDeriv1(s));
    assert.equal(d2, highway.evalRoadDeriv2(s));
    last = c;
  }
});

test('road cross sections share slots and rebuild after geometry changes', () => {
  const world = Object.create(HighwayWorld.prototype);
  world.curvableGeometries = [];
  const plane = depth => new PlaneGeometry(10, depth, 1, 2).rotateX(-Math.PI / 2);
  const road = world.registerCurvableGeometry(plane(40));
  const lines = world.registerCurvableGeometry(plane(40));
  world.indexRoadSamples();
  assert.deepEqual(road.samples, lines.samples);
  assert.equal(world.roadSamples.z.length, 3);
  const ground = world.registerCurvableGeometry(plane(80));
  assert.equal(world.roadSamples, null);
  world.indexRoadSamples();
  assert.equal(world.roadSamples.z.length, 5);
  for (const item of [road, lines, ground]) {
    item.samples.forEach((slot, i) => {
      assert.equal(world.roadSamples.z[slot], item.geo.attributes.position.getZ(i));
    });
  }
});
