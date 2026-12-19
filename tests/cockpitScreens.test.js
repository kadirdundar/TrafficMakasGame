import test from 'node:test';
import assert from 'node:assert/strict';
import { updateScreens } from '../src/cockpitScreens.js';

function screen(refresh) {
  return {
    name: refresh === 'center' ? 'center' : 'cluster',
    refresh,
    ctx: { setTransform() {}, fillRect() {} },
    logical: [240, 80], canvas: { width: 960, height: 320 },
    texture: { uploads: 0, set needsUpdate(value) { if (value) this.uploads++; } },
  };
}

function setup(...kinds) {
  const screens = kinds.map(screen);
  const state = {
    speedKmh: 80, rpm: 2400, redline: 6500, gear: 4, highBeam: false,
    odometerKm: 100.1, radio: { active: false, title: '' },
  };
  function frame(now, accent = 1, max = 260) {
    const paints = [];
    updateScreens(screens, name => paints.push(name), state, max, accent, now);
    return paints;
  }
  return { screens, state, frame };
}

test('static screens retain their textures and moving needles keep the 80 ms cadence', () => {
  const { screens, state, frame } = setup('cluster');
  for (let i = 0; i < 600; i++) frame(i * 1000 / 60);
  assert.equal(screens[0].texture.uploads, 1);
  for (let i = 0; i < 600; i++) {
    state.rpm += 3;
    frame(10000 + i * 1000 / 60);
  }
  assert.equal(screens[0].texture.uploads, 121);
});

test('small changes accumulate without hiding digital speed, redline or warning changes', () => {
  const { state, frame } = setup('cluster');
  state.speedKmh = 80.499;
  state.rpm = 6250;
  frame(0);
  state.speedKmh = 80.501;
  assert.deepEqual(frame(80), ['cluster']);
  state.rpm += .1;
  assert.deepEqual(frame(160), ['cluster']);
  state.rpm += .6;
  assert.deepEqual(frame(240), []);
  state.rpm += .6;
  assert.deepEqual(frame(320), ['cluster']);
  state.gear++;
  assert.deepEqual(frame(400), ['cluster']);
  state.highBeam = true;
  assert.deepEqual(frame(480), ['cluster']);
  state.odometerKm += .2;
  assert.deepEqual(frame(560), []);
  state.odometerKm += 1;
  assert.deepEqual(frame(640), ['cluster']);
  assert.deepEqual(frame(720, 2), ['cluster']);
  assert.deepEqual(frame(800, 2, 300), ['cluster']);
});

test('both displays initialize together and center updates wait at most one frame', () => {
  const { state, frame } = setup('cluster', 'center');
  assert.deepEqual(frame(0), ['cluster', 'center']);
  state.speedKmh++;
  assert.deepEqual(frame(85), ['cluster']);
  assert.deepEqual(frame(100), ['center']);
  state.speedKmh++;
  assert.deepEqual(frame(190), ['cluster']);
  state.speedKmh++;
  assert.deepEqual(frame(300), ['cluster', 'center']);
});

test('radio title, playback, progress and clock update only the affected displays', t => {
  let minute = 10;
  t.mock.method(Date, 'now', () => minute * 60000);
  const { state, frame } = setup('radioCluster', 'center');
  frame(0);
  state.radio.active = true;
  assert.deepEqual(frame(80), ['cluster']);
  assert.deepEqual(frame(96), ['center']);
  assert.deepEqual(frame(345), []);
  assert.deepEqual(frame(346), ['center']);
  state.radio.title = 'Song';
  assert.deepEqual(frame(430), ['cluster']);
  assert.deepEqual(frame(446), ['center']);
  state.radio.active = false;
  assert.deepEqual(frame(530), ['cluster']);
  assert.deepEqual(frame(546), ['center']);
  assert.deepEqual(frame(900), []);
  minute++;
  assert.deepEqual(frame(920), ['center']);
});

test('unrecognized custom displays continue painting even with constant inputs', () => {
  const { frame } = setup(undefined);
  frame(0);
  assert.deepEqual(frame(79), []);
  assert.deepEqual(frame(80), ['cluster']);
});
