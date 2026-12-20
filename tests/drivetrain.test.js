import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { cruiseBlend, nextGear, resolveDrivetrain, rpmInGear } from '../src/progression/drivetrain.js';
import { CLASSIC_PHYSICS, carStats } from '../src/progression/performance.js';
import { MAX_UPGRADE_LEVEL, UPGRADES } from '../src/progression/config.js';

test('full throttle settles in top gear across the garage without hunting or hitting redline', async () => {
  // Load the actual Vite car registry, including its import.meta.glob, without opening a port.
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { CAR_LIST } = await vite.ssrLoadModule('/src/cars/index.js');
    assert.ok(CAR_LIST.length);
    const upgrades = Object.fromEntries(UPGRADES.map(({ id }) => [id, MAX_UPGRADE_LEVEL]));
    for (const car of CAR_LIST) {
      const ratios = [...car.drivetrain.gears];
      for (const max of [CLASSIC_PHYSICS.maxSpeed, carStats(car).topSpeed, carStats(car, upgrades).topSpeed]) {
        const box = resolveDrivetrain(car, max);
        const label = `${car.id} at ${max} km/h`;
        let gear = 1;
        for (let speed = 0; speed <= max; speed += 0.5) {
          const next = nextGear(box, speed, gear, 1);
          assert.ok(next >= gear, label);
          gear = next;
        }
        assert.equal(gear, ratios.length, label);
        assert.equal(nextGear(box, max - 5, gear, 1), gear, label);
        assert.ok(rpmInGear(box, max, gear) <= box.redline * 0.73, label);
        assert.deepEqual(car.drivetrain.gears, ratios);
      }
    }
  } finally {
    await vite.close();
  }
});

test('cruise fades in only near the limit and leaves normal kickdown intact', () => {
  const box = resolveDrivetrain(null, 250);
  assert.equal(cruiseBlend(220, 250), 0);
  assert.equal(cruiseBlend(232.5, 250), 0.5);
  assert.equal(cruiseBlend(245, 250), 1);
  assert.equal(cruiseBlend(250, 250), 1);
  assert.ok(nextGear(box, 120, 8, 1) < 8);
});
