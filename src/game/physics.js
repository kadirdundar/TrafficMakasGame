import * as THREE from 'three';
import { ENGINE_BRAKING, KMH_PER_SEC_PER_G, longitudinalAccel, roadResistance } from '../progression/performance.js';
import { nextGear, rpmInGear } from '../progression/drivetrain.js';
import { setStreakViewer } from '../roadLight.js';
import { bounceTrackCar, setTrackCarSpeed, stepTrackCar } from '../trackDynamics.js';
import { TRACK_LAP_LENGTH, WEATHER_PRESETS } from '../world.js';
import {
  ABS_PEDAL,
  BRIDGE_JOINT_M,
  CAMERA_PRESETS,
  HEAD_TURN_MAX,
  HEAD_TURN_PER_CURVATURE,
  HEAVE_DAMPING,
  HEAVE_SPRING,
  OWN_NOSE_Z,
  REV_BLIP,
  ROAD_SEAM_M,
  SHIFT_CUT_SHARE,
  SHIFT_KEEP_QUICK,
  SHIFT_KEEP_SLOW,
  SHIFT_NOD,
  SHIFT_SQUAT,
  STEER_UNDER_BRAKING,
  TRACK_GRAVEL_GRIP,
  TRACK_GRIP_G,
  TRACK_WET_GRIP,
  TYRE_STRAIN_FROM,
  TYRE_STRAIN_PER_KMH,
  TYRE_STRAIN_SPAN,
  WET_BRAKE_GRIP,
  WET_TRACTION,
  WHEELBASE_M,
} from './constants.js';

// What the road does to the car on a straight: a slow float over the road's long waves (returned
// as a height offset for the driver's eye, in m), and a thump from each axle over the bridge's
// expansion joints, the lip at either end of the tunnel and the odd seam in the asphalt.
export function updateRoadFeel(g, dt, speedMs) {
  const speedKmh = g.speedKmh;
  const zone = g.world.currentZone;
  const dist = g.world.worldDistM || 0;
  const onBridge = zone === 'bridge';
  const joint = Math.floor(dist / (onBridge ? BRIDGE_JOINT_M : ROAD_SEAM_M)) + (onBridge ? 1e6 : 0);
  let bump = 0;
  if (g.roadZone !== null && zone !== g.roadZone && (zone === 'tunnel' || g.roadZone === 'tunnel')) bump = 1.3;
  else if (g.roadJoint >= 0 && joint !== g.roadJoint) bump = onBridge ? 1 : 0.55;
  g.roadZone = zone;
  g.roadJoint = joint;

  if (g.rearAxleIn > 0) {
    g.rearAxleIn -= dt;
    if (g.rearAxleIn <= 0) axleBump(g, g.rearAxleBump * 0.8, 1);
  }
  if (bump && speedKmh > 30 && g.traffic.roadMode !== 'track') {
    axleBump(g, bump, -1);
    g.rearAxleBump = bump;
    g.rearAxleIn = WHEELBASE_M / speedMs;
  }

  // The road is never dead flat: long, shallow waves (70-150 m) that the body floats over on
  // soft springs. They come by faster at speed but stay well under 1.5 Hz, so the car wafts
  // instead of trembling. The spring is under-damped on purpose: it settles in a slow swing or two.
  const speedShare = Math.min(1, speedKmh / 220);
  const wave = Math.sin(dist / 23) + 0.6 * Math.sin(dist / 11 + 1.3) + 0.35 * Math.sin(dist / 37 + 4.1);
  const target = wave * 0.0012 * speedShare * (onBridge ? 1.3 : 1) * g.chassis.pitch;
  const step = Math.min(dt, 0.05);
  const heaveAccel = (target - g.bodyHeave) * HEAVE_SPRING - g.heaveVel * HEAVE_DAMPING;
  g.heaveVel += heaveAccel * step;
  g.bodyHeave += g.heaveVel * step;
  return g.bodyHeave;
}

// One axle over a joint: the nose (-1) or the tail (+1) is kicked up, the body rises on its
// springs and settles again, with a thud
export function axleBump(g, strength, end) {
  const speedShare = Math.min(1, g.speedKmh / 140);
  g.pitchVel += end * -0.07 * strength * g.chassis.pitch;
  g.heaveVel += 0.01 * strength * g.chassis.pitch;
  g.sound.playRoadThump(strength * (0.5 + 0.5 * speedShare));
}

// Where the sun throws the cars' shadows: short ones at midday, long and fainter ones at
// sunset, none under clouds, at night or in the tunnel (the contact shadows stay everywhere).
// The sun stands ahead and to the left, like the scene's directional light.
export function updateShadowSun(g) {
  const tunnel = g.world.currentZone === 'tunnel';
  const blend = !tunnel && g.world.sunBlend;
  const key = tunnel ? 'tunnel' : blend ? `${blend.from}>${blend.to}:${Math.round(blend.t * 50)}` : g.world.weatherKey;
  if (key === g.shadowSunKey) return;
  g.shadowSunKey = key;
  // Day and dusk throw a shadow (x, z per metre of height, opacity); through a fade the sun
  // swings and the shadow fades between the two
  const SUNS = { day: [0.36, 0.73, 0.45], sunset: [0.8, 1.6, 0.34] };
  const sun = (k) => SUNS[k] ?? null;
  let s = tunnel ? null : sun(g.world.weatherKey);
  if (blend) {
    const a = sun(blend.from);
    const b = sun(blend.to);
    const pa = a ?? [b?.[0] ?? 0, b?.[1] ?? 0, 0];
    const pb = b ?? [a?.[0] ?? 0, a?.[1] ?? 0, 0];
    s = pa.map((v, i) => v + (pb[i] - v) * blend.t);
  }
  if (s && s[2] > 0.01) g.carShadows.setSun(s[0], s[1], s[2]);
  else g.carShadows.setSun();
}

// Chase view: the driven car's outside model (the one the drone replay shows) stands where the
// cabin is, leaning and diving on its suspension, wheels turning, lamps lit.
export function updateChaseView(g) {
  if (!g.chaseView || !g.replay) return;
  const r = g.replay;
  r.ensurePlayerExteriorModel(g.selectedCar, g.selectedPaintSlot || 0, g.currentParts);
  r.playerCarGroup.visible = true;
  r.playerCarGroup.position.set(g.playerX, 0, 0);
  r.playerCarGroup.rotation.set(g.bodyPitch, -g.headingAngle, g.bodyRoll);
  r.playerActiveModel?.rollWheels?.(g.world.worldDistM || 0);
  r.playerActiveModel?.setLights?.({
    night: g.world.weatherKey !== 'day',
    braking: Boolean(g.keys.brake) || g.touchBrake > 0,
    highBeam: Boolean(g.keys.highBeam),
  });
}

// İstanbul Park: the car is driven by its tyres (src/trackDynamics.js). This feeds the model
// the pedals and the wheel, moves the car across the track by what comes out, and handles
// the kerbs, the gravel and the barrier.
export function updateTrackDriving(g, dt, { rawSteer, throttle, brake, phys, accelKmhPerSec, isWet }) {
  const car = g.trackCar;
  const edgeX = g.world.roadHalfWidth - 0.85; // white line / outer edge of the kerb
  const wallX = g.world.roadHalfWidth + 3.0; // tyre barrier / Armco
  const isOffTrack = Math.abs(g.playerX) > edgeX;

  // The speed may have been changed since the last frame (a crash, the gravel, a new start)
  setTrackCarSpeed(car, g.speedKmh / 3.6);
  const resist = roadResistance(phys, g.speedKmh);
  const drive = throttle > 0 ? accelKmhPerSec + resist : brake > 0 ? 0 : -ENGINE_BRAKING;
  g.trackSetup.layout = g.chassis.layout;
  g.trackSetup.cgHeight = 0.3 + 0.08 * g.chassis.roll; // a tall car shifts more weight
  stepTrackCar(
    car,
    dt,
    {
      steer: g.steerInput,
      handsOff: Math.abs(rawSteer) < 0.02,
      handbrake: Boolean(g.keys.handbrake) && !g.burning,
      drive: drive / 3.6,
      brake: throttle > 0 ? 0 : (phys.brakeDecel * brake) / 3.6,
      drag: resist / 3.6,
      curvature: g.world.getCurrentCurvature(),
      grip:
        TRACK_GRIP_G *
        (0.75 + 0.25 * phys.handling) *
        (isWet ? TRACK_WET_GRIP : 1) *
        (isOffTrack ? TRACK_GRAVEL_GRIP : 1),
      maxSpeed: phys.maxSpeed / 3.6,
    },
    g.trackSetup
  );

  g.speedKmh = car.speed * 3.6;
  g.headingAngle = car.heading;
  g.yawRate = car.yawRate;
  g.lateralVel = car.dx / Math.max(0.001, dt);
  g.longitudinalG = THREE.MathUtils.lerp(
    g.longitudinalG,
    (car.longG * KMH_PER_SEC_PER_G) / 90,
    Math.min(1, dt * 12)
  );
  g.lateralG = THREE.MathUtils.lerp(g.lateralG, car.lateralG, Math.min(1, dt * 12));
  g.playerX += car.dx + g.knockVel * dt;
  g.knockVel *= Math.exp(-dt * 3.5);
  if (Math.abs(g.knockVel) < 0.02) g.knockVel = 0;

  // Sliding tyres howl, smoke at the rear and shudder through the car
  const fast = THREE.MathUtils.clamp((g.speedKmh - 25) / 30, 0, 1);
  const sliding = Math.max(car.rearSlide, car.frontSlide * 0.7);
  g.tyreHowl = sliding > 0.02 ? 0.3 + 0.8 * sliding : 0;
  const spinning = car.wheelspin > 0.9 && g.speedKmh < 70 ? 0.5 : 0;
  g.tyreSmokeAmount = Math.max(car.rearSlide * fast, spinning * Math.min(1, g.speedKmh / 8));
  g.shakeIntensity = Math.max(g.shakeIntensity, 0.05 * sliding * fast);
  g.scoring.updateDriftScore(dt, isOffTrack);

  // The chase camera stands behind the way the car is going, not the way it points, so a
  // slide shows as the car turned in front of it
  const behind = THREE.MathUtils.clamp(car.course * 0.8 + car.heading * 0.1, -1.1, 1.1);
  g.chaseYaw += (behind - g.chaseYaw) * Math.min(1, dt * 4);

  const absX = Math.abs(g.playerX);
  // 1. Kerb rumble zone
  if (absX > edgeX - 1 && g.speedKmh > 35) {
    g.shakeIntensity = Math.max(g.shakeIntensity, 0.09 * Math.min(1, g.speedKmh / 150));
  }

  // 2. Run-off / gravel trap: no invisible rail at the white line
  if (absX > edgeX) {
    const offTrackDepth = absX - edgeX;
    // Heavy gravel drag scrubs speed rapidly so you cannot wall-ride around corners (a car
    // that is already slow can still drive out)
    if (g.speedKmh > 38) g.speedKmh = Math.max(38, g.speedKmh - (78 + offTrackDepth * 38) * dt);
    g.shakeIntensity = Math.max(
      g.shakeIntensity,
      (0.18 + Math.min(0.24, offTrackDepth * 0.08)) * Math.min(1, g.speedKmh / 90)
    );
    if (g.combo > 1) {
      g.combo = 1;
      g.comboProgress = 0;
    }
    const nowMs = performance.now();
    if (g.speedKmh > 30 && (!g._lastOffTrackWarnMs || nowMs - g._lastOffTrackWarnMs > 2200)) {
      g._lastOffTrackWarnMs = nowMs;
      g.hud.showMakasNotification('⚠️ PİST DIŞI! ÇAKIL HAVUZU (HIZ KAYBI)', 0, 'normal');
      g.sound.playTireChirp(g.speedKmh);
    }
  }

  // 3. Outer tyre barrier / Armco
  if (absX > wallX) {
    g.playerX = Math.sign(g.playerX) * (wallX - 0.35);
    bounceTrackCar(car);
    g.headingAngle = car.heading;
    g.rollVel += -Math.sign(g.playerX) * 0.3;
    if (g.speedKmh > 25) g.scoring.handleCollision('💥 BARİYERE ÇARPTIN! VİRAJA ÇOK HIZLI GİRDİN');
  }
}

// Sideways on the motorway and the two-way road: the car changes lanes on rails that lean
// (smooth yaw, tyre response, a gentle push to the outside of the bends), tuned for weaving
// through traffic.
export function updateRoadDriving(g, dt, { throttle, steerShare, phys, speedRatio, isCentering, isWet }) {
  const speedMs = g.speedKmh / 3.6;
  const wetFactor = isWet ? 0.85 : 1.0;

  // Target chassis heading angle (narrows at high speed for stability)
  // How hard the driven wheels are working: full throttle while the car is still limited by
  // traction rather than power (to ~130 km/h, further on a wet road), nothing at speed
  const powerLoad = throttle * THREE.MathUtils.clamp((isWet ? 1.6 : 1.3) - g.speedKmh / 130, 0, 1);
  const layout = g.chassis.layout;

  const maxHeadingAngle = 0.19 - speedRatio * 0.06; // ~11 deg at low speed, ~7.5 deg at 260 km/h
  // Rear-wheel drive under power pushes its tail out: the nose turns in further than asked
  const targetHeading = g.steerInput * maxHeadingAngle * (layout === 'rwd' ? 1 + 0.35 * powerLoad : 1);

  // Critically damped yaw response (no oscillation/fishtailing when driving straight)
  const headingRate = isCentering ? 11.5 + speedRatio * 3.5 : (8.2 + speedRatio * 2.0) * wetFactor;
  g.headingAngle = THREE.MathUtils.lerp(
    g.headingAngle,
    targetHeading,
    Math.min(1, dt * headingRate)
  );
  if (isCentering && Math.abs(g.headingAngle) < 0.0008) {
    g.headingAngle = 0;
  }
  g.yawRate = (targetHeading - g.headingAngle) * headingRate;

  // Lateral velocity follows nose heading + front tire cornering force + highway curve centrifugal drift
  const curveKappa = g.world.getCurrentCurvature(); // + = right curve ahead, - = left curve ahead
  const maxDrift = 1.35;
  const centrifugalDriftVel = Math.max(-maxDrift, Math.min(maxDrift, -curveKappa * speedMs * 21.0));

  // The car's handling (classic: 1) scales how far it moves sideways for a given steer, and
  // part of it how quickly the tyres take that up
  let steerPower = (4.6 + speedRatio * 2.0) * phys.handling * steerShare;
  // Front-wheel drive under power runs wide: the wheels that steer are busy pulling
  if (layout === 'fwd') steerPower *= 1 - 0.22 * powerLoad;
  const tireResponse = 0.6 + 0.4 * phys.handling;

  const desiredLatVel =
    Math.sin(g.headingAngle) * speedMs * 0.62 +
    g.steerInput * steerPower * Math.min(1, g.speedKmh / 35) + // no sideways creep when standing
    centrifugalDriftVel;

  const prevLatVel = g.lateralVel;
  const tireCorneringStiffness = isCentering
    ? 12.5 * wetFactor
    : (9.2 - speedRatio * 1.4) * wetFactor * tireResponse * steerShare;
  g.lateralVel = THREE.MathUtils.lerp(
    g.lateralVel,
    desiredLatVel,
    Math.min(1, dt * tireCorneringStiffness)
  );
  if (isCentering && Math.abs(curveKappa) < 0.0003 && Math.abs(g.lateralVel) < 0.01) {
    g.lateralVel = 0;
  }
  // A knock from another car slides this one sideways for a moment on top of its own steering
  g.playerX += (g.lateralVel + g.knockVel) * dt;
  g.knockVel *= Math.exp(-dt * 3.5);
  if (Math.abs(g.knockVel) < 0.02) g.knockVel = 0;

  // Smooth lateral G-force (includes steady cornering load inside highway curves, 0 on straightaways)
  const latAccelG = (g.lateralVel - prevLatVel) / (Math.max(0.001, dt) * 24.0);
  const rawLatG = (g.lateralVel - centrifugalDriftVel * 0.75) / 9.8 + latAccelG * 0.25;
  g.lateralG = THREE.MathUtils.lerp(g.lateralG, rawLatG, Math.min(1, dt * 12));
  g.tyreHowl = 0;
  const sideAccel = Math.abs(g.lateralVel - prevLatVel) / Math.max(0.001, dt);
  g.tyreStrain += (sideAccel - g.tyreStrain) * Math.min(1, dt * 5);
  if (isCentering && Math.abs(curveKappa) < 0.0003 && Math.abs(g.lateralG) < 0.005) {
    g.lateralG = 0;
  }

  // Keep the car between the barriers
  const maxLateralX = g.world.roadHalfWidth - 1.05;
  if (Math.abs(g.playerX) > maxLateralX) {
    g.playerX = Math.sign(g.playerX) * maxLateralX;
    g.lateralVel *= -0.3;
    g.headingAngle *= 0.3;
    g.rollVel += -Math.sign(g.playerX) * 0.2;
    g.shakeIntensity = Math.max(g.shakeIntensity, 0.22);
    // Slight speed scrub on barrier scrape
    g.speedKmh = Math.max(0, g.speedKmh - 28 * dt);
  }
}

export function updatePhysics(g, dt) {
  // 1. Determine throttle & brake input (a burning car no longer answers the controls)
  const burning = Boolean(g.burning);
  const throttle = burning ? 0 : g.keys.gas ? 1.0 : g.touchThrottle;
  const brake = burning ? 1.0 : g.keys.brake ? 1.0 : g.touchBrake;

  // Determine steering input (-1 left, +1 right)
  let rawSteer = 0;
  if (g.keys.left) rawSteer -= 1;
  if (g.keys.right) rawSteer += 1;
  if (Math.abs(g.touchSteerValue) > 0.02) {
    rawSteer = g.touchSteerValue;
  }
  if (burning) rawSteer = 0;
  // Right after a knock the wheel is not fully in the driver's hands
  if (g.steerLossSec > 0) {
    g.steerLossSec -= dt;
    rawSteer *= 0.3;
  }

  // Progressive Speed-Sensitive Power Steering (Audi Dynamic Steering):
  // - Counter-steering (reversing direction) is extra crisp so driver can catch slides
  // - Self-centering caster return scales with forward speed when keys are released
  const speedRatio = Math.min(1, Math.max(0, (g.speedKmh - 50) / 210));
  const isCentering = Math.abs(rawSteer) < 0.02;
  const isCounterSteer = rawSteer * g.steerInput < -0.04;

  let steerRate;
  if (isCentering) {
    steerRate = 8.5 + speedRatio * 5.0; // Natural caster self-aligning torque
  } else if (isCounterSteer) {
    steerRate = 13.5 - speedRatio * 2.5; // Quick counter-steer response during makas transitions
  } else {
    steerRate = 10.5 - speedRatio * 2.5; // Quick turn-in, still a little heavier at 200+ km/h
  }
  // On the track full input is the grip limit, so the wheel is wound on more slowly the
  // faster the car goes (a tap on a key is a nudge, not a swerve); it comes off, and goes
  // on against a slide, as quickly as ever
  if (g.traffic.roadMode === 'track' && !isCentering && !isCounterSteer) {
    steerRate = 7.5 - speedRatio * 3.5;
  }
  g.steerInput = THREE.MathUtils.lerp(g.steerInput, rawSteer, Math.min(1, dt * steerRate));

  // 2. Longitudinal Speed (KM/H)
  // Engine, drag, brakes and the limiter come from the car's physics (classic: 260 km/h for
  // every car, see src/progression/performance.js); the car can roll to a full stop
  // On a wet road the tyres brake and pull away less well (all-wheel drive loses the least);
  // the track's surface and tyres hold as much under braking as they do in its corners
  const isTrackRoad = g.traffic.roadMode === 'track';
  const isWet = g.world.weatherKey === 'rain';
  const brakeGrip = (isTrackRoad ? TRACK_GRIP_G / 1.15 : 1) * (isWet ? WET_BRAKE_GRIP : 1);
  const phys = Object.assign(g.roadPhysics, g.carPhysics);
  phys.brakeDecel *= brakeGrip;
  if (isWet) phys.tractionLimit *= WET_TRACTION[g.chassis.layout] ?? WET_TRACTION.awd;
  // In the middle of an upshift only part of the engine's drive reaches the wheels; when the
  // next gear takes up the drive the car squats on its springs
  const driveThrottle = g.shiftCutSec > 0 ? throttle * g.shiftCutKeep : throttle;
  if (g.shiftCutSec > 0) {
    g.shiftCutSec -= dt;
    if (g.shiftCutSec <= 0) {
      g.shiftCutSec = 0;
      g.pitchVel += SHIFT_SQUAT * g.shiftKick * g.chassis.pitch;
    }
  }
  let accelKmhPerSec = longitudinalAccel(phys, g.speedKmh, driveThrottle, brake);

  // ABS: flat on the pedal the wheels are held at the edge of locking, which pulses through
  // the car (more on a wet road, where they let go sooner)
  const absActive = brake >= ABS_PEDAL && g.speedKmh > 12 && !burning;
  if (absActive) {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.075);
    g.shakeIntensity = Math.max(g.shakeIntensity, (isWet ? 0.11 : 0.07) * pulse * Math.min(1, g.speedKmh / 80));
  }
  // What the tyres spend on braking is not there for turning
  const steerShare = 1 - (1 - STEER_UNDER_BRAKING) * brake * brake;

  // On the track the tyres move the car (updateTrackDriving, above); on the roads:
  if (!isTrackRoad) {
    // Slight cornering scrub when carving aggressively at high G
    const corneringDrag = Math.abs(g.lateralG) * 4.2;
    accelKmhPerSec -= corneringDrag;

    const prevSpeed = g.speedKmh;
    g.speedKmh = Math.max(0, Math.min(phys.maxSpeed, g.speedKmh + accelKmhPerSec * dt));
    g.longitudinalG = THREE.MathUtils.lerp(
      g.longitudinalG,
      (g.speedKmh - prevSpeed) / (Math.max(0.001, dt) * 90),
      Math.min(1, dt * 12)
    );
  }

  // 3. Gearbox & RPM from the car's own ratios (car.js → drivetrain). Shift points follow the
  //    pedal: off the gas it changes up early and cruises quietly (the A8 turns ~1,700 rpm at
  //    120 km/h in 8th); holding the gas kicks down and revs each gear out to the redline.
  const drivetrain = g.drivetrain;
  const shiftClockSec = performance.now() / 1000;
  if (shiftClockSec - g.lastShiftAt > drivetrain.shiftSec) {
    const targetGear = nextGear(drivetrain, g.speedKmh, g.gear, throttle, brake);
    if (targetGear !== g.gear) {
      const upshift = targetGear > g.gear;
      g.sound.triggerGearShift(upshift);
      if (upshift && throttle > 0.3 && g.speedKmh > 15 && !burning) {
        const slowBox = THREE.MathUtils.clamp((drivetrain.shiftSec - 0.25) / 0.35, 0, 1);
        g.shiftCutKeep = SHIFT_KEEP_QUICK + (SHIFT_KEEP_SLOW - SHIFT_KEEP_QUICK) * slowBox;
        g.shiftCutSec = drivetrain.shiftSec * SHIFT_CUT_SHARE;
        g.shiftKick = throttle * (1 - g.shiftCutKeep);
        g.pitchVel -= SHIFT_NOD * g.shiftKick * g.chassis.pitch;
      }
      if (!upshift && g.speedKmh > 15) g.revBlip = 1;
      g.gear = targetGear;
      g.lastShiftAt = shiftClockSec;
    }
  }

  g.revBlip = Math.max(0, g.revBlip - dt * 5);
  const targetRpm = THREE.MathUtils.clamp(
    rpmInGear(drivetrain, g.speedKmh, g.gear) * (1 + REV_BLIP * g.revBlip),
    drivetrain.idleRpm,
    drivetrain.redline
  );
  g.rpm = THREE.MathUtils.lerp(g.rpm, targetRpm, Math.min(1, dt * 10));

  // 4. Sideways: İstanbul Park has its own driving model, the roads keep their lane-change one
  let speedMs = g.speedKmh / 3.6; // along the road
  if (isTrackRoad) {
    updateTrackDriving(g, dt, { rawSteer, throttle, brake, phys, accelKmhPerSec, isWet });
    speedMs = g.trackCar.progress;
  } else {
    updateRoadDriving(g, dt, { throttle, steerShare, phys, speedRatio, isCentering, isWet });
  }
  g.tyreSmoke.update(dt, {
    amount: isTrackRoad ? g.tyreSmokeAmount : 0,
    x: g.playerX,
    yaw: -g.headingAngle,
    speedMs,
    night: g.world.weatherKey !== 'day',
  });

  // 5. Critically Damped Suspension Dynamics (Smooth Weight Transfer, Zero Straight-Line Bounce)
  //    How far the body leans and dives is the car's own (car.js → chassis): a tall, softly
  //    sprung car leans further and takes longer over it, a sports car hardly moves.
  const { roll: rollGain, pitch: pitchGain } = g.chassis;
  const targetRoll = THREE.MathUtils.clamp(-g.lateralG * 0.028 * rollGain, -0.042 * rollGain, 0.042 * rollGain);
  const rollSpring = 110.0 / Math.pow(rollGain, 0.6);
  const rollDamping = 2.29 * Math.sqrt(rollSpring); // Critically damped so it never oscillates when straight
  const rollAccel = (targetRoll - g.bodyRoll) * rollSpring - g.rollVel * rollDamping;
  g.rollVel += rollAccel * dt;
  g.bodyRoll += g.rollVel * dt;
  if (isCentering && Math.abs(g.bodyRoll) < 0.0004 && Math.abs(g.rollVel) < 0.002) {
    g.bodyRoll = 0;
    g.rollVel = 0;
  }

  // Only pitch during active throttle or braking; dead-flat when cruising straight
  const activeLongG = throttle > 0 || brake > 0 ? g.longitudinalG : 0;

  // Felt acceleration: the real G is small at motorway speeds (the car pulls realistically
  // there), so it is boosted as the speed rises. It builds up and eases off smoothly and drives
  // the seat push, the nose lift and the widening view below.
  const feltTarget = THREE.MathUtils.clamp(activeLongG * (1 + g.speedKmh / 120), -0.6, 0.6);
  g.accelFeel += (feltTarget - g.accelFeel) * Math.min(1, dt * (feltTarget > g.accelFeel ? 3 : 5));

  const targetPitch = THREE.MathUtils.clamp(g.accelFeel * 0.011 * pitchGain, -0.022 * pitchGain, 0.018 * pitchGain);
  const pitchSpring = 95.0 / Math.pow(pitchGain, 0.6);
  const pitchDamping = 2.26 * Math.sqrt(pitchSpring); // Critically damped
  const pitchAccel = (targetPitch - g.bodyPitch) * pitchSpring - g.pitchVel * pitchDamping;
  g.pitchVel += pitchAccel * dt;
  g.bodyPitch += g.pitchVel * dt;

  // Move cockpit 3D group laterally (keep group rotation neutral so camera doesn't double-rotate)
  g.cockpit.group.position.x = g.playerX;
  g.cockpit.group.rotation.set(0, 0, 0);
  // On the track the cabin turns with the car, all the way round in a spin, and the driver
  // inside it looks towards where the car is sliding to
  const cabinTurns = isTrackRoad && !CAMERA_PRESETS[g.cameraPresetIndex].chase;
  if (cabinTurns) g.cockpit.group.rotation.y = -g.headingAngle;

  // 6. Driver Head Camera Movement (Rock-solid on straightaways, natural lean in turns)
  const preset = CAMERA_PRESETS[g.cameraPresetIndex];
  const shakeX = (Math.random() - 0.5) * 0.024 * g.shakeIntensity;
  const shakeY = (Math.random() - 0.5) * 0.024 * g.shakeIntensity;
  g.shakeIntensity = Math.max(0, g.shakeIntensity - dt * 2.8);

  const heave = updateRoadFeel(g, dt, speedMs);
  g.camera.position.x = preset.offset.x - g.lateralG * 0.022 + shakeX;
  g.camera.position.y = preset.offset.y + shakeY + heave;
  // Pushed back into the seat under acceleration, thrown forward under braking (+Z is backward)
  g.camera.position.z = preset.offset.z + g.accelFeel * 0.06;
  if (preset.chase) {
    // The camera follows the car's sideways moves a moment late, so a lane change shows as the
    // car sliding across the picture; it drops back a little as the car pulls away and at speed
    if (!Number.isFinite(g.chaseX)) g.chaseX = g.playerX;
    g.chaseX += (g.playerX - g.chaseX) * Math.min(1, dt * 3.2);
    // On the track it stands behind the way the car is going (chaseYaw), so in a slide the
    // car is seen at an angle
    const behind = isTrackRoad ? g.chaseYaw : 0;
    const back = preset.offset.z + g.accelFeel * 0.7 + Math.min(1, g.speedKmh / 260) * 0.9;
    g.camera.position.x = (g.chaseX - g.playerX) * 0.65 + shakeX * 4 - Math.sin(behind) * back;
    g.camera.position.y = preset.offset.y + shakeY * 4;
    g.camera.position.z = Math.cos(behind) * back;
  }

  // The driver looks into the bend coming up: the road's curvature a speed-dependent distance
  // ahead turns the head a few degrees (+ curvature = right bend, + yaw = look left)
  const lookAheadM = 20 + speedMs * 1.1;
  const bendAhead = g.world.evalRoadDeriv2((g.world.worldDistM || 0) + lookAheadM);
  const lookTarget = THREE.MathUtils.clamp(-bendAhead * HEAD_TURN_PER_CURVATURE, -HEAD_TURN_MAX, HEAD_TURN_MAX);
  g.headTurn = THREE.MathUtils.lerp(g.headTurn, lookTarget, Math.min(1, dt * 2.5));

  // Camera yaw & roll reflect smooth vehicle nose heading and suspension lean
  g.camera.rotation.y = cabinTurns
    ? g.headTurn - THREE.MathUtils.clamp(g.trackCar.slip * 0.45, -0.45, 0.45)
    : -g.headingAngle * 0.52 + g.headTurn;
  g.camera.rotation.z = g.bodyRoll * 0.75;
  // The nose rides the same waves a little, so the horizon drifts gently with the body
  g.camera.rotation.x = g.bodyPitch * 0.65 + heave * 0.45;
  if (preset.chase) {
    // Looks down at the car and keeps turning towards it while it is off to one side; into a
    // bend it swings with the road, less than the driver's head does
    g.camera.rotation.set(
      -preset.lookDown,
      isTrackRoad
        ? -g.chaseYaw + g.headTurn * 0.6 + (g.chaseX - g.playerX) * 0.045
        : -g.headingAngle * 0.25 + g.headTurn * 0.6 + g.camera.position.x * 0.07,
      g.bodyRoll * 0.2
    );
  }
  updateChaseView(g);

  // Speed-based FOV warp for intense sense of speed above 140 km/h, widening a little more
  // while the car pulls (and narrowing a little under braking)
  const speedFovBoost = Math.max(0, (g.speedKmh - 100) / 200) * 11;
  const accelFovKick = g.accelFeel * 5;
  g.camera.fov = THREE.MathUtils.lerp(g.camera.fov, preset.baseFov + speedFovBoost + accelFovKick, dt * 6);
  g.camera.updateProjectionMatrix();
  g.hud.updateSpeedLines();
  g.hud.updateSpeedVignette();

  // 7. Continuous High-Speed Scoring, Odometer & Combo Decay
  const frameDistanceKm = (speedMs * dt) / 1000;
  g.odometerKm += frameDistanceKm;
  g.tripDistanceKm += frameDistanceKm;
  g.playTimeSec += dt;

  if (g.speedKmh > 120) {
    g.score += (g.speedKmh - 100) * 0.35 * g.combo * dt;
    g.scoring.noteScore();
  }
  if (g.speedKmh >= 200) g.daily.add('fastSec', dt);
  g.scoring.earnCoins(frameDistanceKm);
  g.scoring.updateRepair(dt, frameDistanceKm);
  g.coach.update(dt, { speedKmh: g.speedKmh, playerX: g.playerX });

  if (g.combo > 1.0) {
    g.comboTimer -= dt * 0.22; // ~4.5 seconds to chain the next Makas!
    if (g.comboTimer <= 0) {
      g.combo = 1.0;
      g.comboTimer = 0;
    }
  }

  g.scoring.updateBurning(dt);

  // 8. Update Multiplayer, World (synced with highway distance), Traffic, Cockpit & Sound
  g.multiplayer.update(
    dt,
    {
      playerX: g.playerX,
      speedKmh: isTrackRoad ? speedMs * 3.6 : g.speedKmh, // what carries the car along the road
      headingAngle: g.headingAngle,
      bodyRoll: g.bodyRoll,
      highBeam: g.keys.highBeam,
      braking: brake > 0,
      horn: g.keys.horn,
      score: g.score,
      combo: g.combo,
      burning: Boolean(g.burning),
    },
    g.world
  );

  // Reflections on a wet road point at the camera (last frame's place is close enough) and
  // end at our own car's nose
  g.camera.getWorldPosition(g._viewerPos);
  setStreakViewer(g._viewerPos.x, g._viewerPos.z, OWN_NOSE_Z);
  g.world.update(
    dt,
    speedMs,
    g.playerX,
    g.keys.highBeam,
    g.multiplayer.localWorldDistM
  );

  const playerZone = g.world.getCurrentZone();
  if (playerZone !== g.lastZone) {
    const prev = g.lastZone;
    g.lastZone = playerZone;
    g.sound.setAcousticZone(playerZone);
    if (prev !== undefined) {
      if (playerZone === 'tunnel') {
        g.hud.showMakasNotification('🚇 AVRASYA TÜNELİ (HIZ LİMİTİ 70)', 0, 'gold');
      } else if (playerZone === 'bridge') {
        g.hud.showMakasNotification('🌉 15 TEMMUZ ŞEHİTLER KÖPRÜSÜ', 0, 'bridge');
      } else if (playerZone === 'track') {
        g.hud.showMakasNotification('🏁 İSTANBUL PARK YARIŞ PİSTİ', 0, 'gold');
      } else if (playerZone === 'highway') {
        g.hud.showMakasNotification('🛣️ İSTANBUL ÇEVRE OTOYOLU', 0, 'normal');
      }
    }
  }

  // Road works / a broken-down car every so often on the motorway (offline: online the
  // host's traffic is shared and the closure would have to be too)
  // Night turns slowly to day and back as the kilometres go by
  const cycled = g.dayCycle.update(g.tripDistanceKm, !g.multiplayer.connected);
  if (cycled) g.menuUI.syncWeatherUI(cycled);

  g.roadClosures.update(dt, {
    worldDistM: g.world.worldDistM || 0,
    tripM: g.tripDistanceKm * 1000,
    enabled: g.traffic.roadMode === 'highway' && !g.multiplayer.connected,
    night: Boolean(WEATHER_PRESETS[g.world.weatherKey]?.streetlightsOn),
    nowSec: performance.now() / 1000,
  });
  const closureNote = g.roadClosures.takeWarning();
  if (closureNote) g.hud.showMakasNotification(closureNote, 0, 'gold');

  g.traffic.update(
    dt,
    g.speedKmh,
    g.playerX,
    {
      onMakas: (data) => g.scoring.handleMakas(data),
      onCollision: (car) => {
        g.multiplayer.notifyLocalCarHit(car);
        if (car.dir < 0) g.scoring.handleCollision('💥 KAFA KAFAYA ÇARPIŞTIN!', true, car);
        else g.scoring.handleCollision(undefined, false, car);
      },
    },
    g.world,
    g.multiplayer.getTrafficContext()
  );
  g.scoring.updateClosureHit();
  g.scoring.updateOvertakeRun();
  g.scoring.updateTrackProgression();

  const radarCars = g.traffic.getRadarSnapshot(g.playerX);
  if (g.traffic.roadMode === 'track') {
    const tDist = g.world?.worldDistM || 0;
    const tInfo = g.world?.getTrackSectionAt?.(tDist);
    radarCars.isTrack = true;
    radarCars.trackProgress = (((tDist % TRACK_LAP_LENGTH) + TRACK_LAP_LENGTH) % TRACK_LAP_LENGTH) / TRACK_LAP_LENGTH;
    radarCars.turnCode = tInfo?.sec?.code || 'MAIN';
    radarCars.lap = g.currentLap || 1;
  } else {
    radarCars.isTrack = false;
  }

  // Friends in the room show up on the Audi MMI Radar, and driving side by side with any of
  // them at speed scores a Tandem Makas
  const nowSec = performance.now() / 1000;
  g._peerRadarPool ??= [];
  let peerPoolIdx = 0;
  const remotePlayers = g.multiplayer.connected ? g.multiplayer.getRemotePlayers() : [];
  for (let i = 0; i < remotePlayers.length; i++) {
    const peer = remotePlayers[i];
    let pItem = g._peerRadarPool[peerPoolIdx];
    if (!pItem) {
      pItem = { x: 0, relX: 0, relZ: 0, isPeer: true, color: null };
      g._peerRadarPool[peerPoolIdx] = pItem;
    }
    peerPoolIdx++;
    pItem.x = peer.x;
    pItem.relX = peer.x - g.playerX;
    pItem.relZ = peer.relZ;
    pItem.isPeer = true;
    pItem.color = peer.style.tag;
    radarCars.push(pItem);

    if (
      g.speedKmh >= 115 &&
      Math.abs(peer.relZ) < 2.8 &&
      Math.abs(peer.x - g.playerX) > 1.75 &&
      Math.abs(peer.x - g.playerX) < 3.6 &&
      nowSec - g.lastTandemTime > 3.5
    ) {
      g.lastTandemTime = nowSec;
      const tandemPts = 400 * g.combo;
      g.score += tandemPts;
      g.combo = Math.min(10.0, g.combo + 0.5);
      g.comboTimer = 1.0;
      g.sound.playMakasWhoosh(g.combo, true, g.speedKmh, true);
      g.hud.showMakasNotification(
        `🤝 ${peer.name} İLE TANDEM MAKAS!`,
        tandemPts,
        'gold'
      );
      g.replay?.notifyHighlightEvent({
        kind: 'tandem',
        peerName: peer.name,
        speedKmh: g.speedKmh,
        combo: g.combo,
      });
    }
  }

  // Proximity warning indicator if closing fast on a car ahead
  let dangerAhead = false;
  for (let i = 0; i < radarCars.length; i++) {
    const c = radarCars[i];
    if (c.relZ < 0 && c.relZ > -22 && Math.abs(c.relX) < 1.75) {
      dangerAhead = true;
      break;
    }
  }
  const indDanger = document.getElementById('ind-danger');
  if (indDanger) indDanger.classList.toggle('active', dangerAhead);

  g.cockpit.update(
    dt,
    {
      speedKmh: g.speedKmh,
      rpm: g.rpm,
      redline: g.drivetrain.redline,
      gear: g.gear,
      steerInput: g.steerInput,
      throttle,
      highBeam: g.keys.highBeam,
      combo: g.combo,
      comboTimer: g.comboTimer,
      score: g.score,
      odometerKm: g.odometerKm,
      lateralG: g.lateralG,
      bodyRoll: g.bodyRoll,
      bodyPitch: g.bodyPitch,
      cabinNight: g.world.nightLevel ?? (WEATHER_PRESETS[g.world.weatherKey]?.streetlightsOn ? 1 : 0),
      // Rain lands on the windscreen everywhere but in the tunnel
      rainOnGlass: Boolean(WEATHER_PRESETS[g.world.weatherKey]?.rain) && g.world.currentZone !== 'tunnel',
      radio: {
        active: g.radio.isPlaying,
        title: g.radio.currentTrack?.title || '',
      },
    },
    radarCars
  );

  if (g.roadNeonGroup) {
    // Laid on the road for the mirrors; in the chase view the car's model carries its own
    g.roadNeonGroup.visible = !g.chaseView;
    g.roadNeonGroup.position.set(g.playerX, 0, 0);
    g.roadNeonGroup.rotation.set(g.world.getElevationPitchAtZ?.(0) ?? 0, -g.headingAngle, 0);
    const night = Boolean(WEATHER_PRESETS[g.world.weatherKey]?.streetlightsOn);
    g.roadNeon.forEach((glow) => glow.setNight(night));
  }

  // The sound takes a lateral g: it is silent below 0.3 and at full strength at 0.9. On the track
  // the tyre model's own g drives it; on the road only a sharp change of direction does.
  const onTrack = g.traffic.roadMode === 'track';
  const roadSqueal = THREE.MathUtils.clamp(
    (g.tyreStrain - (TYRE_STRAIN_FROM + TYRE_STRAIN_PER_KMH * g.speedKmh)) / TYRE_STRAIN_SPAN,
    0,
    1
  );
  const squealG = Math.max(
    onTrack ? Math.abs(g.lateralG) : roadSqueal > 0 ? 0.3 + 0.6 * roadSqueal : 0,
    g.tyreHowl, // tyres sliding on the track
    absActive && g.speedKmh > 50 ? 0.42 : 0 // tyres chattering on the ABS
  );
  g.sound.updateEngine(g.rpm, driveThrottle, g.speedKmh, g.paused, squealG, throttle);
  g.hud.updateHUD();

  // Zero-overhead 10s ring buffer recording (writes flat typed arrays only, ~0.01ms)
  g.replay?.recordFrame(dt, {
    playerX: g.playerX,
    speedKmh: g.speedKmh,
    rpm: g.rpm,
    gear: g.gear,
    throttle,
    headingAngle: g.headingAngle,
    bodyRoll: g.bodyRoll,
    bodyPitch: g.bodyPitch,
    highBeam: g.keys.highBeam,
    braking: brake > 0,
    carId: g.selectedCar,
    paintSlot: g.selectedPaintSlot || 0,
    parts: g.currentParts,
    score: g.score,
    combo: g.combo,
  });
}
