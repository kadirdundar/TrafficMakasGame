import * as THREE from 'three';
import { cabinSymbolPainter, paintMercedesWheelButtons } from './painters.js';
import { paintMercedesCenter } from './screen.js';

const BASE = import.meta.env.BASE_URL;

// Small cabin symbols (w206_simbs without UVs), picked by region in model coordinates
const symbolPatch = (group, region, project) => ({
  meshes: ['CockpitRoot'],
  material: 'w206_simbs',
  region,
  scale: 2,
  background: false,
  project,
  surface: { roughness: 0.5, metalness: 0.0, alphaTest: 0.4 },
  paint: cabinSymbolPainter(group),
});

// Mercedes-Benz C 200 (W206, AMG Line). Model built by src/cars/c-class/prep.mjs + convert.mjs.
// Field reference: src/cars/README.md
export default {
  id: 'c-class',
  order: 10,
  label: 'Mercedes C 200',
  make: 'MERCEDES-BENZ',
  model: 'C 200',
  variant: 'W206 · AMG Line',
  aliases: ['c200', 'w206', 'mercedes-c'],
  // New version only (garage price in coins, stats): src/cars/README.md → performance
  // Premium sedan between the Passat B8 and the M4: 204 hp, 0-100 in 7.3 s, 246 km/h
  price: 22000,
  performance: { topSpeed: 246, power: 0.78, traction: 0.8, handling: 0.92, braking: 0.9, upgradeCost: 0.9 },
  // C 200: 1.5 four-cylinder turbo, 9-speed automatic, rear-wheel drive
  drivetrain: { gears: [5.35, 3.24, 2.25, 1.64, 1.21, 1.0, 0.86, 0.72, 0.6], finalDrive: 3.07, wheelCircumference: 2.05, idleRpm: 750, redline: 6300, cruiseShiftRpm: 2000, cylinders: 4, insulation: 0.8, turbo: 1.4 },
  chassis: { layout: 'rwd', mass: 1650, roll: 0.95, pitch: 0.95 },
  credit: {
    title: 'Mercedes- Benz W206 C220',
    url: 'https://sketchfab.com/3d-models/mercedes-benz-w206-c220-c0ef31daf7cf4a8bada4b56005c19e83',
    author: 'KOElkast1007',
    license: 'Sketchfab Free Standard',
    licenseUrl: 'https://sketchfab.com/licenses',
    note: '(BeamNG.drive modundan; C 200 yazısı "Mercedes Benz W206" — ZapupaNekra, CC BY 4.0; 247 bin üçgenden 60 bine optimize edildi, 3D kokpit ayrıldı)',
  },

  exterior: {
    // Number plates (src/cars/plate.js): heights in m above the ground
    plate: { front: { y: 0.36 }, rear: { y: 0.52 } },
    url: `${BASE}models/c-class.glb?v=5ba1fbc43e`,
    length: 4.79,
    // Metallic paint under clearcoat (the defaults are a satin finish)
    envMapIntensity: 1.0,
    metalness: 0.5,
    roughness: 0.32,
    clearcoat: 0.8,
    clearcoatRoughness: 0.1,
    // Chrome, window trims, rims and glass keep their converted finish (convert.mjs → materials)
    keepFinish: ['chrome', 'trim', 'trimGloss', 'rim', 'glass', 'mirrorGlass'],
    rims: { materials: ['rim', 'chrome'], tyres: ['tire'] },
    head: { day: 0.5, night: 1.6, highBeam: 3.2 },
    tail: { day: 0.35, night: 1.1, brake: 3.0 },
    // convert.mjs malzemeleri headLight* / tailLight* olarak adlandırır
    lamps: [
      { match: /^headLight$/, role: 'head', emissive: 0xffffff, box: 'head' },
      { match: /^headLightDrl$/, role: 'head', emissive: 0xffffff },
      { match: /^tailLight$/, role: 'tail', color: 0x3a0006, emissive: 0xff1428 },
      { match: /^tailLens$/, role: 'tail', emissive: 0x80000c },
    ],
    // The tail material also covers the bumper reflectors, so the rear halo sits at the lamp
    // centre measured on the model (lamp x 0.30-0.81, y 0.78-0.94, rear face z 2.27)
    glow: {
      front: { color: 0xe4eeff, opacity: 0.95, size: [0.66, 0.32], at: [0.749, 0.618, -2.03], offset: 0.018 },
      flare: { color: 0x9cc4ff, opacity: 0.95, size: [2.4, 1.3], offset: 0.1 },
      rear: { color: 0xff2032, opacity: 0.75, size: [0.56, 0.27], at: [0.643, 0.871, 2.295], offset: 0.014 },
    },
  },

  cockpit: {
    modelUrl: `${BASE}models/c-class-cockpit.glb?v=6e9a678ce2`,
    cluster: 'mercedes',
    scale: 1,
    defaultEye: [-0.385, 1.189, 0.262],
    wheelRadius: 0.19,
    steerSign: -1,
    softMaterials: new Set(['w206_leather_black', 'w206_leather_paintable', 'w206_leather_paintable_perf', 'w206_leather_black_paintable', 'w206_leather_perf']),
    // The panel around the screens is piano black
    finishes: {
      w206_color4: 'gloss',
      w206_leather_black: { roughness: 0.6 },
      w206_leather_black_paintable: { roughness: 0.6 },
      w206_leather_perf: { roughness: 0.6 },
    },
    paintMaterials: new Set(['w206_paint']),
    // The pedals lost their texture in the export and share a near-white material with the
    // bonnet underside and the lamp glass: dark rubber pedals instead of white blocks in the
    // footwell
    meshColors: {
      w206_brakepedal_w206_pedal_d_0: { color: 0x1c1d20, roughness: 0.75, metalness: 0.1 },
    },
    screens: {
      // The model's flat cluster plate (w206_gauges): x 0.219-0.527, y 0.879-0.98, z 0.431 (bottom)
      // to 0.458 (top) in the source; the quad sits 4 mm in front of it
      cluster: {
        tl: [-0.531, 0.987, -0.457],
        tr: [-0.221, 0.987, -0.457],
        bl: [-0.531, 0.885, -0.43],
        br: [-0.221, 0.885, -0.43],
        n: [0, 0.256, 0.967],
        logical: [240, 79],
        px: [1024, 337],
      },
      // The tall MBUX touchscreen on the console (w206_screen, a single flat quad); the screen
      // quad sits 2 mm in front of it (createScreen)
      center: {
        refresh: 'center',
        tl: [-0.0995, 0.9291, -0.4129],
        tr: [0.1193, 0.9292, -0.4015],
        bl: [-0.1073, 0.7387, -0.2637],
        br: [0.1124, 0.7387, -0.2523],
        n: [-0.041, 0.617, 0.786],
        logical: [200, 221],
        px: [768, 849],
      },
    },
    // MBUX home screen on the centre display (screen.js); the cluster keeps the shared painter
    screenPainters: { center: paintMercedesCenter },
    // The model brings its own strips (ambient_led)
    ledPaths: [],
    // Windshield runs from y 0.93 / z -0.91 up to y 1.36 / z -0.07
    glassOut: new THREE.Vector3(0, 0.894, -0.448).normalize(),
    glassUp: new THREE.Vector3(0, 0.448, 0.894).normalize(),
    wiperPivots: [[-0.3, 0.9, -0.92], [0.15, 0.9, -0.94]],
    wiperLen: 0.6,
    floor: null,
    occlusion: { y0: 0.3, y1: 0.85, min: 0.35 },
    // Button symbols: the export lost their symbol texture (plain black faces)
    atlasPatches: [
      {
        meshes: ['steering_wheel'],
        material: 'w206_simbs',
        scale: 2,
        background: false,
        project: { axis: [0, 0.474, 0.88] },
        // Satin rather than gloss: upward-facing buttons would mirror the sky white
        surface: { roughness: 0.5, metalness: 0.0 },
        paint: paintMercedesWheelButtons,
      },
      // driver door top: mirror select/fold, windows, child lock
      symbolPatch('windows', [[-0.722, 0.718, -0.26], [-0.694, 0.736, -0.13]], { axis: [0.11, 0.99, 0], up: [0, 0, -1] }),
      // driver door: seat buttons, memory M/1/2/3
      symbolPatch('doorDriver', [[-0.7, 0.892, -0.295], [-0.678, 0.922, -0.23]], { axis: [0.98, -0.21, 0.05] }),
      // driver door: central locking
      symbolPatch('locks', [[-0.706, 0.878, -0.078], [-0.694, 0.902, -0.052]], { axis: [0.98, -0.13, 0.12] }),
      // light panel left of the wheel
      symbolPatch('lights', [[-0.606, 0.77, -0.385], [-0.574, 0.806, -0.37]], { axis: [0, 0.02, 1] }),
      // start/stop
      symbolPatch('start', [[-0.165, 0.858, -0.408], [-0.13, 0.882, -0.38]], { axis: [-0.02, 0.78, 0.62] }),
      // button row under the centre screen
      symbolPatch('centre', [[-0.1, 0.725, -0.256], [0.115, 0.745, -0.234]], { axis: [-0.05, 0.6, 0.8] }),
      // overhead console
      symbolPatch('overhead', [[-0.065, 1.28, 0.06], [0.065, 1.322, 0.118]], { axis: [0, -0.68, 0.74] }),
      // passenger door: seat buttons, memory
      symbolPatch('doorPassenger', [[0.678, 0.892, -0.295], [0.7, 0.922, -0.23]], { axis: [-0.98, -0.21, 0.05] }),
    ],
  },
};
