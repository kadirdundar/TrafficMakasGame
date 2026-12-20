import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundEngine } from '../src/audio.js';

// Capture Web Audio targets without requiring an audio device.
function steadyEngine(speed) {
  const sound = new SoundEngine();
  sound.setEngineProfile({ maxSpeed: 250, insulation: 0.4 });
  sound.running = true;
  sound.ctx = { currentTime: 0 };
  const param = () => ({ setTargetAtTime(value) { this.value = value; } });
  for (const key of ['engineGain', 'turboGain', 'roadGain', 'windGain', 'lopeDepth', 'driveGain']) {
    sound[key] = { gain: param() };
  }
  for (const key of ['lopeLfo', 'cabinFilter', 'turboFilter', 'roadFilter', 'windFilter']) {
    sound[key] = { frequency: param() };
  }
  for (const key of ['firingA', 'firingB', 'halfOrder', 'crankOrder']) {
    sound[key] = { o: { frequency: param() } };
  }
  for (let frame = 1; frame <= 300; frame++) {
    sound.ctx.currentTime = frame / 60;
    sound.updateEngine(4500, 1, speed, false);
  }
  return sound;
}

test('at equal RPM, cruising softens the engine and turbo without detuning the motor', () => {
  const pulling = steadyEngine(210);
  const cruising = steadyEngine(250);
  assert.equal(cruising.firingA.o.frequency.value, 300);
  assert.ok(cruising.engineGain.gain.value < pulling.engineGain.gain.value * 0.75);
  assert.ok(cruising.cabinFilter.frequency.value < pulling.cabinFilter.frequency.value);
  assert.ok(cruising.turboGain.gain.value < pulling.turboGain.gain.value);
  assert.equal(cruising.lifted, false);
});
