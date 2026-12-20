import * as THREE from 'three';

const BASE = import.meta.env.BASE_URL;

// Ford Focus II sedan (2008 facelift). Model built by src/cars/focus/convert.mjs.
// Field reference: src/cars/README.md
export default {
  id: 'focus',
  order: 7,
  label: 'Ford Focus',
  make: 'FORD',
  model: 'FOCUS',
  variant: 'Sedan · 1.6',
  aliases: ['ford'],
  // New version only (garage price in coins, stats): src/cars/README.md → performance
  // Budget sedan: slow to 100 and an early top speed, but light and easy to place
  price: 11000,
  performance: { topSpeed: 205, power: 0.66, traction: 0.72, handling: 0.94, braking: 0.82, upgradeCost: 0.65 },
  // 2.0 naturally aspirated four-cylinder, 5-speed manual, front-wheel drive
  drivetrain: { gears: [3.67, 2.14, 1.45, 1.03, 0.77], finalDrive: 4.06, wheelCircumference: 1.93, idleRpm: 800, redline: 6500, cruiseShiftRpm: 2500, shiftSec: 0.55, cylinders: 4, insulation: 0.55, turbo: 0 },
  chassis: { layout: 'fwd', mass: 1350, roll: 1.1, pitch: 1.1 },
  credit: {
    title: 'Ford Focus Sedan',
    url: 'https://sketchfab.com/3d-models/ford-focus-sedan-9bc5e9e5edd5487f97d8501a22c3c8b5',
    author: 'BHP3D',
    license: 'CC BY 4.0',
    licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    note: '(805 bin üçgenden 60 bin üçgene optimize edildi, 3D kokpit ayrıldı)',
  },

  exterior: {
    // Number plates (src/cars/plate.js): heights in m above the ground
    plate: { front: { y: 0.37 }, rear: { y: 0.815 } },
    url: `${BASE}models/focus.glb?v=bf2bf14e44`,
    length: 4.48,
    head: { day: 0.5, night: 1.6, highBeam: 3.2 },
    // The whole lamp cluster lights up (no separate brake section): a softer brake keeps it red
    tail: { day: 0.35, night: 1.1, brake: 2.0 },
    // First matching rule wins (material names in the GLB)
    lamps: [
      { match: /^headLight$/, role: 'head', emissive: 0xffffff, emissiveFromMap: true, box: 'head' },
      // Clear outer lens over the lamps: a faint red so the lamp bodies read through it
      { match: /^tailLens$/, role: 'tail', emissive: 0x80000c },
      { match: /^tailLight$/, role: 'tail', color: 0x3a0006, emissive: 0xff1428, removeMap: true, box: 'tail' },
      { match: /^tail/, role: 'tail', color: 0x3a0006, emissive: 0xff1428, removeMap: true },
    ],
    // Halo quads; `from` a lamp box (x inset from its outer edge) or a fixed `at` point
    glow: {
      // headLight also holds the fog lamps low in the bumper: halo measured on the headlight
      front: { color: 0xe4eeff, opacity: 0.95, size: [0.66, 0.32], at: [0.651, 0.696, -2.031], offset: 0.018 },
      flare: { color: 0x9cc4ff, opacity: 0.95, size: [2.4, 1.3], offset: 0.1 },
      rear: { color: 0xff2032, opacity: 0.7, size: [0.56, 0.27], at: [0.631, 0.776, 2.057], offset: 0.014 },
    },
  },

  cockpit: {
    modelUrl: `${BASE}models/focus-cockpit.glb?v=94d1ca8150`,
    bakedTrim: true,
    cluster: 'ford',
    scale: 1,
    defaultEye: [-0.377, 1.16, 0.04],
    wheelRadius: 0.198,
    steerSign: -1,
    softMaterials: new Set(['Salon.6', 'Salon.5', 'interior.001', 'interior']),
    // The silver-painted parts (spokes, vents, centre stack) are a touch metallic, not white plastic
    finishes: {
      'Salon.5': 'leather',
      'Salon.6': 'leather',
      'black.0': 'plastic',
      'interior.001': { metalness: 0.55, roughness: 0.42 },
      interior: { metalness: 0.5, roughness: 0.45 },
    },
    // The atlases' silver swatch (spokes, centre stack, door pulls) reads as white otherwise
    tints: { 'interior.001': 0.22, interior: 0.35 },
    paintMaterials: new Set(['primary']),
    screens: {
      // Both dials and the centre pod, 4 mm in front of the cluster glass (glass not kept)
      cluster: {
        tl: [-0.512, 0.97, -0.73],
        tr: [-0.245, 0.97, -0.73],
        bl: [-0.512, 0.866, -0.722],
        br: [-0.245, 0.866, -0.722],
        n: [0, 0.077, 0.997],
        logical: [240, 94],
        px: [1024, 401],
      },
    },
    ledPaths: [],
    // Windshield normal / slope measured on the source glass; pivots just under its base
    glassOut: new THREE.Vector3(0, 0.88, -0.47).normalize(),
    glassUp: new THREE.Vector3(0, 0.45, 0.89).normalize(),
    wiperPivots: [[-0.45, 0.96, -1.0], [0.1, 0.96, -1.02]],
    wiperLen: 0.6,
    floor: null,
    // The silver trims glow white at night at the default 0.22
    cabinNightGlow: 0.047,
  },
};
