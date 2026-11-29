import * as THREE from 'three';

// Longest the traffic models and the 3D cockpit wait for the garage car to download first
export const GARAGE_FIRST_MS = 4000;

// Two-way road start positions per room slot: our lane, or just inside the shoulder beside it
export const TWO_WAY_START_X = [1.8, 3.0, 1.8, 3.0];
// İstanbul Park track grid starting positions per room slot
export const TRACK_START_X = [-2.4, 2.4, -4.6, 4.6];

// Tyres on a wet road: what is left of the braking grip, and of the traction of a car driven
// through two wheels or all four
export const WET_BRAKE_GRIP = 0.8;
export const WET_TRACTION = { fwd: 0.78, rwd: 0.78, awd: 0.93 };
// Hard on the brakes the tyres have less left for turning: the share of the steering that
// remains at full pedal (ABS keeps the car steerable, it does not keep it agile)
export const STEER_UNDER_BRAKING = 0.5;
// The ABS works from this much pedal, above walking pace
export const ABS_PEDAL = 0.85;
// Road surface: expansion joints on the bridge and seams in the asphalt elsewhere (m apart),
// and the wheelbase the rear axle follows the front one over them with
export const BRIDGE_JOINT_M = 30;
export const ROAD_SEAM_M = 420;
export const WHEELBASE_M = 2.9;
// Changing up under power the gearbox eases the engine's drive for a moment (for 30 % of the
// car's shiftSec): the nose dips a touch as the push softens and the car settles back when it
// returns. Kept light: a hint of the change, not a jolt. A quick dual-clutch box (shiftSec 0.25)
// keeps SHIFT_KEEP_QUICK of the drive, a slow automatic (0.6) SHIFT_KEEP_SLOW.
export const SHIFT_CUT_SHARE = 0.3;
export const SHIFT_KEEP_QUICK = 0.7;
export const SHIFT_KEEP_SLOW = 0.85;
export const SHIFT_NOD = 0.06; // pitch kick (rad/s) as the drive goes, at full throttle and a full cut
export const SHIFT_SQUAT = 0.08; // and as it comes back
// Changing down, the gearbox blips the throttle: the revs flare this far past the new gear's and
// settle back in ~0.2 s
export const REV_BLIP = 0.07;
// Tyre squeal on the road: from how fast the car's sideways speed changes (m/s², smoothed), so a
// lane change stays quiet and a flick or a makas (one way, then straight back) squeals. It
// starts above TYRE_STRAIN_FROM + TYRE_STRAIN_PER_KMH × speed and is at full strength
// TYRE_STRAIN_SPAN above that. (A full-lock lane change reaches ~17 at 100 km/h and ~23 at 180,
// a makas ~30 and ~36.)
export const TYRE_STRAIN_FROM = 21;
export const TYRE_STRAIN_PER_KMH = 0.04;
export const TYRE_STRAIN_SPAN = 12;
// Where the player's car ends in front (the car is centred on z = 0, the chase view draws it so)
export const OWN_NOSE_Z = -2.5;
// Body heave on the springs: ~1.1 Hz, damping ratio ~0.4 (a soft, floating ride)
export const HEAVE_SPRING = 48;
export const HEAVE_DAMPING = 5.5;
// İstanbul Park tyre grip (the friction of slicks on a dry track, for a car with handling 1) and
// what is left of it in the rain and on the gravel. The driving model is src/trackDynamics.js.
// Peak T1 (R≈80 m) is then ~125 km/h, the T11 kink (R≈160 m) ~175 km/h.
export const TRACK_GRIP_G = 1.6;
export const TRACK_WET_GRIP = 0.78;
export const TRACK_GRAVEL_GRIP = 0.55;

// Camera / Seat Presets aligned with the Photorealistic Audi A8 Windshield
export const CAMERA_PRESETS = [
  { name: 'Standart', offset: new THREE.Vector3(0.0, 1.25, 0.2), baseFov: 58, horizonShiftY: 0.24 },
  { name: 'Tam Kabin', offset: new THREE.Vector3(0.0, 1.28, 0.35), baseFov: 62, horizonShiftY: 0.30 },
  { name: 'Yakın Sürüş', offset: new THREE.Vector3(0.0, 1.22, 0.05), baseFov: 54, horizonShiftY: 0.18 },
  // Chase camera: behind and above the car, which is drawn from outside instead of its cabin
  // (updateChaseView). `lookDown` tilts it towards the car (rad).
  { name: 'Dış Kamera', chase: true, offset: new THREE.Vector3(0.0, 2.3, 6.4), baseFov: 60, horizonShiftY: 0.04, lookDown: 0.13 },
];
// The order the camera button (and C) steps through them: the outside view comes third. The
// indices above stay as they are (saved choice, cockpit seat presets)
export const CAMERA_CYCLE = [0, 1, 3, 2];
export const nextCameraPreset = (index) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(index) + 1) % CAMERA_CYCLE.length];

// Touch steering choices, in Ayarlar and in the picker before the first drive
export const STEER_MODES = [
  {
    id: 'wheel',
    title: 'Kaydırarak',
    desc: 'Sol başparmağını ekranda sağa sola kaydır',
    badge: 'Önerilen',
    icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.2" /><path d="M3.8 11h6M14.2 11h6M12 14.2v6" /></svg>',
  },
  {
    id: 'buttons',
    title: 'Ok tuşları',
    desc: 'Sol alttaki ◀ ▶ tuşlarına basılı tut',
    icon: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6.5" width="8.5" height="11" rx="2" /><rect x="13" y="6.5" width="8.5" height="11" rx="2" /><path d="M8 9.5 5.5 12 8 14.5M16 9.5l2.5 2.5-2.5 2.5" /></svg>',
  },
  {
    id: 'tilt',
    title: 'Eğerek',
    desc: 'Telefonu direksiyon gibi sağa sola eğ',
    icon: '<svg viewBox="0 0 24 24"><rect x="4" y="8" width="16" height="9" rx="2" transform="rotate(-14 12 12.5)" /><path d="M3 6.5a10 10 0 0 1 5-3M21 18.5a10 10 0 0 1-5 3" /></svg>',
  },
];
export const STEER_MODE_KEY = 'otoban_steer_mode';
// Performance setting: 'normal' draws up to 60 FPS at up to 2x resolution; 'saver' (battery
// saving) 30 FPS at up to 1.25x, so the phone runs cooler and longer
export const POWER_MODE_KEY = 'otoban_power_mode';
export const POWER_MODES = {
  normal: { fps: 60, pixelRatio: 2 },
  saver: { fps: 30, pixelRatio: 1.25 },
};
// Adaptive render scale (adaptRenderScale): seconds of smooth frames before it climbs a step, how
// long after a climb a drop means the climb failed, and where the scale that held is remembered
// (per power mode, as `${RENDER_SCALE_KEY}_normal` / `_saver`)
export const RAISE_AFTER_SEC = 12;
export const RAISE_PROBATION_SEC = 30;
export const RENDER_SCALE_KEY = 'otoban_render_scale';

// Garage camera view that shows each part best (src/showroom.js → VIEWS)
export const PART_VIEWS = {
  spoiler: 'rear34',
  rim: 'front34',
  finish: 'front34',
  hood: 'front34',
  mirrors: 'front34',
  tint: 'side',
  neon: 'side',
  plate: 'rear',
};

export const ROAD_LABELS = { highway: 'Otoban', twoway: 'Gidiş-Geliş', track: 'İstanbul Park' };
// Each number of the 3-2-1 before a paused drive goes on
export const COUNTDOWN_STEP_MS = 650;
// After a crash the car burns this long before the result card (single player) comes up
export const BURN_BEFORE_RESULT_SEC = 2.2;

// Damage: the car takes MAX_HITS knocks (a head-on counts double) and burns on the last one. A
// knock shields the car for HIT_GRACE_SEC, so one pile-up costs one hit, and REPAIR_KM of clean
// driving mends one.
export const MAX_HITS = 3;
export const HIT_GRACE_SEC = 1.5;
export const REPAIR_KM = 2;

// Head turn into bends: radians of yaw per unit of road curvature ahead, and the most it turns
// (~7°, reached in İstanbul Park's hairpins; motorway bends turn it a degree or two)
export const HEAD_TURN_PER_CURVATURE = 9;
export const HEAD_TURN_MAX = 0.12;

// Speed lines fade in from SPEED_LINES_FROM km/h and are at full strength SPEED_LINES_SPAN later
export const SPEED_LINES_FROM = 180;
export const SPEED_LINES_SPAN = 90;
// Speed vignette: the corners of the screen darken from SPEED_VIGNETTE_FROM km/h, up to full
// strength SPEED_VIGNETTE_SPAN later
export const SPEED_VIGNETTE_FROM = 120;
export const SPEED_VIGNETTE_SPAN = 140;
export const SPEED_VIGNETTE_MAX = 0.6; // opacity of the dark corners at full strength
// Drift points (track only, updateDriftScore): a slide between these two angles (rad) between
// where the car points and where it goes runs up points; past the second it has spun
export const DRIFT_SPIN_ANGLE = 1.2;
export const DRIFT_SCORE_ANGLE = 0.2;
export const DRIFT_POINTS = 1.6;
export const DRIFT_MIN_PAYOUT = 40;

export function formatLapTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  const s = Math.floor(rem);
  const ms = Math.floor((rem - s) * 10);
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}.${ms}`;
}

export function formatPlayTime(sec) {
  const total = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
