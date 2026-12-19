import * as THREE from 'three';
import { LANE_CENTERS, WEATHER_PRESETS } from './world.js';
import { MERGE_LEAD_M } from './roadClosures.js';
import { TRAFFIC_MASS } from './progression/drivetrain.js';
import {
  advanceTrafficWheelSpin,
  createTrafficVehicle,
  applyPaint,
  paintForIndex,
  pickRandomPaint,
  setVehicleLightsNightMode,
} from './vehicleModels.js';

// Blinker time before a lane change; a car yielding to a Selektör flash moves sooner so the
// flash still clears the lane in time
const LANE_CHANGE_SIGNAL_SEC = 2.0;
// Flowing traffic: how often (per second) a car in one of the two left lanes with a clear road
// ahead moves back over to the right
const KEEP_RIGHT_PER_SEC = 0.12;
// Chance per second that a car stuck behind a slower one tries another lane (it was 0.02 per
// frame: the same at 60 FPS, but half as often at 30 FPS or in the 50 ms online catch-up steps)
const LANE_CHANGE_PER_SEC = 1.2;

// A car going our way never rear-ends a player: within 30 m behind them in their lane it slows
// to a little under their speed. True when it had to brake.
function protectFrom(car, x, z, kmh) {
  if (car.z > z && car.z < z + 30 && Math.abs(car.x - x) < 2.8) {
    const max = Math.max(30, kmh - 14);
    if (car.speedKmh > max) {
      car.speedKmh = max;
      return true;
    }
  }
  return false;
}
const YIELD_SIGNAL_SEC = 1.0;
// How far a driver keeps to the far side of the lane when giving room to a car alongside
const ROOM_OFFSET_M = 0.45;
// A Selektör flash moves cars out of the flasher's path: the player car's half-width plus a margin
const PLAYER_HALF_WIDTH = 0.86;
const PATH_MARGIN_M = 0.25;

// Two-way road (see world.js ROAD_MODES): our lane and the oncoming lane, and cruising speeds
const TWO_WAY_OUR_LANE = 2;
const TWO_WAY_ONCOMING_LANE = 1;
const TWO_WAY_SPEEDS = { truck: 72, van: 80, suv: 86, sedan: 90, sport: 96 };

const VEHICLE_TYPES = [
  { type: 'sedan', width: 1.86, height: 1.42, length: 4.5, baseSpeedKmh: 105 },
  { type: 'sport', width: 1.92, height: 1.28, length: 4.4, baseSpeedKmh: 122 },
  { type: 'suv', width: 2.02, height: 1.72, length: 4.75, baseSpeedKmh: 98 },
  { type: 'van', width: 2.05, height: 2.08, length: 5.1, baseSpeedKmh: 88 },
  { type: 'truck', width: 2.38, height: 3.15, length: 8.6, baseSpeedKmh: 76 },
];
// Their mass is in src/progression/drivetrain.js → TRAFFIC_MASS

// How a body moves on its suspension (see animateBody). `roll` / `pitch` are the lean in rad
// per m/s² of sideways / forward acceleration, capped at maxRoll / maxPitch: tall, softly sprung
// vans and SUVs lean the most, sports cars hardly at all. `bob` is the ride height ripple in m.
const BODY_MOTION = {
  sedan: { roll: 0.0046, maxRoll: 0.04, pitch: 0.0034, maxPitch: 0.02, bob: 0.006 },
  sport: { roll: 0.0028, maxRoll: 0.024, pitch: 0.0022, maxPitch: 0.013, bob: 0.004 },
  suv: { roll: 0.0062, maxRoll: 0.055, pitch: 0.0042, maxPitch: 0.025, bob: 0.008 },
  van: { roll: 0.0068, maxRoll: 0.06, pitch: 0.0044, maxPitch: 0.026, bob: 0.009 },
  truck: { roll: 0.0036, maxRoll: 0.034, pitch: 0.0026, maxPitch: 0.016, bob: 0.011 },
};
// Sideways speed of a lane change (m/s) and the nose angle it is driven at
const LANE_CHANGE_SPEED = 3.4;
const LANE_CHANGE_YAW = 0.065;
// After a knock: hazard lights, brake lights and no lane changes for this long
const HAZARD_SEC = 6;
const SHAKEN_SEC = 1.6;

export class TrafficManager {
  // modelsAfter: the converted car models start downloading once it settles (the menu's
  // turntable car goes first, see main.js → garageFirst)
  constructor(scene, { modelsAfter = Promise.resolve(), quality } = {}) {
    this.quality = ['performance', 'high'].includes(quality) ? quality : 'balanced';
    this.scene = scene;
    this.modelsAfter = modelsAfter;
    this.vehicles = [];
    this.roadMode = 'highway'; // 'highway' | 'twoway'
    this.setDensity('normal'); // 'normal' | 'heavy' | 'extreme' (sets maxVehicles)
    this.isRemoteControlled = false;
    // Lanes shut by road works or a broken-down car (src/roadClosures.js, set by the game)
    this.closures = null;
    this.nightLights = null; // Synced from world.weatherKey in update()

    // Track recent makas timestamp to detect "ÇİFT MAKAS / İĞNE DELİĞİ" (threading the needle between 2 cars)
    this.lastMakasTime = 0;
    this.lastMakasCarId = -1;
    // Mass of the local player's car (kg), set by the game: how hard it shoves a car it hits
    this.playerMass = 1800;

    this.initPool(24);
  }

  setNightLights(night) {
    this.nightLights = night;
    setVehicleLightsNightMode(night);
    for (const car of this.vehicles) {
      car.nightOn = night;
      car.visual.setNight(night);
    }
  }

  // Rear-view mirror pass: every car drawn from its light copy (see createTrafficVehicle)
  setMirrorDetail(on) {
    for (const car of this.vehicles) {
      if (car.mesh.visible && car.mesh.position.z > -5 && car.mesh.position.z < 155) car.visual.setMirrorDetail(on);
    }
  }

  setDensity(mode) {
    this.densityMode = mode;
    if (this.roadMode === 'track') {
      this.maxVehicles = 0;
      return;
    }
    const counts = this.roadMode === 'twoway' ? [8, 12, 16] : [12, 18, 24];
    if (mode === 'normal') this.maxVehicles = counts[0];
    else if (mode === 'heavy') this.maxVehicles = counts[1];
    else this.maxVehicles = counts[2];
  }

  // Motorway or two-way road. The host (or single player) starts a fresh traffic field; a guest
  // just takes the mode and gets the cars from the host's next snapshot.
  setRoadMode(mode) {
    if (mode === this.roadMode) return;
    this.roadMode = mode;
    this.setDensity(this.densityMode);
    if (!this.isRemoteControlled) this.resetTraffic();
  }

  initPool(count) {
    for (let i = 0; i < count; i++) {
      const spec = VEHICLE_TYPES[i % VEHICLE_TYPES.length];
      const variant = Math.floor(i / VEHICLE_TYPES.length);
      const built = createTrafficVehicle(spec, i, variant, paintForIndex(i));

      const car = {
        id: i + 1,
        spec,
        mesh: built.group,
        bodyMat: built.bodyMat,
        visual: built,
        standard: built,
        leftBlinker: built.leftBlinker,
        rightBlinker: built.rightBlinker,
        lane: i % 4,
        targetLane: i % 4,
        x: LANE_CENTERS[i % 4],
        z: -45 - i * 22,
        syncWorldDistM: 45 + i * 22,
        hasSynced: false,
        noCollideUntil: 0,
        pushRemainingZ: 0,
        localOverrideUntil: 0,
        pendingLane: -1, // lane it is signalling for (see signalLaneChange)
        pendingLaneAt: 0,
        holdLaneUntil: 0, // no overtaking lane changes until then (after yielding to a flash)
        laneOffset: 0, // metres from the lane centre (gives room to a car alongside)
        laneOffsetTarget: 0,
        givesRoom: false,
        isBraking: false,
        speedKmh: spec.baseSpeedKmh,
        targetSpeedKmh: spec.baseSpeedKmh,
        changingLaneTimer: 0,
        blinkerDir: 0, // -1 left, +1 right, 0 off
        overtaken: false,
        dir: 1, // 1 drives our way, -1 comes the other way (two-way road)
        active: true,
        // Body on its suspension and the wobble after a knock (see animateBody / shake)
        motion: BODY_MOTION[spec.type],
        bobPhase: i * 2.399,
        sideVel: 0,
        lastSpeedKmh: spec.baseSpeedKmh,
        forwardAccel: 0,
        roll: 0,
        rollVel: 0,
        pitch: 0,
        pitchVel: 0,
        knockYaw: 0,
        knockYawVel: 0,
        knockX: 0,
        knockXVel: 0,
        hazardUntil: 0,
        shakenUntil: 0,
      };

      car.mesh.position.set(car.x, 0, car.z);
      this.scene.add(car.mesh);
      this.vehicles.push(car);
    }

    this.resetTraffic();
    if (this.quality !== 'performance') this.useCarModels();
  }

  // Cars converted from the real car models (src/trafficModels.js) take the place of the
  // procedural ones of their type once they have loaded; until then, and if loading fails, the
  // procedural cars drive on. The loader is a chunk of its own, so the game starts without it.
  useCarModels() {
    if (this.modelRequest) return;
    this.modelsPending = true;
    this.modelRequest = this.modelsAfter
      .then(() => import('./trafficModels.js'))
      .then(async ({ loadTrafficModels, trafficModelFor }) => {
        await loadTrafficModels();
        this.vehicles.forEach((car, i) => {
          const variant = Math.floor(i / VEHICLE_TYPES.length);
          const model = trafficModelFor(car.spec.type, variant);
          if (model) car.converted = createTrafficVehicle(car.spec, i, variant, car.bodyMat.color.getHex(), model);
        });
        // The preference can change while the models are downloading.
        this.applyVisuals();
      })
      .catch((err) => console.warn('Trafik araç modelleri yüklenemedi, çizim araçlar kullanılıyor:', err))
      .finally(() => { this.modelsPending = false; });
  }

  setQuality(quality) {
    if (this.quality === quality || !['performance', 'balanced', 'high'].includes(quality)) return;
    this.quality = quality;
    if (quality !== 'performance') this.useCarModels();
    this.applyVisuals();
  }

  applyVisuals() {
    let swapped = false;
    for (const car of this.vehicles) {
      const next = this.quality === 'performance' ? car.standard : car.converted || car.standard;
      if (next !== car.visual) {
        applyPaint(next.bodyMat, car.bodyMat.color.getHex());
        next.group.position.copy(car.mesh.position);
        next.group.rotation.copy(car.mesh.rotation);
        next.group.visible = car.mesh.visible;
        next.body.rotation.copy(car.visual.body.rotation);
        next.body.position.copy(car.visual.body.position);
        next.leftBlinker.visible = car.leftBlinker.visible;
        next.rightBlinker.visible = car.rightBlinker.visible;
        next.setNight(!!car.nightOn);
        next.setBraking(!!car.isBraking);
        this.scene.remove(car.mesh);
        this.scene.add(next.group);
        car.mesh = next.group;
        car.bodyMat = next.bodyMat;
        car.visual = next;
        car.leftBlinker = next.leftBlinker;
        car.rightBlinker = next.rightBlinker;
        swapped = true;
      }
      next.setDistance(Math.abs(car.z), this.quality);
    }
    if (swapped) this.onModelsReady?.();
  }

  // A knocked car fishtails and is shoved sideways for a moment (both spring back), leans, brakes
  // and drives on with its hazard lights flashing. `side` is the side it was hit towards
  // (+1 right, -1 left, in road terms).
  shake(car, side, nowSec, strength = 1) {
    const dir = side || (Math.random() < 0.5 ? -1 : 1);
    car.knockYawVel += dir * 1.7 * strength;
    car.knockXVel += dir * 2.4 * strength;
    car.rollVel += dir * car.dir * 0.55 * strength;
    car.pitchVel -= 0.2 * strength;
    car.hazardUntil = nowSec + HAZARD_SEC;
    car.shakenUntil = nowSec + SHAKEN_SEC;
    car.holdLaneUntil = Math.max(car.holdLaneUntil, nowSec + HAZARD_SEC);
    car.pendingLane = -1;
    if (car.blinkerDir !== 0 && car.lane === car.targetLane) car.blinkerDir = 0;
  }

  // Suspension: the body leans out of a lane change, dips its nose under braking, squats when it
  // pulls away and ripples a little over the road. Driven by the car's own motion this frame, so
  // it looks the same on the host and on guests.
  animateBody(car, dt, sideSpeed, nowSec) {
    if (!(dt > 0)) return;
    const m = car.motion;
    // Sideways and forward acceleration, from smoothed speeds (the lane change itself starts
    // and stops at once)
    const prevSideVel = car.sideVel;
    car.sideVel += (sideSpeed - car.sideVel) * Math.min(1, dt * 5);
    // After a knock: the tail swings out and comes back, the car is shoved aside and recovers
    car.knockYawVel += (-car.knockYaw * 24 - car.knockYawVel * 4.5) * dt;
    car.knockYaw += car.knockYawVel * dt;
    car.knockXVel += (-car.knockX * 30 - car.knockXVel * 7) * dt;
    car.knockX += car.knockXVel * dt;
    if (Math.abs(car.knockYaw) < 0.0005 && Math.abs(car.knockYawVel) < 0.005) car.knockYaw = car.knockYawVel = 0;
    if (Math.abs(car.knockX) < 0.001 && Math.abs(car.knockXVel) < 0.01) car.knockX = car.knockXVel = 0;

    // Keep steering and collision recovery running even when suspension is subpixel.
    if (Math.abs(car.z) > 60) {
      car.lastSpeedKmh = car.speedKmh;
      if (!car.suspensionIdle) {
        car.suspensionIdle = true;
        car.roll = car.rollVel = car.pitch = car.pitchVel = car.forwardAccel = 0;
        car.visual.body.rotation.set(0, 0, 0);
        car.visual.body.position.y = 0;
      }
      return;
    }
    car.suspensionIdle = false;
    const sideAccel = (car.sideVel - prevSideVel) / dt;
    const rawForward = THREE.MathUtils.clamp((car.speedKmh - car.lastSpeedKmh) / 3.6 / dt, -9, 5);
    car.lastSpeedKmh = car.speedKmh;
    car.forwardAccel += (rawForward - car.forwardAccel) * Math.min(1, dt * 6);

    // Accelerating to the right leans the body left (+roll lifts the right side); cars coming
    // the other way are turned around, so their lean is mirrored
    const targetRoll = THREE.MathUtils.clamp(sideAccel * m.roll, -m.maxRoll, m.maxRoll) * car.dir;
    car.rollVel += ((targetRoll - car.roll) * 90 - car.rollVel * 11) * dt;
    car.roll += car.rollVel * dt;
    // A short nose dip under braking, capped by the existing suspension travel.
    const dive = car.forwardAccel < 0 && car.isBraking ? 1.12 : 1;
    const targetPitch = THREE.MathUtils.clamp(car.forwardAccel * m.pitch * dive, -m.maxPitch, m.maxPitch * 0.6);
    car.pitchVel += ((targetPitch - car.pitch) * 80 - car.pitchVel * 12) * dt;
    car.pitch += car.pitchVel * dt;

    const ripple = Math.min(1, car.speedKmh / 110);
    const t = nowSec + car.bobPhase;
    const heave = (Math.sin(t * 7.3) * 0.6 + Math.sin(t * 11.9) * 0.4) * m.bob * ripple;
    const body = car.visual.body;
    body.rotation.x = car.pitch + Math.sin(t * 5.3) * 0.0016 * ripple;
    body.rotation.z = car.roll;
    // The body turns about the road under its centre: lifted so the low side stays on it
    body.position.y = Math.abs(car.roll) * car.spec.width * 0.25 + Math.abs(car.pitch) * car.spec.length * 0.2 + heave;
  }

  resetTraffic() {
    this.isRemoteControlled = false;
    if (this.roadMode === 'track') {
      this.maxVehicles = 0;
      for (let i = 0; i < this.vehicles.length; i++) {
        const car = this.vehicles[i];
        car.active = false;
        car.mesh.visible = false;
        car.z = -9999;
      }
      return;
    }
    for (let i = 0; i < this.vehicles.length; i++) {
      const car = this.vehicles[i];
      car.active = i < this.maxVehicles;
      car.mesh.visible = car.active;
      car.hasSynced = false;
      if (this.roadMode === 'twoway') this.respawnTwoWay(car, -42 - i * 18, 0, i % 2 === 0 ? 1 : -1);
      else this.respawnVehicle(car, -42 - i * 18);
    }
  }

  getLaneTargetSpeed(lane, spec) {
    if (this.roadMode === 'track') {
      // Racing circuit / Track Day: Cars drive fast and aggressively across all lanes
      const trackBaseSpeeds = [172, 154, 138, 122];
      const base = trackBaseSpeeds[lane] ?? 145;
      const typeOffset = spec.type === 'sport' ? 14 : spec.type === 'sedan' ? 6 : -4;
      return base + typeOffset + (Math.random() * 8 - 4);
    }

    // Lane 0 (Far Left Fast Lane): ~136 - 156 km/h
    // Lane 1 (Left-Center Lane):   ~112 - 128 km/h
    // Lane 2 (Right-Center Lane):  ~92 - 106 km/h
    // Lane 3 (Far Right Slow Lane): ~72 - 86 km/h
    const laneBaseSpeeds = [144, 118, 98, 78];
    const base = laneBaseSpeeds[lane] ?? 100;
    const typeOffset = spec.type === 'sport' ? 8 : spec.type === 'truck' ? -6 : 0;
    return base + typeOffset + (Math.random() * 10 - 5);
  }

  respawnVehicle(car, customZ = null, frontAnchorZ = 0) {
    if (this.roadMode === 'twoway') {
      this.respawnTwoWay(car, customZ, frontAnchorZ);
      return;
    }
    car.dir = 1;
    let lane = Math.floor(Math.random() * 4);
    if (this.roadMode === 'track') {
      if (car.spec.type === 'sport') {
        lane = Math.random() < 0.65 ? 0 : 1;
      } else if (car.spec.type === 'truck') {
        lane = 3;
      }
    } else if (this.densityMode === 'normal') {
      // Akıcı mod: Sol şerit (lane 0) ~%5, soldan ikinci şerit (lane 1) ~%10 araç alır;
      // sol iki şerit makas için ferah kalır.
      // Kamyon ve vanlar kesinlikle sağ şeritlerde (2 veya 3) kalır.
      if (car.spec.type === 'truck') {
        lane = Math.random() < 0.75 ? 3 : 2;
      } else if (car.spec.type === 'van') {
        lane = Math.random() < 0.65 ? 3 : 2;
      } else {
        // Otomobiller (sedan, sport, suv) için şerit seçimi:
        // Kamyon ve vanlar toplam havuzun %40'ı olup tamamı sağ şeritlerde olduğundan,
        // kalan %60'lık binek araç havuzundan %8'i lane 0 (~%5 genel pay),
        // %17'si lane 1 (~%10 genel pay) alır; gerisi sağdaki iki şeride gider.
        const r = Math.random();
        if (r < 0.08) {
          lane = 0;
        } else if (r < 0.25) {
          lane = 1;
        } else if (r < 0.62) {
          lane = 2;
        } else {
          lane = 3;
        }
      }
    } else {
      // Trucks & vans stay in right lanes (2 or 3); sport/sedans prefer left lanes (0, 1, 2)
      if (car.spec.type === 'truck') {
        lane = Math.random() < 0.8 ? 3 : 2;
      } else if (car.spec.type === 'van') {
        lane = Math.random() < 0.6 ? 3 : 2;
      } else if (car.spec.type === 'sport') {
        lane = Math.random() < 0.72 ? 0 : 1;
      } else if (car.spec.type === 'sedan') {
        lane = Math.random() < 0.45 ? 0 : Math.random() < 0.75 ? 1 : 2;
      }
    }

    // Choose a Z position ahead of the leading player (-165m to -300m ahead of frontAnchorZ)
    let z = customZ !== null ? customZ : frontAnchorZ - 165 - Math.random() * 135;

    for (let attempt = 0; attempt < 10; attempt++) {
      lane = this.openLaneNear(lane, z);
      const conflict = this.vehicles.some(
        (other) =>
          other !== car &&
          other.active &&
          other.targetLane === lane &&
          Math.abs(other.z - z) < 24
      );
      if (!conflict) break;
      if (this.densityMode === 'normal') {
        // Akıcı modda sağ şerit araçlarını sol şeritlere kaydırma
        if (lane >= 2) {
          lane = lane === 2 ? 3 : 2;
        } else {
          z -= 25;
        }
      } else if (car.spec.type === 'truck' || car.spec.type === 'van') {
        lane = lane === 3 ? 2 : 3;
      } else {
        lane = (lane + 1) % 4;
      }
      z -= 15;
    }

    // Prevent all 4 lanes from being blocked in the same Z band (always leave a makas corridor!)
    let occupied = 0; // bit per lane
    for (const other of this.vehicles) {
      if (other !== car && other.active && Math.abs(other.z - z) < 20) occupied |= 1 << other.targetLane;
    }
    const occupiedCount = (occupied & 1) + ((occupied >> 1) & 1) + ((occupied >> 2) & 1) + ((occupied >> 3) & 1);
    if (occupiedCount >= 3 && occupied & (1 << lane)) {
      z -= 30;
    }
    lane = this.openLaneNear(lane, z);

    car.lane = lane;
    car.targetLane = lane;
    car.x = LANE_CENTERS[lane];
    car.z = z;

    car.targetSpeedKmh = this.getLaneTargetSpeed(lane, car.spec);
    car.speedKmh = car.targetSpeedKmh;
    this.resetDriving(car);
    // About half of the drivers move over in their lane when side by side with another car
    car.givesRoom = Math.random() < 0.5;
  }

  // Fresh state for a car put back on the road (after respawnVehicle / respawnTwoWay placed it)
  resetDriving(car) {
    car.blinkerDir = 0;
    car.changingLaneTimer = 0;
    car.isBraking = false;
    car.overtaken = false;
    car.pendingLane = -1;
    car.holdLaneUntil = 0;
    car.laneOffset = 0;
    car.laneOffsetTarget = 0;
    car.givesRoom = false;
    car.sideVel = 0;
    car.lastSpeedKmh = car.speedKmh;
    car.forwardAccel = 0;
    car.roll = car.rollVel = car.pitch = car.pitchVel = 0;
    car.knockYaw = car.knockYawVel = car.knockX = car.knockXVel = 0;
    car.hazardUntil = 0;
    car.shakenUntil = 0;

    // Fresh random paint color for variety
    applyPaint(car.bodyMat, pickRandomPaint());

    car.mesh.position.set(car.x, 0, car.z);
    car.mesh.rotation.y = car.dir < 0 ? Math.PI : 0;
  }

  // Two-way road: about half of the cars come the other way. Cars going our way appear ahead of
  // the pack (slower than the players, so they get caught up with). Oncoming ones queue up behind
  // the furthest oncoming car, in small groups with long empty stretches between them: those
  // stretches are the windows to overtake in.
  respawnTwoWay(car, customZ = null, frontAnchorZ = 0, forceDir = null) {
    let dir = forceDir;
    if (dir === null) {
      let oncoming = 0;
      let ours = 0;
      for (const other of this.vehicles) {
        if (other === car || !other.active) continue;
        if (other.dir < 0) oncoming++;
        else ours++;
      }
      dir = oncoming <= ours ? -1 : 1;
    }
    car.dir = dir;
    const lane = dir > 0 ? TWO_WAY_OUR_LANE : TWO_WAY_ONCOMING_LANE;
    let z;
    if (dir > 0) {
      // Anywhere in a long band ahead, at least 55 m from the others: single slow cars and short
      // queues rather than one endless convoy
      const near = customZ !== null ? -60 : frontAnchorZ - 160;
      const far = customZ !== null ? -480 : frontAnchorZ - 480;
      let placed = false;
      for (let attempt = 0; attempt < 12 && !placed; attempt++) {
        z = near + Math.random() * (far - near);
        placed = !this.vehicles.some(
          (other) => other !== car && other.active && other.dir > 0 && Math.abs(other.z - z) < 55
        );
      }
      // Band full: line up behind the furthest one instead
      if (!placed) {
        z = far;
        for (const other of this.vehicles) {
          if (other !== car && other.active && other.dir > 0) z = Math.min(z, other.z - 55);
        }
      }
    } else {
      const anchor = customZ !== null ? 0 : frontAnchorZ;
      let furthest = customZ !== null ? customZ * 2 - 40 : anchor - 250;
      for (const other of this.vehicles) {
        if (other !== car && other.active && other.dir < 0) furthest = Math.min(furthest, other.z);
      }
      const inGroup = Math.random() < 0.55;
      z = furthest - (inGroup ? 22 + Math.random() * 25 : 200 + Math.random() * 250);
      // Never chains on past 1200 m out (it would only be respawned again)
      if (z < anchor - 1200) {
        z = anchor - 1200;
        for (let attempt = 0; attempt < 8; attempt++) {
          const clash = this.vehicles.some((o) => o !== car && o.active && o.dir < 0 && Math.abs(o.z - z) < 22);
          if (!clash) break;
          z += 25;
        }
      }
    }


    car.lane = lane;
    car.targetLane = lane;
    car.x = LANE_CENTERS[lane];
    car.z = z;
    car.targetSpeedKmh = (TWO_WAY_SPEEDS[car.spec.type] ?? 88) + (Math.random() * 12 - 6);
    car.speedKmh = car.targetSpeedKmh;
    this.resetDriving(car);
  }

  // Two-way road driving (host / single player): no lane changes. A car keeps its distance to the
  // one in front in its own direction; after a Selektör flash it keeps right and eases off; an
  // oncoming car with a player coming at it in its lane moves to its edge and brakes.
  driveTwoWay(car, dt, playerSpeedKmh, playerX, peers, nowSec) {
    const dir = car.dir;
    let ahead = null;
    let gapAhead = Infinity;
    for (const other of this.vehicles) {
      if (other === car || !other.active || other.dir !== dir) continue;
      const d = dir > 0 ? car.z - other.z : other.z - car.z;
      if (d > 0 && d < gapAhead) {
        gapAhead = d;
        ahead = other;
      }
    }

    let isBraking = false;
    let target = car.targetSpeedKmh;
    car.laneOffsetTarget = 0;
    if (dir > 0 && nowSec < car.holdLaneUntil) {
      car.laneOffsetTarget = 0.85;
      target *= 0.85;
    }
    if (dir < 0) {
      const threatened = (x, z) => x < 0.2 && z > car.z && z - car.z < 90;
      if (threatened(playerX, 0) || peers.some((p) => threatened(p.x, p.relZ))) {
        car.laneOffsetTarget = -0.8;
        target *= 0.6;
        isBraking = true;
      }
    }

    if (ahead && gapAhead < 22) {
      car.speedKmh = THREE.MathUtils.lerp(car.speedKmh, Math.min(target, ahead.speedKmh * 0.95), dt * 3);
      isBraking = true;
    } else {
      car.speedKmh = THREE.MathUtils.lerp(car.speedKmh, target, dt * (target < car.speedKmh ? 2.5 : 1.5));
    }

    // Never rear-ends a player in its lane (cars going our way only)
    if (dir > 0) {
      if (protectFrom(car, playerX, 0, playerSpeedKmh)) isBraking = true;
      for (const peer of peers) if (protectFrom(car, peer.x, peer.relZ, peer.speedKmh || 90)) isBraking = true;
    }

    car.isBraking = isBraking;
    car.visual.setBraking(isBraking);
    car.z += ((playerSpeedKmh - dir * car.speedKmh) / 3.6) * dt;
  }

  // Distance to the nearest oncoming car still ahead of the local player (Infinity if none)
  nearestOncomingAheadM() {
    let best = Infinity;
    for (const car of this.vehicles) {
      if (car.active && car.dir < 0 && car.z < 0) best = Math.min(best, -car.z);
    }
    return best;
  }

  // Lane shut at scene z by road works or a broken-down car, from `leadM` before it
  laneShut(lane, z, leadM = 0) {
    return Boolean(this.closures?.laneClosedAt(lane, z, leadM));
  }

  // The nearest lane that is open at z (closures are at the edge, so it is on the open side)
  openLaneNear(lane, z, leadM = MERGE_LEAD_M) {
    for (const d of [0, -1, 1, -2, 2, -3, 3]) {
      const l = lane + d;
      if (l >= 0 && l <= 3 && !this.laneShut(l, z, leadM)) return l;
    }
    return lane;
  }

  isLaneClear(car, candidateLane, marginZ = 15, playerX = null, mpContext = null) {
    if (candidateLane < 0 || candidateLane > 3) return false;
    if (this.laneShut(candidateLane, car.z, MERGE_LEAD_M - 40)) return false;
    const candidateX = LANE_CENTERS[candidateLane];

    // Never swerve into the lane if the local player car is nearby in or near that lane
    if (playerX !== null && Math.abs(car.z) < 16) {
      if (Math.abs(candidateX - playerX) < 2.8) {
        return false;
      }
    }

    // Never swerve into the lane if any friend's car is nearby in or near that lane
    if (mpContext?.connected) {
      for (const peer of mpContext.peers) {
        if (Math.abs(car.z - peer.relZ) < 16 && Math.abs(candidateX - peer.x) < 2.8) {
          return false;
        }
      }
    }

    return !this.vehicles.some(
      (other) =>
        other !== car &&
        other.active &&
        (other.lane === candidateLane || other.targetLane === candidateLane) &&
        Math.abs(other.z - car.z) < marginZ
    );
  }

  // Drivers signal first and only move over once the blinker has been on for a while; the
  // move happens in update() if the lane is still clear then, otherwise they give up
  signalLaneChange(car, lane, waitSec) {
    car.pendingLane = lane;
    car.pendingLaneAt = performance.now() / 1000 + waitSec;
    car.blinkerDir = lane < car.targetLane ? -1 : 1;
    car.changingLaneTimer = waitSec + 1.8; // keeps blinking through the move itself
  }

  // Triggered when a player (Host or Guest) flashes Selektör (High-beam)!
  // Only cars actually in the flasher's path (-85m to -8m ahead) react, and only by moving to a
  // lane that clears that path: keep right if that does it, otherwise go left. A car that has
  // already moved out of the way is no longer in the path, so a second flash leaves it alone.
  // playerX / mpContext: the players a car must not swerve into (by default the flasher).
  notifyHighBeamFlash(flasherX, flasherZ = 0, playerX = flasherX, mpContext = null) {
    if (this.isRemoteControlled) return false; // guests: the host decides (notifyLocalSelektor)
    const nowSec = performance.now() / 1000;
    let anyYielded = false;
    if (this.roadMode === 'twoway') {
      // Two-way road: the car ahead signals right, keeps to the edge and eases off for a while
      for (const car of this.vehicles) {
        if (!car.active || car.dir < 0) continue;
        const rel = car.z - flasherZ;
        if (rel >= -8 || rel <= -85) continue;
        if (Math.abs(car.x - flasherX) > car.spec.width / 2 + PLAYER_HALF_WIDTH + PATH_MARGIN_M) continue;
        car.holdLaneUntil = nowSec + 6;
        car.blinkerDir = 1;
        car.changingLaneTimer = 3;
        anyYielded = true;
      }
      return anyYielded;
    }
    for (const car of this.vehicles) {
      if (!car.active || car.pendingLane >= 0) continue;
      const relZToFlasher = car.z - flasherZ; // Negative means ahead of the flashing player
      if (relZToFlasher >= -8 || relZToFlasher <= -85) continue;

      const clearance = car.spec.width / 2 + PLAYER_HALF_WIDTH + PATH_MARGIN_M;
      const blocksPath = (x) => Math.abs(x - flasherX) < clearance;
      if (!blocksPath(car.x)) continue;

      for (const dir of [1, -1]) {
        const lane = car.targetLane + dir;
        if (lane < 0 || lane > 3 || blocksPath(LANE_CENTERS[lane])) continue;
        if (!this.isLaneClear(car, lane, 14, playerX, mpContext)) continue;
        this.signalLaneChange(car, lane, YIELD_SIGNAL_SEC);
        // Having made way, it stays in its new lane for a while instead of cutting back in
        car.holdLaneUntil = nowSec + YIELD_SIGNAL_SEC + 6;
        anyYielded = true;
        break;
      }
    }
    return anyYielded;
  }

  // Apply collision impulse reported by Guest on Host's authoritative vehicle
  applyPeerCarHit(carId, hostWorldDistM, newCarWorldDistM, newSpeedKmh) {
    const car = this.vehicles.find((c) => c.id === carId);
    if (!car) return;
    // Slide it to where the guest shoved it instead of jumping there
    car.pushRemainingZ = hostWorldDistM - newCarWorldDistM - car.z;
    car.speedKmh = newSpeedKmh;
    const nowSec = performance.now() / 1000;
    car.noCollideUntil = nowSec + 1.2;
    this.shake(car, 0, nowSec);
  }

  update(dt, playerSpeedKmh, playerX, callbacks, world = null, mpContext = null) {
    this.hasRearTraffic = false;
    if (this.roadMode === 'track') {
      for (let i = 0; i < this.vehicles.length; i++) {
        const car = this.vehicles[i];
        if (car.active || car.mesh.visible) {
          car.active = false;
          car.mesh.visible = false;
          car.z = -9999;
        }
      }
      return;
    }

    const nowSec = performance.now() / 1000;
    const blinkState = Math.floor(nowSec * 3.5) % 2 === 0;
    advanceTrafficWheelSpin(dt);
    const isConnected = Boolean(mpContext?.connected);
    const activeTargetCount = isConnected
      ? Math.min(this.vehicles.length, this.maxVehicles + 4)
      : this.maxVehicles;

    // Night / dusk / rain: brighter LEDs + glow halos on every traffic car
    if (world) {
      // Through a dusk or dawn the cars switch their lamps one by one, each at its own moment
      const level = world.nightLevel ?? (WEATHER_PRESETS[world.weatherKey]?.streetlightsOn ? 1 : 0);
      const night = level >= 0.5;
      if (night !== this.nightLights) {
        this.nightLights = night;
        setVehicleLightsNightMode(night);
      }
      for (const car of this.vehicles) {
        car.lightAt ??= 0.1 + Math.random() * 0.8;
        const on = level >= 1 || (level > 0 && level > car.lightAt);
        if (on !== car.nightOn) {
          car.nightOn = on;
          car.visual.setNight(on);
        }
      }
    }

    // Traffic has to cover the whole pack: from the leading player to the trailing one
    const peers = isConnected ? mpContext.peers : [];
    let frontMostZ = 0;
    let rearMostZ = 0;
    for (const p of peers) {
      if (p.relZ < frontMostZ) frontMostZ = p.relZ;
      if (p.relZ > rearMostZ) rearMostZ = p.relZ;
    }

    for (let i = 0; i < this.vehicles.length; i++) {
      const car = this.vehicles[i];
      if (!this.isRemoteControlled) {
        const shouldBeActive = i < activeTargetCount;
        // A car brought back into play (someone joined, density raised) starts far ahead of
        // the pack instead of reappearing wherever it was parked
        if (shouldBeActive && !car.active) this.respawnVehicle(car, null, frontMostZ);
        car.active = shouldBeActive;
        car.mesh.visible = car.active;
      }
      if (!car.active) continue;

      const prevZ = car.z;

      if (this.isRemoteControlled) {
        // GUEST MODE: Smooth 60 FPS dead-reckoning from Host's synchronized traffic state!
        car.syncWorldDistM += (car.dir * car.speedKmh / 3.6) * dt;
        const guestWorldDistM = mpContext?.localWorldDistM ?? 0;
        const desiredZ = guestWorldDistM - car.syncWorldDistM;

        if (!car.hasSynced || Math.abs(car.z - desiredZ) > 22) {
          car.z = desiredZ;
          car.hasSynced = true;
          car.overtaken = car.z > 0.5;
        } else {
          car.z = THREE.MathUtils.lerp(car.z, desiredZ, Math.min(1, dt * 18));
        }

        // Smoothly interpolate speed toward targetSpeedKmh between packets
        car.speedKmh = THREE.MathUtils.lerp(car.speedKmh, car.targetSpeedKmh, dt * 1.5);
        car.visual.setBraking(car.isBraking);
      } else if (this.roadMode === 'twoway') {
        this.driveTwoWay(car, dt, playerSpeedKmh, playerX, peers, nowSec);
      } else {
        // HOST / SINGLE-PLAYER AUTHORITATIVE SIMULATION:
        // 1. Check if there is a slower AI car directly ahead in the same lane
        let carAhead = null;
        let minDistAhead = 999;
        for (const other of this.vehicles) {
          if (other === car || !other.active) continue;
          if (other.targetLane === car.targetLane && other.z < car.z) {
            const dist = car.z - other.z;
            if (dist < minDistAhead) {
              minDistAhead = dist;
              carAhead = other;
            }
          }
        }

        let isBraking = false;
        if (carAhead && minDistAhead < 18) {
          // Either change lane with blinker or match speed and brake (only when well ahead of players)
          if (
            car.z < frontMostZ - 16 &&
            car.lane === car.targetLane &&
            car.pendingLane < 0 &&
            nowSec > car.holdLaneUntil &&
            Math.random() < dt * LANE_CHANGE_PER_SEC
          ) {
            const tryLeft = car.lane - 1;
            const tryRight = car.lane + 1;
            if (this.densityMode === 'normal') {
              // Akıcı modda sol şeritlerin sakinliği korunur:
              if (car.spec.type === 'truck' || car.spec.type === 'van') {
                // Kamyon ve vanlar asla sol şeritlere (0 veya 1) geçmez
                if (tryRight <= 3 && this.isLaneClear(car, tryRight, 16, playerX, mpContext)) {
                  this.signalLaneChange(car, tryRight, LANE_CHANGE_SIGNAL_SEC);
                } else if (tryLeft === 2 && this.isLaneClear(car, tryLeft, 16, playerX, mpContext)) {
                  this.signalLaneChange(car, tryLeft, LANE_CHANGE_SIGNAL_SEC);
                }
              } else {
                // Otomobiller sol şeritlerden önce sağa dönmeyi tercih eder, sol şeritlere rastgele akın etmez
                if (tryRight <= 3 && this.isLaneClear(car, tryRight, 16, playerX, mpContext)) {
                  this.signalLaneChange(car, tryRight, LANE_CHANGE_SIGNAL_SEC);
                } else if (tryLeft > 1 && this.isLaneClear(car, tryLeft, 16, playerX, mpContext)) {
                  this.signalLaneChange(car, tryLeft, LANE_CHANGE_SIGNAL_SEC);
                } else if (tryLeft === 1 && Math.random() < 0.06 && this.isLaneClear(car, tryLeft, 16, playerX, mpContext)) {
                  this.signalLaneChange(car, tryLeft, LANE_CHANGE_SIGNAL_SEC);
                }
              }
            } else {
              if (this.isLaneClear(car, tryLeft, 16, playerX, mpContext)) {
                this.signalLaneChange(car, tryLeft, LANE_CHANGE_SIGNAL_SEC);
              } else if (this.isLaneClear(car, tryRight, 16, playerX, mpContext)) {
                this.signalLaneChange(car, tryRight, LANE_CHANGE_SIGNAL_SEC);
              }
            }
          }
          car.speedKmh = THREE.MathUtils.lerp(car.speedKmh, carAhead.speedKmh * 0.92, dt * 4);
          isBraking = true;
        } else {
          const cap = this.closures ? this.closures.speedCapAt(car.z) : Infinity;
          car.speedKmh = THREE.MathUtils.lerp(car.speedKmh, Math.min(car.targetSpeedKmh, cap), dt * 1.5);
          // Akıcı modda sağdan git: sol iki şeritteki araç, önü boşken ara sıra sinyal verip
          // sağa geçer (oyuncuların hemen yanında değilken), böylece sol şeritler açık kalır
          if (
            this.densityMode === 'normal' &&
            car.targetLane <= 1 &&
            car.lane === car.targetLane &&
            car.pendingLane < 0 &&
            car.z < frontMostZ - 16 &&
            nowSec > car.holdLaneUntil &&
            Math.random() < dt * KEEP_RIGHT_PER_SEC &&
            this.isLaneClear(car, car.targetLane + 1, 20, playerX, mpContext)
          ) {
            this.signalLaneChange(car, car.targetLane + 1, LANE_CHANGE_SIGNAL_SEC);
          }
        }

        // Its lane is shut ahead (road works, a broken-down car): signal over to an open lane in
        // good time, and if no gap comes, brake to a stop short of the cones and wait for one
        const shutM = this.closures?.distanceToShut(car.targetLane, car.z) ?? null;
        if (shutM !== null) {
          if (car.pendingLane < 0 && car.lane === car.targetLane) {
            const lane = this.openLaneNear(car.targetLane, car.z);
            if (lane !== car.targetLane && this.isLaneClear(car, lane, 12, playerX, mpContext)) {
              this.signalLaneChange(car, lane, shutM < 60 ? 0.4 : 1.0);
            }
          }
          const room = shutM - 10;
          const maxKmh = room <= 0 ? 0 : Math.sqrt(2 * 3.5 * room) * 3.6;
          if (car.speedKmh > maxKmh) {
            car.speedKmh = maxKmh;
            isBraking = true;
          }
        }

        // Signalled long enough: move over once the lane is clear; if it stays blocked for
        // another 2 s, give up and switch the blinker off
        if (car.pendingLane >= 0 && nowSec >= car.pendingLaneAt) {
          if (this.isLaneClear(car, car.pendingLane, 14, playerX, mpContext)) {
            car.targetLane = car.pendingLane;
            car.targetSpeedKmh = this.getLaneTargetSpeed(car.targetLane, car.spec);
            car.changingLaneTimer = 1.8;
            car.pendingLane = -1;
          } else if (nowSec >= car.pendingLaneAt + 2) {
            car.blinkerDir = 0;
            car.changingLaneTimer = 0;
            car.pendingLane = -1;
          } else {
            car.changingLaneTimer = Math.max(car.changingLaneTimer, 0.5); // keep blinking while waiting
          }
        }

        // Side by side with a car in the next lane: drivers who give room keep to the far side
        // of their lane, which now and then opens a narrow gap to thread between the two
        car.laneOffsetTarget = 0;
        if (car.givesRoom && car.lane === car.targetLane) {
          let side = 0;
          for (const other of this.vehicles) {
            if (other === car || !other.active || Math.abs(other.z - car.z) > 9) continue;
            const laneDiff = other.targetLane - car.targetLane;
            if (laneDiff === 1 || laneDiff === -1) side -= laneDiff;
          }
          // Only one neighbour (or both on the same side): move away from it
          if (side !== 0) car.laneOffsetTarget = Math.sign(side) * ROOM_OFFSET_M;
        }

        // CRITICAL PROTECTION FOR HOST: If this car is behind Host (car.z > 0), do not rear-end Host!
        if (car.z > 0 && car.z < 30 && Math.abs(car.x - playerX) < 2.8) {
          const maxRearSpeed = Math.max(40, playerSpeedKmh - 14);
          if (car.speedKmh > maxRearSpeed) {
            car.speedKmh = maxRearSpeed;
            isBraking = true;
          }
        }

        // CRITICAL PROTECTION FOR GUESTS: a car right behind any guest must not rear-end them
        for (const peer of peers) {
          if (car.z > peer.relZ && car.z < peer.relZ + 30 && Math.abs(car.x - peer.x) < 2.8) {
            const maxPeerRearSpeed = Math.max(40, (peer.speedKmh || 90) - 14);
            if (car.speedKmh > maxPeerRearSpeed) {
              car.speedKmh = maxPeerRearSpeed;
              isBraking = true;
            }
          }
        }

        car.isBraking = isBraking;
        car.visual.setBraking(isBraking);

        // Relative longitudinal movement along Z (Host is at Z = 0)
        const relSpeedMs = (playerSpeedKmh - car.speedKmh) / 3.6;
        car.z += relSpeedMs * dt;
      }

      // 2. Smooth lateral lane changing & blinker lights (runs identically on Host & Guest!)
      const offsetStep = car.laneOffsetTarget - car.laneOffset;
      const offsetRate = this.roadMode === 'twoway' ? 1.4 : 0.6;
      car.laneOffset += Math.sign(offsetStep) * Math.min(Math.abs(offsetStep), dt * offsetRate);
      const targetX = LANE_CENTERS[car.targetLane] + car.laneOffset;
      const dx = targetX - car.x;
      const xBefore = car.x;
      if (Math.abs(dx) > 0.04) {
        car.x += Math.sign(dx) * Math.min(Math.abs(dx), dt * LANE_CHANGE_SPEED);
      } else {
        car.x = targetX;
        car.lane = car.targetLane;
      }
      // The nose follows the (smoothed) sideways speed, so the car turns into a lane change and
      // straightens out of it instead of snapping to an angle
      this.animateBody(car, dt, (car.x - xBefore) / dt, nowSec);
      const laneChangeYaw = -car.dir * car.sideVel * (LANE_CHANGE_YAW / LANE_CHANGE_SPEED);

      if (car.changingLaneTimer > 0) {
        car.changingLaneTimer -= dt;
        if (car.changingLaneTimer <= 0) car.blinkerDir = 0;
      }

      const hazard = nowSec < car.hazardUntil;
      car.leftBlinker.visible = (hazard || car.blinkerDir === -1) && blinkState;
      car.rightBlinker.visible = (hazard || car.blinkerDir === 1) && blinkState;
      if (nowSec < car.shakenUntil) car.visual.setBraking(true);

      const halfL = car.spec.length / 2 + 1.85; // Player car half-length ~ 1.85m
      const halfW = car.spec.width / 2 + 0.86; // Player car half-width ~ 0.86m

      // Ensure a car that was already behind the local player (prevZ >= 1.2) never creeps forward into the player's rear bumper
      if (car.dir > 0 && prevZ >= 1.2 && car.z < halfL + 1.5 && Math.abs(car.x - playerX) < halfW + 0.5) {
        car.z = halfL + 1.5;
        car.speedKmh = Math.max(35, playerSpeedKmh - 18);
        if (this.isRemoteControlled && mpContext) {
          car.syncWorldDistM = mpContext.localWorldDistM - car.z;
        }
      }

      // Collision shove: slide the remaining distance in ~0.25 s
      if (car.pushRemainingZ) {
        const step = car.pushRemainingZ * Math.min(1, dt * 12);
        car.pushRemainingZ = Math.abs(car.pushRemainingZ - step) < 0.05 ? 0 : car.pushRemainingZ - step;
        car.z += step;
        if (this.isRemoteControlled) car.syncWorldDistM -= step;
      }

      // Follow 3D highway curve offset, elevation & tangent angle
      const curveX = world ? world.getCurveOffsetAtZ(car.z) : 0;
      const curveY = world?.getElevationOffsetAtZ ? world.getElevationOffsetAtZ(car.z) : 0;
      const curveYaw = world ? world.getCurveYawAtZ(car.z) : 0;
      car.mesh.position.set(car.x + curveX + car.knockX, curveY, car.z);
      car.mesh.rotation.y = laneChangeYaw + curveYaw + car.knockYaw + (car.dir < 0 ? Math.PI : 0);
      if (car.z > -5 && car.z < 150) this.hasRearTraffic = true;
      car.visual.setDistance(Math.abs(car.z), this.quality, playerSpeedKmh);

      // 4. COLLISION & MAKAS (NEAR-MISS) DETECTION around Z = 0
      const absZ = Math.abs(car.z);
      const absX = Math.abs(car.x - playerX);

      // Check collision overlap (Only if car was ahead of or beside player, never from behind!)
      // An oncoming car closes in at up to ~340 km/h, which can carry it right through the overlap
      // window between two frames, so a crossing of the whole window counts too
      const overlapZ = halfL - 0.4;
      const sweptThrough = car.dir < 0 && prevZ < -overlapZ && car.z > overlapZ;
      if (
        nowSec > car.noCollideUntil &&
        absX < halfW - 0.16 &&
        ((prevZ < 1.2 && absZ < overlapZ) || sweptThrough)
      ) {
        // Collision! The hit car is shoved ahead over a few frames (not teleported), can't count as
        // a new crash right away, and on a guest keeps its local position until the host has it too.
        // A head-on one is moved past behind us instead, where it spins to a crawl with its
        // hazards on and is taken off the road once it is out of sight like any car left behind.
        car.noCollideUntil = nowSec + 1.2;
        car.preHitSpeedKmh = car.speedKmh; // the game works the player's own knock out from it
        const side = Math.sign(car.x - playerX);
        if (car.dir < 0) {
          car.pushRemainingZ = halfL + 1.5 - car.z;
          car.speedKmh = 18;
          car.targetSpeedKmh = 18;
          this.shake(car, side, nowSec, 1.8);
        } else {
          car.pushRemainingZ = -halfL - 1.2 - car.z;
          // Shunted up to the speed the two cars share after the knock: a truck hardly gains any
          const mass = TRAFFIC_MASS[car.spec.type] ?? 1500;
          const common = (this.playerMass * playerSpeedKmh + mass * car.speedKmh) / (this.playerMass + mass);
          car.speedKmh = Math.max(50, car.speedKmh, common);
          this.shake(car, side, nowSec, Math.min(1.6, (2 * this.playerMass) / (this.playerMass + mass)));
        }
        if (this.isRemoteControlled) car.localOverrideUntil = nowSec + 0.8;
        callbacks?.onCollision?.(car);
        car.overtaken = true;
      }

      // Two-way road: overtaking a car of ours from the oncoming lane is a "sollama"; passing an
      // oncoming car close is a near miss of its own
      if (this.roadMode === 'twoway' && !car.overtaken && prevZ <= 0.5 && car.z > 0.5 && playerSpeedKmh >= 60) {
        const lateralGap = absX - halfW;
        if (car.dir > 0 && playerX < 0) {
          car.overtaken = true;
          callbacks?.onMakas?.({
            car,
            kind: 'sollama',
            speedKmh: playerSpeedKmh,
            oncomingGapM: this.nearestOncomingAheadM(),
          });
        } else if (car.dir < 0) {
          car.overtaken = true;
          if (lateralGap >= -0.15 && lateralGap < 1.2) {
            callbacks?.onMakas?.({ car, kind: 'karsi', lateralGap: Math.max(0.08, lateralGap), speedKmh: playerSpeedKmh });
          }
        }
      }

      // Check Makas (Near-Miss Overtake) when car crosses from ahead (z <= 0) to behind (z > 0)
      if (!car.overtaken && prevZ <= 0.5 && car.z > 0.5 && playerSpeedKmh >= 95) {
        car.overtaken = true;
        const lateralGap = absX - halfW; // Clear distance between mirrors

        // Makas threshold: passing within 1.65 meters of the vehicle!
        if (lateralGap >= -0.15 && lateralGap < 1.65) {
          const isRazorClose = lateralGap < 0.68 && playerSpeedKmh >= 135;
          const timeSinceLast = nowSec - this.lastMakasTime;
          const isDoubleMakas =
            timeSinceLast < 0.42 && this.lastMakasCarId !== car.id;

          this.lastMakasTime = nowSec;
          this.lastMakasCarId = car.id;

          callbacks?.onMakas?.({
            car,
            lateralGap: Math.max(0.08, lateralGap),
            speedKmh: playerSpeedKmh,
            isRazorClose,
            isDoubleMakas,
          });
        }
      }

      // 5. Respawn vehicle on Host only when it falls >42m behind EVERY player,
      // or gets >320m ahead of the leading player!
      if (!this.isRemoteControlled) {
        if (car.z > rearMostZ + 42) {
          this.respawnVehicle(car, null, frontMostZ);
        } else if (car.z < frontMostZ - (this.roadMode !== 'twoway' ? 320 : car.dir < 0 ? 1400 : 520)) {
          this.respawnVehicle(car, frontMostZ - 160, frontMostZ);
        }
      }
    }
  }

  exportSyncState(hostWorldDistM, weatherKey = null) {
    if (this.roadMode === 'track') {
      return {
        densityMode: this.densityMode,
        roadMode: this.roadMode,
        weatherKey,
        cars: [],
      };
    }
    const activeCount = Math.min(this.vehicles.length, this.maxVehicles + 4);
    return {
      densityMode: this.densityMode,
      roadMode: this.roadMode,
      weatherKey,
      cars: this.vehicles.slice(0, activeCount).map((c) => ({
        id: c.id,
        active: c.active,
        lane: c.lane,
        targetLane: c.targetLane,
        x: Number(c.x.toFixed(2)),
        worldDistM: Number((hostWorldDistM - c.z).toFixed(2)),
        speedKmh: Math.round(c.speedKmh),
        targetSpeedKmh: Math.round(c.targetSpeedKmh),
        blinkerDir: c.blinkerDir,
        offset: Number(c.laneOffsetTarget.toFixed(2)),
        braking: c.isBraking ? 1 : 0,
        colorHex: c.bodyMat.color.getHex(),
        dir: c.dir,
      })),
    };
  }

  applySyncState(snapshot, guestWorldDistM) {
    if (!snapshot || !Array.isArray(snapshot.cars)) return;
    const nowSec = performance.now() / 1000;
    this.isRemoteControlled = true;
    if (snapshot.densityMode && snapshot.densityMode !== this.densityMode) {
      this.setDensity(snapshot.densityMode);
    }

    for (let i = 0; i < this.vehicles.length; i++) {
      const s = snapshot.cars[i];
      const car = this.vehicles[i];
      if (!s || s.active === false) {
        car.active = false;
        car.mesh.visible = false;
        continue;
      }
      // Just shoved by our own crash: keep our position until the host's state includes it
      if (nowSec < car.localOverrideUntil) continue;

      car.active = true;
      car.mesh.visible = true;
      car.dir = s.dir === -1 ? -1 : 1;
      car.lane = s.lane;
      car.targetLane = s.targetLane;
      car.speedKmh = s.speedKmh;
      car.targetSpeedKmh = s.targetSpeedKmh;
      car.blinkerDir = s.blinkerDir;
      car.laneOffsetTarget = Number(s.offset) || 0;
      car.isBraking = Boolean(s.braking);
      if (s.blinkerDir !== 0 && car.changingLaneTimer <= 0) {
        car.changingLaneTimer = 1.0;
      }
      if (typeof s.colorHex === 'number') {
        applyPaint(car.bodyMat, s.colorHex);
      }

      car.syncWorldDistM = s.worldDistM;
      const targetZ = guestWorldDistM - s.worldDistM;

      // If car just respawned far ahead or this is the initial sync packet, snap immediately;
      // otherwise let 60 FPS update() smoothly track syncWorldDistM!
      if (!car.hasSynced || Math.abs(car.z - targetZ) > 16) {
        car.z = targetZ;
        car.x = s.x;
        car.overtaken = car.z > 0.5;
        car.hasSynced = true;
      } else if (Math.abs(car.x - s.x) > 0.9) {
        car.x = THREE.MathUtils.lerp(car.x, s.x, 0.5);
      }
    }
  }

  getRadarSnapshot(playerX) {
    this._radarSnapshot ??= [];
    this._radarPool ??= [];
    const list = this._radarSnapshot;
    list.length = 0;
    if (this.roadMode === 'track') return list;
    let poolIdx = 0;

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (!v.active) continue;
      let item = this._radarPool[poolIdx];
      if (!item) {
        item = { x: 0, relX: 0, relZ: 0, isPeer: false, color: null };
        this._radarPool[poolIdx] = item;
      }
      poolIdx++;
      item.x = v.x;
      item.relX = v.x - playerX;
      item.relZ = v.z;
      item.isPeer = false;
      item.color = null;
      list.push(item);
    }
    list.playerX = playerX;
    return list;
  }
}
