import { fittingUV, fittingsMap } from './fittings.js';
import { stampTrees, replacePixels } from './bakedSurfaces.js';
import { skipHiddenTransforms } from './visibleTransforms.js';
import {
  ROUTE_LENGTH, BRIDGE_START, BRIDGE_END, TOWER_INSET, TUNNEL_START, TUNNEL_END,
  routeDistance, coastalProfileDistance, createHorizon, createSuspensionBridge, paintTrees, treePanel, bank, sailboat, headland, sceneryVariant, nearScenery, roadsideShrubs,
} from './coastalRoute.js';
import { barrierConcrete, drawAsphalt, drawWheelPaths, paintStripe, pavementMask, shadePavement } from './roadSurface.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Objects on this layer are drawn by the main camera but skipped by the rear-view mirror
export const MIRROR_SKIP_LAYER = 1;

// Emissive strength of the road at preset.lampPool = 1 (the street lamps' even glow on the asphalt)
const LAMP_GLOW = 1.0;
// Colour of the lamp heads when lit (a soft, slightly dimmed warm white) and by day
const LAMP_LIT = 0xd8c39a;
const LAMP_OFF = 0x64748b;
// Day/night fade: reflection steps from one weather's environment to the next (setBlendEnvironment)
const BLEND_STEPS = 5;

export const WEATHER_PRESETS = {
  night: {
    key: 'night',
    label: 'Gece',
    icon: '🌙',
    skyColor: 0x0d1528,
    fogColor: 0x131e36,
    // Thin enough that the road stays readable well past the headlamps
    fogDensity: 0.0014,
    // Still lower than by day: the street lamps' pools and the headlights light the road, but
    // the space between them stays visible (the cabin keeps its own light)
    ambientIntensity: 0.85,
    ambientColor: 0x9bb4e8,
    hemiGroundColor: 0x34425e,
    dirIntensity: 0.72,
    dirColor: 0xa5c4ff,
    roadRoughness: 0.42,
    roadMetalness: 0.2,
    streetlightsOn: true,
    lampPool: 0.45, // how bright the street lamps light the road (0: none, see LAMP_GLOW)
    rain: false,
  },
  rain: {
    key: 'rain',
    label: 'Yağmur',
    icon: '🌧️',
    skyColor: 0x0b1220,
    fogColor: 0x121c30,
    fogDensity: 0.0032,
    ambientIntensity: 0.58,
    ambientColor: 0x8aa4d6,
    hemiGroundColor: 0x222d42,
    dirIntensity: 0.45,
    dirColor: 0x8ab0ff,
    roadRoughness: 0.18, // Wet shiny asphalt
    roadMetalness: 0.48,
    streetlightsOn: true,
    // A wet road scatters less of the lamps' light back up
    lampPool: 0.3,
    rain: true,
  },
  sunset: {
    key: 'sunset',
    label: 'Gün Batımı',
    icon: '🌇',
    skyColor: 0x2c1630,
    fogColor: 0x662c40,
    fogDensity: 0.0025,
    ambientIntensity: 1.25,
    ambientColor: 0xffa07a,
    hemiGroundColor: 0x3d222e,
    dirIntensity: 1.65,
    dirColor: 0xff7744,
    roadRoughness: 0.36,
    roadMetalness: 0.25,
    streetlightsOn: true,
    lampPool: 0.06,
    rain: false,
  },
  day: {
    key: 'day',
    label: 'Gündüz',
    icon: '☀️',
    skyColor: 0x4a89dc,
    fogColor: 0x8bb8f0,
    fogDensity: 0.0018,
    ambientIntensity: 1.5,
    ambientColor: 0xffffff,
    hemiGroundColor: 0x475569,
    dirIntensity: 1.85,
    dirColor: 0xfff8e7,
    roadRoughness: 0.65,
    roadMetalness: 0.1,
    streetlightsOn: false,
    rain: false,
  },
};

for (const p of Object.values(WEATHER_PRESETS)) {
  p.ambientColorObj = new THREE.Color(p.ambientColor);
  p.dirColorObj = new THREE.Color(p.dirColor);
}

// 4 Highway Lanes: X centers at -5.4, -1.8, +1.8, +5.4 (each lane is 3.6m wide; total carriageway = 14.4m + shoulders = 17.6m)
export const LANE_CENTERS = [-5.4, -1.8, 1.8, 5.4];
export const ROAD_HALF_WIDTH = 8.4;

// Road layouts. 'highway': the 4-lane motorway. 'twoway': a 1+1 two-way road (devlet yolu).
// 'track': Intercity İstanbul Park racing circuit (14 turns, 3D elevation, Esses, Hairpins & 4-apex Turn 8!)
export const ROAD_MODES = ['highway', 'twoway', 'track'];
export const ROAD_HALF_WIDTHS = { highway: ROAD_HALF_WIDTH, twoway: 4.6, track: 9.2 };

// Painted lines of each layout, drawn as thin strips over the asphalt (buildLaneMarkings): x of
// the line's centre and its width in metres. Dashes are DASHES (texture rows, the same 1024-row
// tile as the asphalt, 20 m long). The track paints its lines into its own texture.
const LANE_LINES = {
  highway: {
    solid: [
      { x: -8.032, w: 0.25, hex: 0xeab308 }, // fast-lane edge, yellow
      { x: 8.032, w: 0.25, hex: 0xe2e8f0 }, // hard shoulder edge
    ],
    dashed: [-3.953, 0, 3.953].map((x) => ({ x, w: 0.22, hex: 0xf8fafc })),
    dashes: [[80, 390], [590, 900]],
  },
  twoway: {
    solid: [
      { x: -3.675, w: 0.15, hex: 0xe2e8f0 },
      { x: 3.675, w: 0.15, hex: 0xe2e8f0 },
    ],
    dashed: [{ x: 0, w: 0.14, hex: 0xf8fafc }], // centre line: overtaking allowed
    dashes: [[60, 390], [572, 902]],
  },
};

export const ZONE_CYCLE_LENGTH = ROUTE_LENGTH;
const TWO_WAY_CYCLE = 15000;

// Intercity İstanbul Park Grand Prix Circuit: 4800m Full 14-Turn Counter-Clockwise Layout
// Curvature kappa (1/m): negative = Left turn (8 lefts), positive = Right turn (6 rights)
export const TRACK_LAP_LENGTH = 4800.0;
export const TRACK_SECTIONS = [
  { name: 'Ana Düzlük (Start/Finish)', code: 'MAIN', start: 0, len: 480, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: '1. Viraj (Türk Tirbüşonu • Sert Sola İniş)', code: 'T1', start: 480, len: 220, kappa: -0.0125, deltaC: -85, turnDir: -1 },
  { name: '2. Viraj (Sağa Yokuş Çıkışı)', code: 'T2', start: 700, len: 200, kappa: 0.0088, deltaC: 60, turnDir: 1 },
  { name: '3. Viraj Yaklaşımı (Tırmanış)', code: 'STR1', start: 900, len: 140, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: '3. Viraj (Tepe Noktası Sert Sol)', code: 'T3', start: 1040, len: 200, kappa: -0.0115, deltaC: -75, turnDir: -1 },
  { name: '4. Viraj (S-Viraj Sağa İniş)', code: 'T4', start: 1240, len: 190, kappa: 0.0105, deltaC: 70, turnDir: 1 },
  { name: '5. Viraj (S-Viraj Teknik Sol)', code: 'T5', start: 1430, len: 190, kappa: -0.0102, deltaC: -68, turnDir: -1 },
  { name: '6. Viraj (Çıkış Hızlı Sol)', code: 'T6', start: 1620, len: 160, kappa: -0.0072, deltaC: -45, turnDir: -1 },
  { name: '7. Viraj Yaklaşımı', code: 'STR2', start: 1780, len: 160, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: '7. Viraj (Geniş Sağ U-Viraj)', code: 'T7', start: 1940, len: 240, kappa: 0.0115, deltaC: 82, turnDir: 1 },
  { name: '8. Viraj Giriş Düzlüğü', code: 'STR3', start: 2180, len: 120, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: 'Efsanevi 8. Viraj (Diabolica • 4 Apeks)', code: 'T8', start: 2300, len: 680, kappa: -0.0085, kappaPulse: -0.0048, apexes: 4, deltaC: -120, turnDir: -1 },
  { name: '9. Viraj Yaklaşımı (Vadi İnişi)', code: 'STR4', start: 2980, len: 200, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: '9. Viraj (Vadi Girişi Sert Sol Şikan)', code: 'T9', start: 3180, len: 170, kappa: -0.0122, deltaC: -78, turnDir: -1 },
  { name: '10. Viraj (Arka Düzlüğe Sağ Çıkış)', code: 'T10', start: 3350, len: 170, kappa: 0.0095, deltaC: 62, turnDir: 1 },
  { name: 'Arka Düzlük (DRS Bölgesi • Tırmanış)', code: 'BACK', start: 3520, len: 260, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: '11. Viraj (Hızlı Sağ Kink)', code: 'T11', start: 3780, len: 180, kappa: 0.0062, deltaC: 40, turnDir: 1 },
  { name: '12. Viraj Ağır Frenleme Bölgesi', code: 'STR5', start: 3960, len: 200, kappa: 0, deltaC: 0, turnDir: 0 },
  { name: '12. Viraj (Sert Sol Saç Tokası)', code: 'T12', start: 4160, len: 200, kappa: -0.0135, deltaC: -95, turnDir: -1 },
  { name: '13. Viraj (Stadyum Teknik Sağ)', code: 'T13', start: 4360, len: 170, kappa: 0.0110, deltaC: 72, turnDir: 1 },
  { name: '14. Son Viraj (Sert Sol • Ana Düzlük Çıkışı)', code: 'T14', start: 4530, len: 270, kappa: -0.0112, deltaC: -80, turnDir: -1 },
];

// Precompute exact C2-continuous analytical integral constants (thetaStart, cStart) across the lap
let _runningTrackTheta = 0;
let _runningTrackC = 0;
for (let i = 0; i < TRACK_SECTIONS.length; i++) {
  const sec = TRACK_SECTIONS[i];
  sec.thetaStart = _runningTrackTheta;
  sec.cStart = _runningTrackC;
  const kTotal = (sec.kappa || 0) + (sec.kappaPulse || 0);
  const L = sec.len;
  _runningTrackC += _runningTrackTheta * L + 0.25 * kTotal * L * L;
  _runningTrackTheta += 0.5 * kTotal * L;
}
const TRACK_LAP_TOTAL_THETA = _runningTrackTheta;
const TRACK_LAP_TOTAL_C = _runningTrackC;

// Authentic 3D Topography / Elevation Profile of Intercity İstanbul Park (meters)
const TRACK_ELEV_POINTS = [
  { s: 0, y: 0.0 },      // Main Straight Start/Finish
  { s: 480, y: 2.8 },    // Turn 1 Braking Crest (blind entry)
  { s: 780, y: -11.5 },  // Turn 1-2 "Turkish Corkscrew" Steep Downhill Dip
  { s: 1120, y: 4.8 },   // Turn 3 Steep Uphill Crest
  { s: 1680, y: -8.2 },  // Turns 4-5-6 Downhill Esses Valley
  { s: 2140, y: -1.2 },  // Turn 7 Cambered Climb
  { s: 2640, y: -5.8 },  // Turn 8 ("Diabolica") 4-Apex Bowl
  { s: 3250, y: -13.5 }, // Turn 9-10 Valley Floor (Lowest Point)
  { s: 4080, y: 3.8 },   // Back Straight & Turn 11 Uphill Crest before Turn 12
  { s: 4530, y: -1.0 },  // Turn 12-13 Stadium Complex
  { s: 4800, y: 0.0 },   // Turn 14 Exit onto Main Straight
];

// Braking zones before major corners: cornerStart, outside side (+1 right for left turns, -1 left for right turns)
const TRACK_BRAKE_ZONES = [
  { cornerStart: 480, side: 1 },   // T1 (Left) -> boards on Right
  { cornerStart: 1040, side: 1 },  // T3 (Left) -> boards on Right
  { cornerStart: 1940, side: -1 }, // T7 (Right) -> boards on Left
  { cornerStart: 2300, side: 1 },  // T8 (Left) -> boards on Right
  { cornerStart: 3180, side: 1 },  // T9 (Left) -> boards on Right
  { cornerStart: 4160, side: 1 },  // T12 (Left) -> boards on Right
];

export function getTrackSectionAt(s) {
  const u = ((s % TRACK_LAP_LENGTH) + TRACK_LAP_LENGTH) % TRACK_LAP_LENGTH;
  for (let i = 0; i < TRACK_SECTIONS.length; i++) {
    const sec = TRACK_SECTIONS[i];
    if (u >= sec.start && u < sec.start + sec.len) {
      return { sec, u, t: u - sec.start };
    }
  }
  const last = TRACK_SECTIONS[TRACK_SECTIONS.length - 1];
  return { sec: last, u, t: u - last.start };
}

export function getZoneAt(trackDistM, roadMode = 'highway') {
  if (roadMode === 'track') return 'track';
  if (roadMode === 'highway') {
    const s = routeDistance(trackDistM);
    if (s >= BRIDGE_START && s < BRIDGE_END) return 'bridge';
    if (s >= TUNNEL_START && s < TUNNEL_END) return 'tunnel';
    return 'highway';
  }
  const s = ((trackDistM % TWO_WAY_CYCLE) + TWO_WAY_CYCLE) % TWO_WAY_CYCLE;
  if (s >= 5500 && s < 6700) return 'tunnel';
  if (s >= 12500 && s < 14000) return 'bridge';
  return 'highway';
}

// The cylinder runs along Z after rotation. Its negative Z semicircle
// becomes the roof, with both ends tucked behind the tile walls. The extra
// length covers the outside of a bend where neighbouring tangents diverge.
export function tunnelRoof(half, spacing = 20) {
  const radius = half + 1.8;
  const arch = new THREE.CylinderGeometry(radius, radius, spacing + 2.6, 16, 1, true, Math.PI / 2, Math.PI);
  arch.rotateX(Math.PI / 2);
  arch.scale(1, 4.6 / radius, 1);
  arch.translate(0, 2.85, 0);
  const pos = arch.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getX(i)) > radius - 0.01) pos.setY(i, 0);
  }
  arch.computeVertexNormals();
  return arch;
}

// Reflection environment (equirectangular, top of the canvas is straight up): a sky gradient from
// the preset's own sky and fog colours, a soft bright band at the horizon, the dark road below,
// and the light sources of that weather as soft blobs: rows of street lamps at night, the low
// sun at dusk, the high sun by day. Soft shapes on purpose: hard-edged ones show up as stripes
// sliding over every bonnet.
const TUNNEL_ENVIRONMENT = {
  key: 'tunnel',
  skyColor: 0x1b1d20,
  fogColor: 0x3a3d40,
  horizon: 0x4a4c4e,
  ground: 0x17181a,
  ceilingLamps: true,
};

function createEnvironmentTexture(preset, enhanced) {
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const css = (hex, k = 1) => {
    const c = new THREE.Color(hex);
    const ch = (v) => Math.round(Math.min(1, v * k) * 255);
    return `rgb(${ch(c.r)},${ch(c.g)},${ch(c.b)})`;
  };
  const day = !preset.streetlightsOn && preset.key !== 'tunnel';
  const dusk = preset.key === 'sunset';
  const horizon = preset.horizon ?? preset.fogColor;
  const ground = preset.ground ?? (day ? 0x3c3f44 : 0x0c0f14);

  // Sky above the horizon (y = H / 2), road and verges below it
  const sky = ctx.createLinearGradient(0, 0, 0, H / 2);
  sky.addColorStop(0, css(preset.skyColor, day ? 0.9 : 0.7));
  sky.addColorStop(0.6, css(preset.skyColor, day ? 1.25 : 1.3));
  sky.addColorStop(1, css(horizon, day ? 1.5 : dusk ? 1.9 : 1.7));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H / 2);
  const below = ctx.createLinearGradient(0, H / 2, 0, H);
  below.addColorStop(0, css(horizon, day ? 0.9 : 0.8));
  below.addColorStop(0.12, css(ground, 1.6));
  below.addColorStop(1, css(ground));
  ctx.fillStyle = below;
  ctx.fillRect(0, H / 2, W, H / 2);

  // Soft light: a radial blob at (u, v) of the map, drawn twice across the seam at u = 0 / 1
  const blob = (u, v, radius, rgb, alpha, squash = 1) => {
    for (const shift of [-W, 0, W]) {
      const x = u * W + shift;
      if (x < -radius || x > W + radius) continue;
      ctx.save();
      ctx.translate(x, v * H);
      ctx.scale(1, squash);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      g.addColorStop(0, `rgba(${rgb},${alpha})`);
      g.addColorStop(0.35, `rgba(${rgb},${alpha * 0.45})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
      ctx.restore();
    }
  };

  if (preset.ceilingLamps) {
    // Broken ceiling strips: a narrow bright core and a broad, soft surround.
    for (let i = 0; i < 16; i++) {
      const u = (i + 0.5) / 16;
      blob(u, 0.2, 19, '255,222,171', 0.68, 0.45);
      blob(u, 0.2, 16, '255,249,228', 1, 0.16);
    }
  } else if (dusk) {
    // The sun just above the horizon, straight ahead (u = 0.25 is -Z), and its glow along it
    blob(0.25, 0.47, 120, '255,150,90', 0.75, 0.35);
    blob(0.25, 0.455, 22, '255,225,190', 1);
  } else if (day) {
    blob(0.18, 0.2, 26, '255,252,240', 1);
    blob(0.18, 0.2, 90, '255,250,235', 0.35);
  }
  if (preset.streetlightsOn) {
    // Street lamps on both verges, receding ahead and behind: bigger and higher when close
    for (const side of [0, 0.5]) {
      for (let i = 0; i < 7; i++) {
        const near = 1 - i / 7;
        for (const dir of [-1, 1]) {
          const u = side + 0.25 + dir * (0.045 + (1 - near) * 0.17);
          blob(u, 0.5 - 0.06 - near * near * 0.26, 3 + near * 9, '255,224,170', 0.5 + near * 0.5);
        }
      }
    }
    // The glow of the city on the horizon
    blob(0.25, 0.49, 150, '255,190,130', dusk ? 0.12 : 0.22, 0.12);
    blob(0.75, 0.49, 150, '255,190,130', dusk ? 0.1 : 0.18, 0.12);
  }

  if (enhanced && !preset.ceilingLamps) {
    // A continuous, subdued horizon under the skyline gives curved paint a
    // readable shoulder line. Keep the same map and PMREM for all materials.
    const haze = ctx.createLinearGradient(0, 112, 0, 140);
    haze.addColorStop(0, '#ffffff00');
    haze.addColorStop(0.48, day ? '#edf7ff66' : dusk ? '#ffb37355' : '#9dbce423');
    haze.addColorStop(1, '#ffffff00');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 112, W, 28);
    for (let i = 0; i < 64; i++) {
      const x = i * 8;
      const height = 3 + Math.round(4 * (1 + Math.sin(i * Math.PI / 8))) + (i * 17 % 7);
      ctx.fillStyle = day ? '#33465777' : '#080e21a0';
      ctx.fillRect(x, 130 - height, 8, height);
      ctx.fillStyle = day ? '#daeaff55' : i % 3 ? '#ffca8066' : '#83cfff66';
      ctx.fillRect(x + 1, 131 - height, 1 + i % 4, day ? height * 0.65 : 1.5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTunnelSignTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Highway blue background with cyan border
  ctx.fillStyle = '#0a2540';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 1014, 246);

  // Ministry header
  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('T.C. ULAŞTIRMA VE ALTYAPI BAKANLIĞI', 512, 38);

  // Main text: AVRASYA TÜNELİ
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 76px system-ui, sans-serif';
  ctx.fillText('AVRASYA TÜNELİ', 512, 118);

  // Subtext with speed limit badge and headlights warning
  ctx.fillStyle = '#fde047';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText('⚡ HIZ LİMİTİ 70 KM/S  •  FARLARINIZI YAKINIZ 💡', 512, 168);

  // 4 Green Lane Status Arrows (⬇ ⬇ ⬇ ⬇)
  ctx.fillStyle = '#22c55e';
  ctx.font = '900 44px system-ui, sans-serif';
  for (let i = 0; i < 4; i++) {
    const x = 160 + i * 235;
    ctx.fillText('⬇', x, 230);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBridgeSignTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Turkish Highway green background
  ctx.fillStyle = '#065f46';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 1014, 246);

  // Route number badge: O-1
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(40, 22, 90, 48);
  ctx.fillStyle = '#065f46';
  ctx.font = '900 32px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('O-1', 85, 57);

  // Main Bridge Name
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 68px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('15 TEMMUZ ŞEHİTLER KÖPRÜSÜ', 512, 120);

  // Subtitle
  ctx.fillStyle = '#a7f3d0';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillText('ASYA ➔ AVRUPA  •  BOĞAZİÇİ  •  HOŞ GELDİNİZ', 512, 180);

  // Lane arrows
  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 38px system-ui, sans-serif';
  for (let i = 0; i < 4; i++) {
    const x = 160 + i * 235;
    ctx.fillText('⬆', x, 232);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTunnelTileTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Off-white ceramic base
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, 512, 512);

  // Lower darker base skirting band
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 410, 512, 102);

  // Blue & Orange decorative safety bands (Eurasia Tunnel styling)
  ctx.fillStyle = '#0284c7';
  ctx.fillRect(0, 310, 512, 34);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, 344, 512, 14);

  // Recessed grout and a bevel in the colour map. Uniform safety bands
  // stay legible; avoid high-contrast fine lines that shimmer at speed.
  for (let y = 0; y < 410; y += 32) {
    for (let x = 0; x < 512; x += 32) {
      const h = Math.min(32, 410 - y);
      const grain = Math.sin(x * 13 + y * 67) * 0.016;
      ctx.fillStyle = `rgba(32,48,61,${0.025 + grain})`;
      ctx.fillRect(x, y, 32, h);
      ctx.fillStyle = '#ffffff60';
      ctx.fillRect(x + 1, y + 1, 30, 1);
      ctx.fillStyle = '#36465342';
      ctx.fillRect(x, y, 32, 1);
      ctx.fillRect(x, y + 1, 1, h - 1);
    }
  }
  const dirt = ctx.createLinearGradient(0, 354, 0, 411);
  dirt.addColorStop(0, '#45372b00');
  dirt.addColorStop(0.9, '#45372b29');
  dirt.addColorStop(1, '#241d1966');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, 354, 512, 57);
  ctx.fillStyle = '#ffffff30';
  ctx.fillRect(0, 411, 512, 2);
  ctx.fillStyle = '#090f1955';
  for (let x = 0; x < 512; x += 128) ctx.fillRect(x, 413, 2, 99);

  // Bake ceiling shade, lamp highlights and road grime into the existing tiles.
  const shade = ctx.createLinearGradient(0, 0, 0, 512);
  shade.addColorStop(0, 'rgba(25,29,40,0.46)');
  shade.addColorStop(0.27, 'rgba(255,232,188,0.09)');
  shade.addColorStop(0.66, 'rgba(41,42,47,0.05)');
  shade.addColorStop(1, 'rgba(24,21,18,0.58)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTrackFinishLineTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  // Checkered pattern: 32 columns x 4 rows
  const cols = 32;
  const rows = 4;
  const cw = 1024 / cols;
  const ch = 128 / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#090d16';
      ctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }

  // Thin red safety edges
  ctx.fillStyle = '#e11d48';
  ctx.fillRect(0, 0, 1024, 6);
  ctx.fillRect(0, 122, 1024, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTrackStartGantryTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Dark carbon composite frame
  ctx.fillStyle = '#080c14';
  ctx.fillRect(0, 0, 1024, 256);

  // Turkish Red & White racing border
  ctx.strokeStyle = '#e11d48';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 1014, 246);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, 996, 228);

  // Checkered endcaps
  for (let y = 18; y < 238; y += 28) {
    for (let x = 18; x < 102; x += 28) {
      ctx.fillStyle = (((y / 28) | 0) + ((x / 28) | 0)) % 2 === 0 ? '#ffffff' : '#0f172a';
      ctx.fillRect(x, y, 28, 28);
    }
    for (let x = 922; x < 1006; x += 28) {
      ctx.fillStyle = (((y / 28) | 0) + ((x / 28) | 0)) % 2 === 0 ? '#ffffff' : '#0f172a';
      ctx.fillRect(x, y, 28, 28);
    }
  }

  // Top Turkish GP header bar
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(116, 18, 792, 36);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('🇹🇷  INTERCITY İSTANBUL PARK  •  FORMULA 1 TURKISH GRAND PRIX  🏁', 512, 43);

  // Main text: START / FINISH
  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 58px system-ui, sans-serif';
  ctx.fillText('İSTANBUL PARK CIRCUIT', 512, 112);

  // 5 Twin-Pod FIA Formula 1 Red Starting Lights
  const startX = 292;
  for (let i = 0; i < 5; i++) {
    const lx = startX + i * 110;
    // Pod housing
    ctx.fillStyle = '#111827';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 3;
    ctx.fillRect(lx - 34, 134, 68, 96);
    ctx.strokeRect(lx - 34, 134, 68, 96);

    // Upper dim red lamp
    ctx.fillStyle = '#450a0a';
    ctx.beginPath();
    ctx.arc(lx, 158, 16, 0, Math.PI * 2);
    ctx.fill();

    // Lower glowing red FIA start lamp
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(lx, 200, 19, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fecaca';
    ctx.beginPath();
    ctx.arc(lx - 5, 195, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// The light the player's headlamps throw on the asphalt, seen from above: the bumper is at the
// bottom of the canvas, the far end at the top. Like a real low beam it spreads wide right away
// (a soft flood across the neighbouring lanes), and its cut-off is asymmetric: it reaches
// further on the right, the verge side, and is cut shorter on the left so it does not dazzle
// oncoming drivers. A spot light alone barely shows: it meets the road at a grazing angle.
function createHeadlightPoolTexture() {
  const W = 256;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const t = 1 - y / (H - 1); // 0 at the bumper, 1 at the far end
    for (let x = 0; x < W; x++) {
      const sx = (x / (W - 1) - 0.5) * 2; // -1 left edge, +1 right edge
      // How far the beam reaches at this side position, and how wide it fans out at this
      // distance. The two lamps' light overlaps in the middle, so the longer right-hand reach
      // rises gradually across the centre (the cut-off's diagonal kink) instead of stepping at
      // one line down the lane
      const k = Math.min(1, Math.max(0, (sx + 0.45) / 0.9));
      const reach = 0.72 + 0.28 * k * k * (3 - 2 * k);
      const tt = Math.min(1, t / reach);
      const halfW = 0.34 + 0.62 * Math.pow(tt, 0.45);
      const along = Math.min(1, t / 0.06) * Math.pow(Math.max(0, 1 - tt), 1.35);
      const u = Math.abs(sx) / halfW;
      // Bright core over the own lane, a softer flood across the lanes either side
      const core = u >= 0.45 ? 0 : Math.pow(1 - (u / 0.45) ** 2, 1.2);
      const flood = u >= 1 ? 0 : Math.pow(1 - u * u, 1.3);
      const a = along * Math.min(1, 0.55 * flood + 0.5 * core);
      const i = (y * W + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 250;
      img.data[i + 2] = 238;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function colorizeGeo(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function sliceBoxUV(geo, rowIndex, rowCount, canvasH) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  const pad = 1 / canvasH;
  const v0 = (rowCount - 1 - rowIndex) / rowCount + pad;
  const v1 = (rowCount - rowIndex) / rowCount - pad;
  const arr = uv.array;
  for (let i = 1; i < arr.length; i += 2) {
    arr[i] = v0 + arr[i] * (v1 - v0);
  }
  uv.needsUpdate = true;
  return geo;
}

function drawTrackBrakeBoard(ctx, meters) {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 256);

  // Red FIA top header band
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, 256, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('METRE', 128, 25);

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 244, 244);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 108px system-ui, sans-serif';
  ctx.fillText(String(meters), 128, 150);
}

function createTrackBrakeAtlas() {
  const list = [150, 100, 50];
  const rowH = 256;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = rowH * list.length;
  const ctx = canvas.getContext('2d');
  list.forEach((meters, i) => {
    ctx.save();
    ctx.translate(0, i * rowH);
    drawTrackBrakeBoard(ctx, meters);
    ctx.restore();
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, list, rowCount: list.length, height: canvas.height };
}

function drawTrackChevron(ctx, dir = -1) {
  // High-contrast dark racing backing
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 192);

  // Draw 4 bold Red & White racing chevrons pointing in turn direction (dir < 0: left, dir > 0: right)
  const chevW = 115;
  for (let i = -1; i < 5; i++) {
    const x0 = i * chevW;
    ctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#f8fafc';
    ctx.beginPath();
    if (dir < 0) {
      ctx.moveTo(x0 + chevW, 0);
      ctx.lineTo(x0 + chevW * 0.45, 96);
      ctx.lineTo(x0 + chevW, 192);
      ctx.lineTo(x0 + chevW * 0.45, 192);
      ctx.lineTo(x0 - chevW * 0.1, 96);
      ctx.lineTo(x0 + chevW * 0.45, 0);
    } else {
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0 + chevW * 0.55, 96);
      ctx.lineTo(x0, 192);
      ctx.lineTo(x0 + chevW * 0.55, 192);
      ctx.lineTo(x0 + chevW * 1.1, 96);
      ctx.lineTo(x0 + chevW * 0.55, 0);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 504, 184);
}

function createTrackChevronAtlas() {
  const dirs = [-1, 1];
  const rowH = 192;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = rowH * dirs.length;
  const ctx = canvas.getContext('2d');
  dirs.forEach((dir, i) => {
    ctx.save();
    ctx.translate(0, i * rowH);
    drawTrackChevron(ctx, dir);
    ctx.restore();
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, rowCount: dirs.length, height: canvas.height };
}

function drawTrackBridgeBanner(ctx, variant = 0) {
  const themes = [
    {
      bg1: '#991b1b',
      bg2: '#dc2626',
      border: '#fde047',
      top: '🇹🇷  INTERCITY İSTANBUL PARK  •  FIA GRADE 1 CIRCUIT  🇹🇷',
      main: 'TURKISH GRAND PRIX  •  TURN 1 CORKSCREW',
    },
    {
      bg1: '#0f172a',
      bg2: '#0e7490',
      border: '#38bdf8',
      top: '⚡  İSTANBUL PARK EFSANESİ  •  4 APEKSLİ HIZLI SOL VİRAJ  ⚡',
      main: 'TURN 8  •  DIABOLICA  •  FULL THROTTLE',
    },
    {
      bg1: '#090d16',
      bg2: '#1e293b',
      border: '#e11d48',
      top: '🏁  TOSFED  •  ARKA DÜZLÜK YÜKSEK HIZ BÖLGESİ  🏁',
      main: 'DRS ZONE  •  TURN 11 FLAT-OUT  •  260+ KM/S',
    },
  ];
  const th = themes[variant % themes.length];

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, th.bg1);
  grad.addColorStop(0.5, th.bg2);
  grad.addColorStop(1, th.bg1);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 192);

  // Diagonal Turkish GP accent stripes on sides
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(20 + i * 32, 0);
    ctx.lineTo(50 + i * 32, 0);
    ctx.lineTo(20 + i * 32, 192);
    ctx.lineTo(-10 + i * 32, 192);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(1004 - i * 32, 0);
    ctx.lineTo(974 - i * 32, 0);
    ctx.lineTo(1004 - i * 32, 192);
    ctx.lineTo(1034 - i * 32, 192);
    ctx.fill();
  }

  ctx.strokeStyle = th.border;
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 1012, 180);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#fde047';
  ctx.font = '800 22px system-ui, sans-serif';
  ctx.fillText(th.top, 512, 48);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 46px system-ui, sans-serif';
  ctx.fillText(th.main, 512, 130);
}

function createTrackBridgeBannerAtlas() {
  const rowH = 192;
  const rowCount = 3;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = rowH * rowCount;
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < rowCount; i++) {
    ctx.save();
    ctx.translate(0, i * rowH);
    drawTrackBridgeBanner(ctx, i);
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, rowCount, height: canvas.height };
}

// A muted grey-green panel without the red route badge: it reads, but doesn't pull the eye
// (and at night it lights up only half as bright, see shadeCity)
function drawHighwayGantryCanvas(ctx, textMain, textSub) {
  ctx.fillStyle = '#2c4a3d';
  ctx.fillRect(0, 0, 1024, 256);

  ctx.strokeStyle = '#9fb0a7';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 1024 - 28, 256 - 28);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#d9dfdb';
  ctx.font = '900 54px system-ui, sans-serif';
  ctx.fillText(textMain, 540, 106);

  ctx.fillStyle = '#aeb8b2';
  ctx.font = '800 36px system-ui, sans-serif';
  ctx.fillText(textSub, 540, 174);

  // Downward lane arrows
  ctx.fillStyle = '#9fb0a7';
  for (let i = 0; i < 4; i++) ctx.fillText('↓', 200 + i * 225, 228);
}

// Pack the city into the bottom quarter of the existing 1024 x 768 sign atlas.
// Eight facades share the signs' material and draw batch. No individual window meshes.
const FACADE_COUNT = 8;
function drawFacade(ctx, style) {
  // Four matching pairs. Bake the shaded return wall into the second half
  // of the strip so the boxes keep their depth without lighting each pixel.
  const kind = style % 4;
  const glass = kind === 0;
  const columns = [7, 4, 5, 4][kind];
  const pitch = 110 / columns;
  const rect = (color, x, y, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const wall = ctx.createLinearGradient(0, 0, 0, 192);
  wall.addColorStop(0, ['#7a93a9', '#d9d7cf', '#afb8bb', '#c6c1ba'][kind]);
  wall.addColorStop(1, ['#34475c', '#858b90', '#657382', '#797e88'][kind]);
  rect(wall, 0, 0, 128, 192);
  rect('#53606c', 0, 0, 128, 12);
  rect('#e2e5e3', 0, 6, 128, 3);
  for (let floor = 0; floor < 10; floor++) {
    const y = 12 + floor * 16;
    const reflection = ctx.createLinearGradient(0, y, 0, y + 14);
    reflection.addColorStop(0, floor < 3 ? '#98b3c7' : '#67849e');
    reflection.addColorStop(1, '#2c4357');
    rect('rgba(18,29,46,.34)', 0, y, 128, 3);
    for (let col = 0; col < columns; col++) {
      const balcony = (kind === 1 && (col === 0 || col === 3)) ||
        (kind === 3 && (col === 1 || col === 2));
      const w = pitch - (glass ? 2 : balcony ? 1 : 6);
      const x = 9 + col * pitch + (pitch - w) / 2;
      const h = glass || balcony ? 13 : 10;
      const key = (style + 1) * 103 + floor * 23 + col * 7;
      const lit = (key * key + 17 * key + style) % 41 < 2;
      rect('#243344', x - 1, y + 1, w + 2, h + 1);
      rect(lit ? (key % 2 ? '#f8c77f' : '#c99666') : reflection, x, y + 3, w, h - 2);
      if (!lit && key % 3) rect('rgba(9,22,39,.34)', x, y + 3, w, h - 2);
      if (!glass) rect('#425060', x + w * .56, y + 2, 1.5, h);
      if (balcony) {
        rect('#536576', x, y + 10, w, 6);
        rect('#cbd5d8', x, y + 10, w, 1.5);
        rect('#e4e6e4', x - 1, y + 14, w + 2, 2);
      } else if (!glass) {
        rect('#d7dce0', x - 1, y + 12, w + 2, 2);
      }
    }
  }
  if (kind === 2) rect('#516272', 62, 10, 4, 164);
  if (style >= 4) rect('rgba(17,34,56,.32)', 0, 0, 128, 192);
}

function createRoadsideAtlas(signTexts, includeCity, twoWay) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = twoWay ? 96 : 768;
  const rowCount = twoWay ? 1 : signTexts.length + (includeCity ? 1 : 0);
  const rowH = canvas.height / rowCount;
  const ctx = canvas.getContext('2d');
  if (!twoWay) signTexts.forEach(([t1, t2], i) => {
    ctx.save();
    ctx.translate(0, i * rowH);
    ctx.scale(1, rowH / 256);
    drawHighwayGantryCanvas(ctx, t1, t2);
    ctx.restore();
  });
  for (let i = 0; (includeCity || twoWay) && i < FACADE_COUNT; i++) {
    ctx.save();
    ctx.translate(i * 128, canvas.height - rowH);
    ctx.scale(1, rowH / (twoWay ? 192 : 384));
    drawFacade(ctx, i);
    ctx.restore();
  }
  if (includeCity) {
    ctx.save();
    ctx.translate(0, canvas.height - rowH / 2);
    paintTrees(ctx);
    ctx.fillStyle = '#283931';
    ctx.fillRect(0, 61, 14, 34);
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, rowCount, height: canvas.height };
}

// The tree gutter below the rock samples holds a baked contact mask.
// Keep the two triangles in the building batch, above the existing verge.
function buildingFootprint(x, width, z = 0) {
  const geo = new THREE.PlaneGeometry(width * 1.96, 20);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (1.5 + 11 * uv.getX(i)) / 1024, (2.5 + 31 * uv.getY(i)) / 768);
  }
  return geo.rotateX(-Math.PI / 2).translate(x, -0.065, z);
}

function stampBuildings(atlas, facades, footprint) {
  const canvas = atlas.image;
  const ctx = canvas.getContext('2d');
  const hasTrees = canvas.height === 768;
  const top = canvas.height - (hasTrees ? 192 : 96);
  if (facades) {
    ctx.drawImage(facades, 0, top);
    ctx.drawImage(facades, 512, top);
    ctx.fillStyle = 'rgba(10,29,52,.31)';
    ctx.fillRect(512, top, 512, 96);
  }
  if (hasTrees && footprint) ctx.drawImage(footprint, 0, canvas.height - 35);
  atlas.needsUpdate = true;
}

function cityBlock(width, floors, style, atlas) {
  const geo = new THREE.BoxGeometry(width, floors * 3.2, 10);
  if (!atlas) return geo;
  const { uv, normal } = geo.attributes;
  for (let i = 0; i < uv.count; i++) {
    const side = normal.getX(i) !== 0;
    const tile = style % 4 + (side ? 4 : 0);
    // Leave a gutter between atlas cells. Shorter blocks show fewer floors.
    const u = (tile + (6 + uv.getX(i) * 116) / 128) / FACADE_COUNT;
    const y = normal.getY(i) ? 6 : 6 + (1 - uv.getY(i)) * (floors * 16 + 6);
    uv.setXY(i, u, (1 - y / (atlas.rowCount === 1 ? 192 : 384)) / atlas.rowCount);
  }
  return geo;
}

function shadeCity(material, atlas, night) {
  material.alphaTest = 0.46;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.cityNight = night;
    shader.fragmentShader = 'uniform float cityNight;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      if (vMapUv.y < ${atlas.rowCount === 1 ? '0.0' : '0.125'}) {
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.12, 0.17, 0.29), cityNight);
      } else if (vMapUv.y < ${(1 / atlas.rowCount).toFixed(7)}) {
        vec3 facade = diffuseColor.rgb;
        float lamp = clamp((facade.r - facade.b) * 1.7, 0.0, 1.0);
        vec3 dark = facade * vec3(0.033, 0.052, 0.088) + lamp * vec3(0.137, 0.077, 0.034);
        vec3 day = mix(facade * 0.69, vec3(0.085, 0.136, 0.19), lamp);
        diffuseColor.rgb = mix(day, dark, cityNight);
      } else {
        // Overhead signs: half as bright at night
        diffuseColor.rgb *= mix(1.0, 0.5, cityNight);
      }`
    );
  };
  material.customProgramCacheKey = () => 'roadside-' + atlas.rowCount;
}

function createTrackRunoffTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Asphalt run-off base
  ctx.fillStyle = '#1e2430';
  ctx.fillRect(0, 0, 512, 512);

  // Fine asphalt grain
  for (let i = 0; i < 4000; i++) {
    const v = 24 + ((Math.random() * 16) | 0);
    ctx.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }

  // Green FIA Astroturf strip on inner side (0..130)
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 0, 130, 512);
  ctx.fillStyle = '#166534';
  for (let y = 0; y < 512; y += 32) {
    ctx.fillRect(0, y, 130, 16);
  }

  // White boundary line separating astroturf from painted asphalt apron
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(130, 0, 10, 512);

  // Iconic Turkish GP Red, White & Turquoise diagonal run-off stripes (140..512)
  ctx.save();
  ctx.beginPath();
  ctx.rect(140, 0, 372, 512);
  ctx.clip();
  const colors = ['#dc2626', '#1e2430', '#f8fafc', '#1e2430', '#0891b2', '#1e2430'];
  for (let k = -8; k < 16; k++) {
    ctx.fillStyle = colors[((k % colors.length) + colors.length) % colors.length];
    ctx.beginPath();
    const y0 = k * 48;
    ctx.moveTo(140, y0);
    ctx.lineTo(512, y0 + 96);
    ctx.lineTo(512, y0 + 124);
    ctx.lineTo(140, y0 + 28);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _reusableProfile = { c: 0, d1: 0, d2: 0 };

// Painted lines as thin strips have hard edges: without enough multisampling they stair-step,
// and far away, thinner than a pixel, they break up into dashes that flicker as the car moves.
// Each strip is widened to at least a pixel (plus half a pixel for the fade) and fades out over
// its last pixel on each side; a line narrower than a pixel keeps its brightness by fading
// instead (coverage = true width / drawn width), so it thins out evenly towards the horizon.
function softenLineEdges(material, linePixel, pool, beam) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLinePixel = linePixel;
    shader.uniforms.uPool = { value: pool };
    shader.uniforms.uBeam = { value: beam };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aRoadX;\nvarying vec2 vRoad;\nattribute float aLineSide;\nattribute float aLineHalfWidth;\nuniform float uLinePixel;\nvarying float vLineAcross;\nvarying float vLineCover;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vRoad = vec2(aRoadX, -position.z);
          vec4 lineView = modelViewMatrix * vec4( transformed, 1.0 );
          float pixelM = uLinePixel * max( - lineView.z, 0.05 );
          float drawnHalf = max( aLineHalfWidth, pixelM ) + 0.5 * pixelM;
          transformed.x += aLineSide * ( drawnHalf - aLineHalfWidth );
          vLineAcross = aLineSide;
          vLineCover = aLineHalfWidth / max( aLineHalfWidth, pixelM );
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vLineAcross;
        varying float vLineCover;
        varying vec2 vRoad;
        uniform sampler2D uPool;
        uniform vec3 uBeam;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Same footprint and fade as the two projected headlight pools.
        float lateral = vRoad.x - uBeam.x;
        float low = texture2D(uPool, vec2(0.5 + lateral / 17.0, (vRoad.y - 1.5) / 53.5)).a;
        float high = texture2D(uPool, vec2(0.5 + lateral / 20.0, (vRoad.y - 6.0) / 114.0)).a;
        totalEmissiveRadiance += vColor.rgb * (low * uBeam.y + high * uBeam.z) * 1.65;`)
      .replace(
        '#include <alphatest_fragment>',
        `diffuseColor.a *= clamp( ( 1.0 - abs( vLineAcross ) ) / max( fwidth( vLineAcross ), 1e-4 ), 0.0, 1.0 ) * vLineCover;
        #include <alphatest_fragment>`
      );
  };
}

export class HighwayWorld {
  constructor(scene, enhanced = false) {
    this.enhanced = enhanced;
    this.scene = scene;
    this.weatherKey = 'night';
    this.roadMode = 'highway';
    this.roadHalfWidth = ROAD_HALF_WIDTH;
    this.currentZone = 'highway';

    this.tunnelAmbientColor = new THREE.Color(0xffcb99);
    this.tunnelHemiColor = new THREE.Color(0xffb066);

    this.roadTexture = null;
    this.roadMat = null;
    this.groundMesh = null;
    this.scrollOffset = 0;
    this.worldDistM = 0;
    this.curvableGeometries = [];
    this.roadSamples = null;
    this._prevMaxCurveOffset = 0;

    this.sceneryItems = [];
    this.lampFixtures = [];
    this._sceneryDisposables = new Set();

    // Player headlights & high beam (Selektör): light pools on the road, see below
    this.headlightGroup = new THREE.Group();
    this.scene.add(this.headlightGroup);

    this.buildLights();
    this.buildRoad();
    this.buildRoadsideScenery();
    this.applyWeather('night');
  }

  // Intercity İstanbul Park Racing Circuit C2-Continuous Analytical Curve Evaluation
  // Uses true sustained corner curvature kappa(t) (and 4-apex harmonic in Turn 8)
  evalTrackProfile(s) {
    const lapIdx = Math.floor(s / TRACK_LAP_LENGTH);
    const u = s - lapIdx * TRACK_LAP_LENGTH;
    const { sec, t } = getTrackSectionAt(u);

    const k1 = sec.kappa || 0;
    const k2 = sec.kappaPulse || 0;
    let d2 = 0.0;
    let dTheta = 0.0;
    let dC = 0.0;

    if (k1 !== 0 || k2 !== 0) {
      const L = sec.len;
      const w1 = (Math.PI * 2.0) / L;
      const phi1 = w1 * t;
      const cos1 = Math.cos(phi1);
      const sin1 = Math.sin(phi1);
      d2 = 0.5 * k1 * (1.0 - cos1);
      dTheta = 0.5 * k1 * (t - sin1 / w1);
      dC = 0.5 * k1 * (0.5 * t * t - (1.0 - cos1) / (w1 * w1));

      if (k2 !== 0) {
        const nApex = sec.apexes || 4;
        const w2 = (Math.PI * 2.0 * nApex) / L;
        const phi2 = w2 * t;
        const cos2 = Math.cos(phi2);
        const sin2 = Math.sin(phi2);
        d2 += 0.5 * k2 * (1.0 - cos2);
        dTheta += 0.5 * k2 * (t - sin2 / w2);
        dC += 0.5 * k2 * (0.5 * t * t - (1.0 - cos2) / (w2 * w2));
      }
    }

    const d1Lap = sec.thetaStart + dTheta;
    const cLap = sec.cStart + sec.thetaStart * t + dC;

    _reusableProfile.d2 = d2;
    _reusableProfile.d1 = lapIdx * TRACK_LAP_TOTAL_THETA + d1Lap;
    _reusableProfile.c =
      lapIdx * TRACK_LAP_TOTAL_C +
      TRACK_LAP_TOTAL_THETA * TRACK_LAP_LENGTH * (lapIdx * (lapIdx - 1) * 0.5) +
      lapIdx * TRACK_LAP_TOTAL_THETA * u +
      cLap;
    return _reusableProfile;
  }

  evalTrackCenterX(s) {
    return this.evalTrackProfile(s).c;
  }

  evalTrackDeriv1(s) {
    return this.evalTrackProfile(s).d1;
  }

  evalTrackDeriv2(s) {
    return this.evalTrackProfile(s).d2;
  }

  // Intercity İstanbul Park 3D Elevation Profile Y(s) and Slope Y'(s)
  evalTrackElevation(s) {
    const u = ((s % TRACK_LAP_LENGTH) + TRACK_LAP_LENGTH) % TRACK_LAP_LENGTH;
    for (let i = 0; i < TRACK_ELEV_POINTS.length - 1; i++) {
      const p0 = TRACK_ELEV_POINTS[i];
      const p1 = TRACK_ELEV_POINTS[i + 1];
      if (u >= p0.s && u <= p1.s) {
        const L = p1.s - p0.s;
        const t = u - p0.s;
        const dy = p1.y - p0.y;
        return p0.y + dy * (t / L - Math.sin((Math.PI * 2.0 * t) / L) / (Math.PI * 2.0));
      }
    }
    return 0.0;
  }

  evalTrackElevDeriv1(s) {
    const u = ((s % TRACK_LAP_LENGTH) + TRACK_LAP_LENGTH) % TRACK_LAP_LENGTH;
    for (let i = 0; i < TRACK_ELEV_POINTS.length - 1; i++) {
      const p0 = TRACK_ELEV_POINTS[i];
      const p1 = TRACK_ELEV_POINTS[i + 1];
      if (u >= p0.s && u <= p1.s) {
        const L = p1.s - p0.s;
        const t = u - p0.s;
        const dy = p1.y - p0.y;
        return (dy / L) * (1.0 - Math.cos((Math.PI * 2.0 * t) / L));
      }
    }
    return 0.0;
  }

  getElevationOffsetAtZ(z) {
    if (this.roadMode !== 'track') return 0.0;
    const s0 = this.worldDistM;
    const y0 = this.evalTrackElevation(s0);
    const dy0 = this.evalTrackElevDeriv1(s0);
    return this.evalTrackElevation(s0 - z) - y0 + z * dy0;
  }

  getElevationSlopeAtZ(z) {
    if (this.roadMode !== 'track') return 0.0;
    const s0 = this.worldDistM;
    const dy0 = this.evalTrackElevDeriv1(s0);
    return -this.evalTrackElevDeriv1(s0 - z) + dy0;
  }

  getElevationPitchAtZ(z) {
    if (this.roadMode !== 'track') return 0.0;
    return Math.atan(-this.getElevationSlopeAtZ(z));
  }

  getTrackSectionAt(s) {
    return getTrackSectionAt(s);
  }

  // Sparse Highway Curve Profile:
  // Each 1500 m profile segment (before coastal remapping) consists of:
  // - 1050m of 100% DEAD-STRAIGHT highway (zero curvature, zero slope change)
  // - 450m of a smooth C2-continuous sweeping turn (alternating right on even segments, left on odd segments)
  evalRoadProfile(s) {
    if (this.roadMode === 'track') return this.evalTrackProfile(s);
    if (this.roadMode === 'highway') s = coastalProfileDistance(s);
    const segLen = 1500.0;
    const straightLen = 1050.0;
    const curveLen = 450.0; // segLen - straightLen
    const amp = 85.0; // lateral displacement across the 450m curve

    const segIdx = Math.floor(s / segLen);
    const u = s - segIdx * segLen; // 0 .. 1500
    const isEven = (segIdx & 1) === 0;
    const baseC = isEven ? 0.0 : amp;
    const dir = isEven ? 1.0 : -1.0;

    // On the 1050m straightaway: road is 100% straight!
    if (u <= straightLen) {
      _reusableProfile.c = baseC;
      _reusableProfile.d1 = 0.0;
      _reusableProfile.d2 = 0.0;
      return _reusableProfile;
    }

    // Inside the 450m smooth curve zone:
    const t = u - straightLen; // 0 .. curveLen
    const omega = (Math.PI * 2.0) / curveLen;
    const wt = omega * t;

    _reusableProfile.c = baseC + dir * amp * (t / curveLen - Math.sin(wt) / (Math.PI * 2.0));
    _reusableProfile.d1 = dir * (amp / curveLen) * (1.0 - Math.cos(wt));
    _reusableProfile.d2 = dir * ((amp * omega) / curveLen) * Math.sin(wt);
    return _reusableProfile;
  }

  evalRoadCenterX(s) {
    if (this.roadMode === 'track') return this.evalTrackCenterX(s);
    if (this.roadMode === 'highway') s = coastalProfileDistance(s);
    const segLen = 1500.0;
    const straightLen = 1050.0;
    const curveLen = 450.0;
    const amp = 85.0;

    const segIdx = Math.floor(s / segLen);
    const u = s - segIdx * segLen;
    const isEven = (segIdx & 1) === 0;
    const baseC = isEven ? 0.0 : amp;

    if (u <= straightLen) return baseC;

    const dir = isEven ? 1.0 : -1.0;
    const t = u - straightLen;
    const omega = (Math.PI * 2.0) / curveLen;
    const wt = omega * t;
    return baseC + dir * amp * (t / curveLen - Math.sin(wt) / (Math.PI * 2.0));
  }

  evalRoadDeriv1(s) {
    if (this.roadMode === 'track') return this.evalTrackDeriv1(s);
    if (this.roadMode === 'highway') s = coastalProfileDistance(s);
    const segLen = 1500.0;
    const straightLen = 1050.0;
    const curveLen = 450.0;
    const amp = 85.0;

    const segIdx = Math.floor(s / segLen);
    const u = s - segIdx * segLen;

    if (u <= straightLen) return 0.0;

    const dir = (segIdx & 1) === 0 ? 1.0 : -1.0;
    const t = u - straightLen;
    const omega = (Math.PI * 2.0) / curveLen;
    const wt = omega * t;
    return dir * (amp / curveLen) * (1.0 - Math.cos(wt));
  }

  evalRoadDeriv2(s) {
    if (this.roadMode === 'track') return this.evalTrackDeriv2(s);
    if (this.roadMode === 'highway') s = coastalProfileDistance(s);
    const segLen = 1500.0;
    const straightLen = 1050.0;
    const curveLen = 450.0;
    const amp = 85.0;

    const segIdx = Math.floor(s / segLen);
    const u = s - segIdx * segLen;

    if (u <= straightLen) return 0.0;

    const dir = (segIdx & 1) === 0 ? 1.0 : -1.0;
    const t = u - straightLen;
    const omega = (Math.PI * 2.0) / curveLen;
    const wt = omega * t;
    return dir * ((amp * omega) / curveLen) * Math.sin(wt);
  }

  // Lateral X offset of the highway centerline at scene coordinate z (z=0 is player, z<0 is ahead)
  getCurveOffsetAtZ(z) {
    const s0 = this.worldDistM;
    const c0 = this.evalRoadCenterX(s0);
    const d0 = this.evalRoadDeriv1(s0);
    return this.evalRoadCenterX(s0 - z) - c0 + z * d0;
  }

  // Derivative d(DeltaX)/dz at scene coordinate z
  getCurveSlopeAtZ(z) {
    const s0 = this.worldDistM;
    const d0 = this.evalRoadDeriv1(s0);
    return -this.evalRoadDeriv1(s0 - z) + d0;
  }

  // Yaw rotation (rotation.y in radians) of the highway at scene coordinate z
  getCurveYawAtZ(z) {
    return Math.atan(this.getCurveSlopeAtZ(z));
  }

  // Instantaneous highway curvature kappa (1/m) right at the player's position (z = 0)
  // Positive kappa = road curves to the right (+X ahead); Negative kappa = road curves to the left (-X ahead)
  getCurrentCurvature() {
    return this.evalRoadDeriv2(this.worldDistM);
  }

  registerCurvableGeometry(geo) {
    const pos = geo.attributes.position;
    const count = pos.count;
    const baseX = new Float32Array(count);
    const baseY = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      baseX[i] = pos.getX(i);
      baseY[i] = pos.getY(i);
    }
    this.roadSamples = null;
    const item = { geo, baseX, baseY, originalX: baseX.slice() };
    this.curvableGeometries.push(item);
    return item;
  }

  // Z never changes during deformation. Resolve shared cross-sections once per
  // layout, including seams where different meshes have exactly the same Z.
  indexRoadSamples() {
    const slots = new Map();
    for (const item of this.curvableGeometries) {
      const pos = item.geo.attributes.position;
      item.samples = new Uint32Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i);
        if (!slots.has(z)) slots.set(z, slots.size);
        item.samples[i] = slots.get(z);
      }
    }
    this.roadSamples = {
      z: Float64Array.from(slots.keys()),
      x: new Float64Array(slots.size),
      y: new Float64Array(slots.size),
    };
  }

  buildLights() {
    this.ambientLight = new THREE.AmbientLight(0x9bb4e8, 1.25);
    this.scene.add(this.ambientLight);

    // HemisphereLight ensures road surface, barriers & cars are well-lit from above and below
    this.hemiLight = new THREE.HemisphereLight(0xa5c4ff, 0x2a364f, 0.95);
    this.hemiLight.position.set(0, 50, 0);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xa5c4ff, 1.1);
    this.dirLight.position.set(-20, 55, -40);
    this.scene.add(this.dirLight);

    // What car paint, glass and chrome reflect: one environment per weather (and one for the
    // tunnel), painted to match that weather's sky, horizon and road (see createEnvironmentTexture)
    this.environments = {};
    for (const preset of Object.values(WEATHER_PRESETS)) {
      this.environments[preset.key] = createEnvironmentTexture(preset, this.enhanced);
    }
    this.environments.tunnel = createEnvironmentTexture(TUNNEL_ENVIRONMENT);
    this.environmentKey = 'night';
    this.scene.environment = this.environments.night;
    this.nightLevel = 1;
    this.scene.environmentIntensity = 0.85;

    // The headlights are not real lights (a light source is computed for every pixel of every
    // lit material on screen): the road ahead gets their light from the pools below
    // The visible pool of light on the road ahead: low beam, and the longer reach of the
    // high beam. Laid on the road and bent with it like the asphalt (curvable geometry);
    // the group carries it sideways with the player's car.
    const poolTex = createHeadlightPoolTexture();
    const makePool = (width, nearZ, farZ, y) => {
      const geo = new THREE.PlaneGeometry(width, farZ - nearZ, 1, 16);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, y, -(nearZ + farZ) / 2);
      this.registerCurvableGeometry(geo);
      const mat = new THREE.MeshBasicMaterial({
        map: poolTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 1;
      mesh.frustumCulled = false;
      this.headlightGroup.add(mesh);
      return mesh;
    };
    this.lowBeamPool = makePool(17, 1.5, 55, 0.02);
    this.highBeamPool = makePool(20, 6, 120, 0.025);
    this.headlightPoolStrength = 0.6;
  }

  drawTrackMarkings(ctx) {
    // 1. High-grip FIA Grade 1 Tilke racing asphalt base
    ctx.fillStyle = '#1b1f2a';
    ctx.fillRect(0, 0, 1024, 1024);

    // Subtle longitudinal asphalt paver seams
    ctx.fillStyle = 'rgba(12, 15, 22, 0.35)';
    ctx.fillRect(340, 0, 3, 1024);
    ctx.fillRect(512, 0, 3, 1024);
    ctx.fillRect(684, 0, 3, 1024);

    // 2. Mineral aggregate micro-texture & off-line tire rubber marbles
    for (let i = 0; i < 22000; i++) {
      const x = Math.random() * 1024;
      const y = Math.random() * 1024;
      const v = 20 + Math.floor(Math.random() * 20);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
      ctx.fillRect(x, y, 2, 3);
    }
    // Dark tire marbles near outer edges of the track
    ctx.fillStyle = '#0c0e14';
    for (let i = 0; i < 1600; i++) {
      const side = i % 2 === 0;
      const x = side ? 95 + Math.random() * 110 : 819 + Math.random() * 110;
      const y = Math.random() * 1024;
      ctx.fillRect(x, y, 3, 4);
    }

    // 3. Heavy rubbered-in racing groove (ideal racing line sheen)
    const gradCenter = ctx.createLinearGradient(230, 0, 794, 0);
    gradCenter.addColorStop(0.0, 'rgba(10, 12, 18, 0)');
    gradCenter.addColorStop(0.22, 'rgba(9, 11, 16, 0.42)');
    gradCenter.addColorStop(0.5, 'rgba(14, 17, 24, 0.25)');
    gradCenter.addColorStop(0.78, 'rgba(9, 11, 16, 0.42)');
    gradCenter.addColorStop(1.0, 'rgba(10, 12, 18, 0)');
    ctx.fillStyle = gradCenter;
    ctx.fillRect(230, 0, 564, 1024);

    // 4. Outer FIA Green Astroturf Verge (0..22 and 1002..1024)
    ctx.fillStyle = '#15803d';
    ctx.fillRect(0, 0, 22, 1024);
    ctx.fillRect(1002, 0, 22, 1024);

    // 5. Red & White FIA Serrated Vibrating Kerbs (Kerbler: 22..78 and 946..1002)
    const curbStartL = 22;
    const curbW = 56;
    const curbStartR = 1024 - curbStartL - curbW;
    for (let y = 0; y < 1024; y += 64) {
      const isRed = (y / 64) % 2 === 0;
      const mainCol = isRed ? '#dc2626' : '#f8fafc';
      const bevelCol = isRed ? '#ef4444' : '#ffffff';
      const shadeCol = isRed ? '#991b1b' : '#cbd5e1';

      // Left Kerb Stone + 3D bevel highlight & rumble groove
      ctx.fillStyle = mainCol;
      ctx.fillRect(curbStartL, y, curbW, 64);
      ctx.fillStyle = bevelCol;
      ctx.fillRect(curbStartL + curbW - 14, y, 10, 60);
      ctx.fillStyle = shadeCol;
      ctx.fillRect(curbStartL, y, 10, 60);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(curbStartL, y + 59, curbW, 5);

      // Right Kerb Stone + 3D bevel highlight & rumble groove
      ctx.fillStyle = mainCol;
      ctx.fillRect(curbStartR, y, curbW, 64);
      ctx.fillStyle = bevelCol;
      ctx.fillRect(curbStartR + 4, y, 10, 60);
      ctx.fillStyle = shadeCol;
      ctx.fillRect(curbStartR + curbW - 10, y, 10, 60);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(curbStartR, y + 59, curbW, 5);
    }

    // Yellow/Red FIA Sausage Kerb ridge along outer kerb boundary
    for (let y = 0; y < 1024; y += 128) {
      ctx.fillStyle = (y / 128) % 2 === 0 ? '#facc15' : '#dc2626';
      ctx.fillRect(curbStartL - 4, y + 8, 8, 112);
      ctx.fillRect(curbStartR + curbW - 4, y + 8, 8, 112);
    }

    // 6. Crisp Solid White FIA Track Limit Boundary Lines (inside kerbs)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(curbStartL + curbW, 0, 14, 1024); // Left white line
    ctx.fillRect(curbStartR - 14, 0, 14, 1024); // Right white line
  }

  // Asphalt, edge lines and lane markings for the current layout, drawn across the whole road plane
  // (ROAD_HALF_WIDTH * 2 + 1.6 m wide for either layout: the plane is scaled, see setRoadLayout)
  drawRoadMarkings(ctx, mode) {
    if (mode === 'track') {
      this.drawTrackMarkings(ctx);
      return;
    }

    if (this.bakedRoad) ctx.drawImage(this.bakedRoad, 0, 0);
    else drawAsphalt(ctx);
    const centers = mode === 'twoway' ? [-1.8, 1.8] : LANE_CENTERS;
    drawWheelPaths(ctx, ROAD_HALF_WIDTHS[mode] + 0.8, centers);

    if (mode === 'twoway') {
      // Plane is 2 * 4.6 + 1.6 = 10.8 m wide: px per metre
      const half = ROAD_HALF_WIDTHS.twoway + 0.8;
      const px = (x) => ((x + half) / (half * 2)) * 1024;
      // Gravel shoulder strips beyond the asphalt edge
      ctx.fillStyle = '#3b3a36';
      ctx.fillRect(0, 0, px(-ROAD_HALF_WIDTHS.twoway), 1024);
      ctx.fillRect(px(ROAD_HALF_WIDTHS.twoway), 0, 1024, 1024);
    }
    // Highway and two-way markings are separate strips (buildLaneMarkings).
  }

  // Swap only the image, keeping the texture, UVs and any in-progress sky fade.
  // The original canvas can be collected; reuse the decoded image after a mode change.
  installHorizon(image) {
    this.bakedHorizon = image;
    if (!this.horizon) return;
    const map = this.horizon.material.map;
    if (image.isCompressedTexture) {
      if (map === image) return;
      image.wrapS = THREE.RepeatWrapping;
      image.colorSpace = THREE.SRGBColorSpace;
      image.needsUpdate = true;
      this.horizon.material.map = image;
      this._sceneryDisposables.add(image);
      this._sceneryDisposables.delete(map);
      map.dispose();
      return;
    }
    map.image = image;
    map.needsUpdate = true;
  }

  // Reuse all existing GPU textures. Only the road and tree strip are needed
  // again on a layout change. The circuit has its own kerbs and painted surface.
  installSurfaces({ road, barrier, trees, facades, fittings, footprint }) {
    this.bakedFacades = facades;
    this.bakedFootprint = footprint;
    if (fittings) replacePixels(fittingsMap(), fittings);
    if (this.buildingAtlas) stampBuildings(this.buildingAtlas, facades, footprint);
    this.bakedRoad = road;
    this.bakedTrees = trees;
    if (road && this.roadMode !== 'track') {
      this.drawRoadMarkings(this.roadTexture.image.getContext('2d'), this.roadMode);
      this.roadTexture.needsUpdate = true;
    }
    if (barrier) replacePixels(this.barrierMap, barrier);
    if (trees && this.treeAtlas) {
      const canvas = this.treeAtlas.image;
      stampTrees(canvas.getContext('2d'), trees, canvas.height - 96);
      this.treeAtlas.needsUpdate = true;
    }
  }

  createRoadCanvasTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    // The asphalt grain repeats every 256 rows. Only the circuit needs
    // the full 20 m tile for its kerbs and painted markings.
    this.asphaltRepeats = this.roadMode === 'track' ? 1 : 4;
    canvas.height = 1024 / this.asphaltRepeats;
    this.drawRoadMarkings(canvas.getContext('2d'), this.roadMode);

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1, 22 * this.asphaltRepeats);
    texture.anisotropy = 16; // the most phones offer: the asphalt stays sharper far ahead
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  // The painted lines are strips of their own over the asphalt instead of pixels in its texture.
  // In the texture a 20 cm line is a dozen pixels across a 1024-pixel road, and far away the GPU
  // reads the texture's shrunken copies (mipmaps), where the line is averaged with the asphalt
  // into grey: the lane lines faded out into a blur ~150 m ahead. A strip keeps its edges as
  // geometry, so the line stays white to the horizon; only its dashes run together far away.
  buildLaneMarkings(roadLength, zSegments) {
    this.laneLineLength = roadLength;
    this.laneLineSegments = zSegments;
    const canvas = document.createElement('canvas');
    canvas.width = 16; // leave room for chips across the paint
    canvas.height = 1024;
    this.dashTexture = new THREE.CanvasTexture(canvas);
    this.dashTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.dashTexture.wrapT = THREE.RepeatWrapping;
    this.dashTexture.repeat.set(1, 22); // as the asphalt: one tile every 20 m
    this.dashTexture.anisotropy = 16;
    this.dashTexture.colorSpace = THREE.SRGBColorSpace;
    this.solidTexture = this.dashTexture.clone();
    this.solidTexture.source = new THREE.Source(canvas.cloneNode());
    paintStripe(this.solidTexture, [[0, 1024]]);
    const lineMaterial = (map) =>
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map,
        emissiveMap: map,
        emissive: 0xffc98c, // lit by the street lamps like the asphalt (setLampGlow)
        emissiveIntensity: 0,
        roughness: 0.5,
        metalness: 0,
        transparent: true, // soft edges (softenLineEdges)
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
    // Metres one pixel spans per metre of depth, for whichever camera draws the lines (the
    // mirror's included); set just before each draw
    const viewport = new THREE.Vector4();
    const linePixel = { value: 0.001 };
    this.laneLineMats = [lineMaterial(this.solidTexture), lineMaterial(this.dashTexture)];
    this.lineBeam = new THREE.Vector3();
    this.laneLineMats.forEach((mat) => softenLineEdges(mat, linePixel, this.lowBeamPool.material.map, this.lineBeam));
    this.laneLineMeshes = this.laneLineMats.map((mat) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        const target = renderer.getRenderTarget();
        const heightPx = target ? target.height : renderer.getCurrentViewport(viewport).w;
        if (camera.isPerspectiveCamera) {
          linePixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / (camera.zoom * Math.max(1, heightPx));
        }
      };
      mesh.frustumCulled = false; // bent every frame like the road
      this.scene.add(mesh);
      return mesh;
    });
    this.laneLineCurvables = [];
    this.setLaneMarkings(this.roadMode);
  }

  // Strips and dash pattern of a layout (none on the track: its lines are in its texture)
  setLaneMarkings(mode) {
    if (!this.laneLineMeshes) return;
    const layout = LANE_LINES[mode];
    this.roadSamples = null;
    this.curvableGeometries = this.curvableGeometries.filter((item) => !this.laneLineCurvables.includes(item));
    this.laneLineCurvables = [];
    const [solidMesh, dashedMesh] = this.laneLineMeshes;
    solidMesh.visible = dashedMesh.visible = Boolean(layout);
    if (!layout) return;

    paintStripe(this.dashTexture, layout.dashes);

    const color = new THREE.Color();
    const strips = (lines) => {
      const parts = lines.map(({ x, w, hex }) => {
        const geo = new THREE.PlaneGeometry(w, this.laneLineLength, 1, this.laneLineSegments);
        // Which side of the line each vertex is on and the line's half width (softenLineEdges)
        const count = geo.attributes.position.count;
        const side = new Float32Array(count);
        for (let i = 0; i < count; i++) side[i] = Math.sign(geo.attributes.position.getX(i));
        geo.setAttribute('aLineSide', new THREE.BufferAttribute(side, 1));
        geo.setAttribute('aLineHalfWidth', new THREE.BufferAttribute(new Float32Array(count).fill(w / 2), 1));
        geo.rotateX(-Math.PI / 2);
        geo.translate(x, 0.01, -140); // as the road plane, so the dashes' v matches the asphalt's
        // Pre-bend lateral coordinate, matching the curved headlight meshes.
        geo.setAttribute('aRoadX', new THREE.BufferAttribute(new Float32Array(count).fill(x), 1));
        color.setHex(hex);
        const colors = new Float32Array(geo.attributes.position.count * 3);
        for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        return geo;
      });
      const merged = mergeGeometries(parts);
      parts.forEach((g) => g.dispose());
      return merged;
    };
    [layout.solid, layout.dashed].forEach((lines, i) => {
      const mesh = this.laneLineMeshes[i];
      mesh.geometry.dispose();
      mesh.geometry = strips(lines);
      this.laneLineCurvables.push(this.registerCurvableGeometry(mesh.geometry));
    });
  }

  // How brightly the street lamps light the road surface and its painted lines
  setLampGlow(intensity) {
    if (this.roadMat) this.roadMat.emissiveIntensity = intensity;
    this.laneLineMats?.forEach((mat) => (mat.emissiveIntensity = intensity));
  }

  buildRoad() {
    this.roadTexture = this.createRoadCanvasTexture();

    const roadLength = 440;
    const zSegments = 110;

    // Subdivided Highway Surface so it bends smoothly along 3D curves
    const roadGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 + 1.6, roadLength, 1, zSegments);
    roadGeo.rotateX(-Math.PI / 2);
    roadGeo.translate(0, 0, -140);
    this.roadCurvable = this.registerCurvableGeometry(roadGeo);

    // The street lamps' light on the asphalt is one even glow over the whole road (emissive,
    // following the asphalt texture), not a pool under each lamp: separate pools flashed past
    // three times a second at speed. How bright it is follows the weather (preset.lampPool).
    this.roadMat = new THREE.MeshStandardMaterial({
      map: this.roadTexture,
      roughnessMap: pavementMask(roadLength),
      emissive: 0xffc98c,
      emissiveIntensity: 0,
      roughness: 0.38,
      metalness: 0.25,
    });

    this.roadMat.onBeforeCompile = this.enhanced ? shader => shadePavement(shader, true) : shadePavement;
    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    this.roadMesh = roadMesh;
    this.scene.add(roadMesh);
    this.buildLaneMarkings(roadLength, zSegments);

    // Outer Ground Plane (Dark terrain alongside highway, lush turf in track mode)
    const groundGeo = new THREE.PlaneGeometry(360, roadLength, 1, 55);
    groundGeo.rotateX(-Math.PI / 2);
    groundGeo.translate(0, -0.05, -140);
    this.registerCurvableGeometry(groundGeo);

    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x090d14,
      roughness: 0.95,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundMesh = groundMesh;
    this.scene.add(groundMesh);

    // Concrete Jersey Barriers on Left & Right Highway Edges (Subdivided along Z to follow curves)
    this.barrierMap = barrierConcrete(roadLength);
    const barrierMat = new THREE.MeshStandardMaterial({
      map: this.barrierMap,
      roughness: 0.75,
      metalness: 0.15,
    });

    const leftBarrierGeo = new THREE.BoxGeometry(0.65, 0.95, roadLength, 1, 1, zSegments);
    leftBarrierGeo.translate(-ROAD_HALF_WIDTH - 0.55, 0.47, -140);
    const rightBarrierGeo = new THREE.BoxGeometry(0.65, 0.95, roadLength, 1, 1, zSegments);
    rightBarrierGeo.translate(ROAD_HALF_WIDTH + 0.55, 0.47, -140);
    const barriersGeo = mergeGeometries([leftBarrierGeo, rightBarrierGeo]);
    // Both walls use the same longitudinal direction, including the top caps.
    const { position, uv, normal } = barriersGeo.attributes;
    for (let i = 0; i < position.count; i++) {
      const u = (roadLength / 2 - 140 - position.getZ(i)) / roadLength;
      const v = normal.getY(i) > 0 ? 0.96 : (position.getY(i) + 0.005) / 0.95;
      uv.setXY(i, u, v);
    }
    leftBarrierGeo.dispose();
    rightBarrierGeo.dispose();
    const barriersMesh = new THREE.Mesh(barriersGeo, barrierMat);
    barriersMesh.layers.set(MIRROR_SKIP_LAYER); // roadside: not in the rear-view mirror
    this.scene.add(barriersMesh);
    this.barriers = [
      { mesh: barriersMesh, curvable: this.registerCurvableGeometry(barriersGeo) },
    ];
  }

  updateGroundAndTrackColors() {
    const isTrack = this.roadMode === 'track';
    const w = this.weatherKey;
    if (this.groundMesh) {
      if (!isTrack) {
        this.groundMesh.material.color.setHex(0x090d14);
      } else if (w === 'day') {
        this.groundMesh.material.color.setHex(0x1f4d23);
      } else if (w === 'sunset') {
        this.groundMesh.material.color.setHex(0x233b1d);
      } else {
        this.groundMesh.material.color.setHex(0x0f2414);
      }
    }
    if (this.trackHillMat) {
      this.trackHillMat.color.setHex(w === 'day' ? 0x19421e : w === 'sunset' ? 0x1c3219 : 0x0b1c10);
    }
    if (this.trackTreeMat) {
      this.trackTreeMat.color.setHex(w === 'day' ? 0x0f2e15 : w === 'sunset' ? 0x122411 : 0x07130a);
    }
  }

  // Switches between the motorway, two-way road, and İstanbul Park track: redraws the markings,
  // scales the road surface, hides motorway Jersey barriers on the circuit, and rebuilds roadside scenery.
  setRoadLayout(mode) {
    if (!ROAD_MODES.includes(mode) || mode === this.roadMode) return;
    this.roadMode = mode;
    this.roadHalfWidth = ROAD_HALF_WIDTHS[mode];
    this.roadMat.roughnessMap.dispose();
    this.roadMat.roughnessMap = pavementMask(this.roadCurvable.geo.parameters.height, mode);

    // WebGL texture storage cannot be resized in place.
    this.roadTexture.dispose();
    this.roadTexture = this.createRoadCanvasTexture();
    this.roadMat.map = this.roadTexture;
    this.setLaneMarkings(mode);

    const widthScale = (this.roadHalfWidth + 0.8) / (ROAD_HALF_WIDTH + 0.8);
    const road = this.roadCurvable;
    for (let i = 0; i < road.baseX.length; i++) road.baseX[i] = road.originalX[i] * widthScale;
    for (const b of this.barriers) {
      const shiftMag = this.roadHalfWidth - ROAD_HALF_WIDTH;
      for (let i = 0; i < b.curvable.baseX.length; i++) {
        const orig = b.curvable.originalX[i];
        b.curvable.baseX[i] = orig + Math.sign(orig) * shiftMag;
      }
      b.mesh.scale.y = mode === 'twoway' ? 0.75 : 1; // a lower roadside barrier
      // Hide concrete motorway barriers on the race track so run-off areas, kerbs & gravel traps are open!
      b.mesh.visible = mode !== 'track';
    }

    // Reset Y deformation when switching modes and force vertex buffer upload
    for (let j = 0; j < this.curvableGeometries.length; j++) {
      const item = this.curvableGeometries[j];
      const arr = item.geo.attributes.position.array;
      const baseY = item.baseY;
      for (let i = 0; i < item.geo.attributes.position.count; i++) {
        arr[i * 3 + 1] = baseY[i];
      }
      item.geo.attributes.position.needsUpdate = true;
    }
    this._prevMaxCurveOffset = 1;

    // Rebuild the roadside segments where the current ones are
    const zs = this.sceneryItems.map((seg) => seg.position.z);
    for (const seg of this.sceneryItems) this.scene.remove(seg);
    if (this.horizon) {
      this.scene.remove(this.horizon, this.suspensionBridge);
      this.horizon = this.suspensionBridge = null;
    }
    for (const d of this._sceneryDisposables) d.dispose();
    this._sceneryDisposables.clear();
    this.sceneryItems = [];
    this.lampFixtures = [];
    this.buildRoadsideScenery();
    this.sceneryItems.forEach((seg, i) => (seg.position.z = zs[i] ?? seg.position.z));
    this.applyWeather(this.weatherKey); // lamp & terrain colours for the new fixtures
  }

  buildRoadsideScenery() {
    const keep = (...items) => {
      for (const item of items) if (item) this._sceneryDisposables.add(item);
      return items[0];
    };
    const half = this.roadHalfWidth;
    const twoWay = this.roadMode === 'twoway';
    // Matte grey: a shinier metal mirrors the sky and shows the poles bright blue by day
    const poleMat = keep(new THREE.MeshStandardMaterial({
      color: 0x4a4f55,
      roughness: 0.7,
      metalness: 0.3,
    }));

    // Opaque, prelit fittings share a batch. No alpha tests on poles or fans.
    const fittings = this.fittingMaterial = keep(new THREE.MeshBasicMaterial({ map: fittingsMap() }));

    const lampGlowMat = keep(new THREE.MeshBasicMaterial({
      color: 0xffd27d,
    }));
    this.lampFixtures.push(lampGlowMat);

    // The barrier reflectors' red and white, dimmed: still a guide line, not a row of lights
    const reflectorMat = keep(new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x707070 }));

    // Create 18 repeating roadside segments spanning Z from +40 to -320 (spacing = 20m)
    const numSegments = 18;
    const landscapes = [];
    const spacing = 20;

    const signTexts = [
      ['İSTANBUL MERKEZ  12 KM', '15 TEMMUZ ŞEHİTLER KÖPRÜSÜ  •  AVRASYA TÜNELİ'],
      ['ANKARA / KOCAELİ', 'SOL ŞERİT SÜREKLİ İŞGAL EDİLEMEZ'],
      ['FSM KÖPRÜSÜ  •  LEVENT', 'HIZ SINIRI 120 KM/S  •  RADAR KONTROL'],
    ];
    const includeCity = this.roadMode === 'highway';
    const gantryAtlas = createRoadsideAtlas(signTexts, includeCity, twoWay);
    keep(gantryAtlas.tex);
    this.buildingAtlas = includeCity || twoWay ? gantryAtlas.tex : null;
    if (this.buildingAtlas && (this.bakedFacades || this.bakedFootprint)) {
      stampBuildings(this.buildingAtlas, this.bakedFacades, this.bakedFootprint);
    }
    this.treeAtlas = includeCity ? gantryAtlas.tex : null;
    if (this.treeAtlas && this.bakedTrees) {
      stampTrees(this.treeAtlas.image.getContext('2d'), this.bakedTrees, gantryAtlas.height - 96);
    }
    const gantrySignMat = keep(new THREE.MeshBasicMaterial({ map: gantryAtlas.tex }));

    this.cityNight = { value: this.nightLevel };
    // Two-way roads only need the compact facade strip.
    if (includeCity || twoWay) shadeCity(gantrySignMat, gantryAtlas, this.cityNight);
    if (includeCity) {
      this.horizon = createHorizon(keep, this.enhanced, this.bakedHorizon);
      this.suspensionBridge = createSuspensionBridge(half, keep);
      for (const mesh of [this.horizon, this.suspensionBridge]) {
        mesh.layers.set(MIRROR_SKIP_LAYER);
        this.scene.add(mesh);
      }
      this.suspensionBridge.visible = false;
    }
    const buildingMat = includeCity || twoWay ? gantrySignMat : keep(new THREE.MeshStandardMaterial({
      color: 0x0d1320, roughness: 0.85,
    }));

    // Shared tunnel materials
    const tunnelTileTex = keep(createTunnelTileTexture());
    const tunnelWallMat = keep(new THREE.MeshStandardMaterial({
      map: tunnelTileTex,
      roughness: 0.45,
      metalness: 0.15,
      side: THREE.DoubleSide,
    }));
    const tunnelCeilingMat = keep(new THREE.MeshStandardMaterial({
      color: 0x1e2633,
      roughness: 0.85,
      metalness: 0.1,
      side: THREE.DoubleSide,
    }));
    const tunnelLightMat = keep(new THREE.MeshBasicMaterial({
      color: 0xffea92, // warm sodium yellow-amber
    }));
    const tunnelPortalTex = keep(createTunnelSignTexture());
    const tunnelPortalSignMat = keep(new THREE.MeshBasicMaterial({
      map: tunnelPortalTex,
    }));
    const tunnelFrameMat = this.portalMaterial = keep(new THREE.MeshBasicMaterial({ map: fittingsMap() }));

    // Shared bridge materials
    const bridgeCableMat = keep(new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.3,
      metalness: 0.85,
    }));
    const bridgeWaterMat = keep(new THREE.MeshStandardMaterial({
      color: 0x051329,
      roughness: 0.12,
      metalness: 0.94,
    }));
    const bridgeNeonRedMat = keep(new THREE.MeshBasicMaterial({
      color: 0xf43f5e, // Turkish flag glowing red neon
    }));
    const bridgeSignTex = keep(createBridgeSignTexture());
    const bridgeSignMat = keep(new THREE.MeshBasicMaterial({
      map: bridgeSignTex,
    }));
    const bridgePylonMat = keep(new THREE.MeshStandardMaterial({
      color: 0xcfd8dc,
      roughness: 0.5,
      metalness: 0.35,
    }));

    // Shared track materials (Intercity İstanbul Park Grand Prix Circuit)
    const trackArmcoMat = keep(new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.35,
      metalness: 0.8,
    }));
    const trackMarshalOrangeMat = keep(new THREE.MeshStandardMaterial({
      color: 0xf97316,
      roughness: 0.5,
      metalness: 0.3,
    }));
    const trackCatchFenceMat = keep(new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.5,
      metalness: 0.7,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
    }));
    const trackRunoffTex = keep(createTrackRunoffTexture());
    trackRunoffTex.repeat.set(1, 2);
    const trackRunoffMat = keep(new THREE.MeshStandardMaterial({
      map: trackRunoffTex,
      roughness: 0.65,
      metalness: 0.1,
    }));
    const trackGravelMat = keep(new THREE.MeshStandardMaterial({
      color: 0xc2a878,
      roughness: 0.96,
      metalness: 0.02,
    }));
    const trackHillMat = keep(new THREE.MeshStandardMaterial({
      color: 0x19421e,
      roughness: 0.95,
    }));
    const trackTreeMat = keep(new THREE.MeshStandardMaterial({
      color: 0x0f2e15,
      roughness: 0.9,
    }));
    this.trackHillMat = trackHillMat;
    this.trackTreeMat = trackTreeMat;

    const trackFinishTex = keep(createTrackFinishLineTexture());
    const trackFinishLineMat = keep(new THREE.MeshBasicMaterial({
      map: trackFinishTex,
    }));
    const trackGridLineMat = keep(new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
    }));
    const trackGantryTex = keep(createTrackStartGantryTexture());
    const trackGantryMat = keep(new THREE.MeshBasicMaterial({
      map: trackGantryTex,
    }));
    const trackGantryFrameMat = keep(new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.4,
      metalness: 0.7,
    }));
    const trackPitGarageMat = keep(new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.3,
    }));
    const trackPitGlassMat = keep(new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.15,
      metalness: 0.85,
    }));
    const trackPitLightMat = keep(new THREE.MeshBasicMaterial({
      color: 0xfffbeb,
    }));
    const trackGrandstandSeatMat = keep(new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.6,
    }));
    const trackGrandstandRoofMat = keep(new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.35,
      metalness: 0.25,
      side: THREE.DoubleSide,
    }));
    const trackTireRedMat = keep(new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.88,
    }));
    const trackTireMat = keep(new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.87,
    }));
    const trackFloodlightPoleMat = keep(new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.3,
      metalness: 0.65,
    }));
    const trackFloodlightGlowMat = keep(new THREE.MeshBasicMaterial({
      color: 0xffffff,
    }));
    this.lampFixtures.push(trackFloodlightGlowMat);
    const trackLedFlagMat = keep(new THREE.MeshBasicMaterial({
      color: 0x22c55e,
    }));
    const trackTurkishFlagMat = keep(new THREE.MeshBasicMaterial({
      color: 0xe11d48,
      side: THREE.DoubleSide,
    }));

    const brakeAtlas = createTrackBrakeAtlas();
    keep(brakeAtlas.tex);
    const trackBrakeAtlasMat = keep(new THREE.MeshBasicMaterial({ map: brakeAtlas.tex }));
    this.trackBrakeGeos = Object.fromEntries(
      brakeAtlas.list.map((meters, idx) => [
        meters,
        keep(sliceBoxUV(new THREE.BoxGeometry(1.35, 1.35, 0.08), idx, brakeAtlas.rowCount, brakeAtlas.height)),
      ])
    );

    const chevronAtlas = createTrackChevronAtlas();
    keep(chevronAtlas.tex);
    const trackChevronMat = keep(new THREE.MeshBasicMaterial({ map: chevronAtlas.tex }));
    const trackChevronLeftGeo = keep(
      sliceBoxUV(new THREE.BoxGeometry(3.4, 1.15, 0.1), 0, chevronAtlas.rowCount, chevronAtlas.height)
    );
    const trackChevronRightGeo = keep(
      sliceBoxUV(new THREE.BoxGeometry(3.4, 1.15, 0.1), 1, chevronAtlas.rowCount, chevronAtlas.height)
    );

    const bannerAtlas = createTrackBridgeBannerAtlas();
    keep(bannerAtlas.tex);
    const trackBridgeBannerAtlasMat = keep(new THREE.MeshBasicMaterial({ map: bannerAtlas.tex }));

    // Static pieces of a segment are baked into one geometry per material, so each segment
    // costs ~5 draw calls instead of ~10 (x18 segments, and again for the rear-view mirror)
    const _m = new THREE.Matrix4();
    const _q = new THREE.Quaternion();
    const _e = new THREE.Euler();
    const _p = new THREE.Vector3();
    const _s = new THREE.Vector3(1, 1, 1);
    const placed = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
      _q.setFromEuler(_e.set(rx, ry, rz));
      return geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s));
    };
    const mergeAndDispose = (parts) => {
      const geo = keep(mergeGeometries(parts));
      for (const p of parts) p.dispose();
      return geo;
    };

    // --- Shared Segment-Invariant Geometries (hoisted out of the loop for InstancedMesh batching) ---
    const reflectorsGeo = mergeAndDispose([
      colorizeGeo(placed(new THREE.BoxGeometry(0.12, 0.22, 0.08), -half - 0.55, twoWay ? 0.8 : 1.05, 0), 0xff2233),
      colorizeGeo(placed(new THREE.BoxGeometry(0.12, 0.22, 0.08), half + 0.55, twoWay ? 0.8 : 1.05, 0), 0xffffff),
    ]);

    const hwPoleParts = [];
    const hwBulbParts = [];
    [-1, 1].forEach((side) => {
      const poleX = side * (half + 1.35);
      hwPoleParts.push(placed(new THREE.CylinderGeometry(0.1, 0.19, 8.8, 6, 1, true), poleX, 4.4, 0));
      hwPoleParts.push(placed(new THREE.BoxGeometry(2.6, 0.1, 0.1), poleX - side * 1.2, 8.6, 0, 0, 0, side * 0.12));
      hwPoleParts.push(placed(new THREE.CylinderGeometry(.045, .057, 1.94, 4, 1, true),
        poleX - side * .83, 8.04, 0, 0, 0, side * 1.08));
      hwBulbParts.push(placed(new THREE.BoxGeometry(0.75, 0.08, 0.32), poleX - side * 2.2, 8.45, 0));
    });
    const hwPoleGeo = fittingUV(mergeAndDispose(hwPoleParts), 3);
    const hwBulbGeo = mergeAndDispose(hwBulbParts);

    // Only the exposed wings need a lattice. Opaque strips leave actual gaps
    // between the braces, without discarding fragments across the whole span.
    const gantryParts = [];
    for (const side of [-1, 1]) {
      const x = ROAD_HALF_WIDTH + 1.2;
      gantryParts.push(placed(new THREE.CylinderGeometry(.22, .26, 8.2, 8), side * x, 4.1, 0));
      const span = x - 5.8;
      for (const y of [7.34, 8.18]) {
        gantryParts.push(placed(new THREE.PlaneGeometry(span, .13), side * (x - span / 2), y, .1));
      }
      for (let j = 0; j < 6; j++) {
        const angle = Math.atan2(.84, span / 6) * (j % 2 ? -side : side);
        gantryParts.push(placed(new THREE.PlaneGeometry(Math.hypot(.84, span / 6), .095),
          side * (5.8 + (j + .5) * span / 6), 7.76, .11, 0, 0, angle));
      }
    }
    const gantryFrameGeo = fittingUV(mergeAndDispose(gantryParts), 3);
    const gantrySignGeos = signTexts.map((_, idx) =>
      keep(
        sliceBoxUV(
          placed(new THREE.BoxGeometry(11.8, 2.5, 0.16), 0, 7.6, 0.22),
          idx,
          gantryAtlas.rowCount,
          gantryAtlas.height
        )
      )
    );

    // Tunnel invariant geometries
    const tunnelArchGeo = keep(tunnelRoof(half, spacing));
    const lampX = Math.min(5.8, half);
    const tunnelWallGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(0.35, 3.2, spacing), -half - 1.5, 1.6, 0),
      placed(new THREE.BoxGeometry(0.35, 3.2, spacing), half + 1.5, 1.6, 0),
      placed(new THREE.BoxGeometry(1.2, 0.45, spacing), -half - 0.7, 0.22, 0),
      placed(new THREE.BoxGeometry(1.2, 0.45, spacing), half + 0.7, 0.22, 0),
    ]);
    const tunnelLightGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(0.25, 0.08, spacing), -lampX, 5.8, 0),
      placed(new THREE.BoxGeometry(0.25, 0.08, spacing), lampX, 5.8, 0),
    ]);
    const tunnelJetGeo = mergeAndDispose([
      placed(fittingUV(new THREE.CylinderGeometry(0.42, 0.42, 3.4, 12), 0), -3.6, 6.1, 0, Math.PI / 2, 0, 0),
      placed(fittingUV(new THREE.CylinderGeometry(0.42, 0.42, 3.4, 12), 0), 3.6, 6.1, 0, Math.PI / 2, 0, 0),
    ]);
    // Fill the corners between the rectangular lintel and the curved roof
    // with the same profile, sharing the existing portal frame draw.
    const steps = tunnelArchGeo.parameters.radialSegments;
    const archEdge = tunnelArchGeo.attributes.position;
    const fascia = new THREE.PlaneGeometry(1, 1, steps, 1);
    for (let i = 0; i <= steps; i++) {
      const x = -archEdge.getX(i);
      fascia.attributes.position.setXYZ(i, x, 7.6, 1.24);
      fascia.attributes.position.setXYZ(i + steps + 1, x, archEdge.getY(i) - 0.02, 1.24);
    }
    const tunnelPortalFrameGeo = mergeAndDispose([
      fascia,
      placed(new THREE.BoxGeometry(2.0, 9.4, 2.5), -half - 2.2, 4.7, 0),
      placed(new THREE.BoxGeometry(2.0, 9.4, 2.5), half + 2.2, 4.7, 0),
      placed(new THREE.BoxGeometry((half + 3.2) * 2, 2.4, 2.5), 0, 8.6, 0),
    ]);
    fittingUV(tunnelPortalFrameGeo, 2);
    const tunnelPortalSignGeo = keep(new THREE.BoxGeometry((half + 2.6) * 2, 2.0, 0.12));

    // Bridge invariant geometries
    const railingParts = [];
    const cableParts = [];
    [-1, 1].forEach((side) => {
      const rx = side * (half + 0.85);
      railingParts.push(placed(new THREE.BoxGeometry(0.16, 0.12, spacing), rx, 1.45, 0));
      railingParts.push(placed(new THREE.BoxGeometry(0.16, 0.12, spacing), rx, 0.35, 0));
      for (let k = -2; k <= 2; k++) {
        railingParts.push(placed(new THREE.BoxGeometry(0.12, 1.3, 0.12), rx, 0.9, k * 4));
      }
      const cx = side * (half + 1.3);
      cableParts.push(placed(new THREE.CylinderGeometry(0.12, 0.12, spacing, 8), cx, 12, 0, Math.PI / 2, 0, 0));
      for (let k = -1.5; k <= 1.5; k++) {
        cableParts.push(placed(new THREE.CylinderGeometry(0.02, 0.02, 11, 6), cx, 6.5, k * 5));
      }
    });
    const bridgeRailingGeo = mergeAndDispose(railingParts);
    const bridgeCableGeo = mergeAndDispose(cableParts);
    const bridgeWaterGeo = keep(new THREE.PlaneGeometry(260, spacing));
    bridgeWaterGeo.rotateX(-Math.PI / 2);
    bridgeWaterGeo.translate(0, -4.5, 0);
    const bridgePylonGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(1.8, 48, 2.6), -half - 3.2, 21, 0),
      placed(new THREE.BoxGeometry(1.8, 48, 2.6), half + 3.2, 21, 0),
      placed(new THREE.BoxGeometry((half + 4.2) * 2, 1.8, 2.6), 0, 9.2, 0),
      placed(new THREE.BoxGeometry((half + 4.2) * 2, 1.4, 2.2), 0, 28, 0),
      placed(new THREE.BoxGeometry((half + 4.2) * 2, 1.6, 2.4), 0, 44, 0),
    ]);
    const bridgePylonNeonGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(0.18, 48, 0.18), -half - 4.15, 21, 0),
      placed(new THREE.BoxGeometry(0.18, 48, 0.18), half + 4.15, 21, 0),
    ]);
    const bridgeSignGeo = keep(new THREE.BoxGeometry(13.5, 2.2, 0.14));

    // Track invariant geometries
    const runoffWidth = 6.2;
    const trackRunoffGeo = mergeAndDispose(
      [-1, 1].map((side) => {
        const rx = side * (half + 0.5 + runoffWidth * 0.5);
        const rGeo = new THREE.PlaneGeometry(runoffWidth, spacing);
        rGeo.rotateX(-Math.PI / 2);
        if (side < 0) rGeo.rotateY(Math.PI);
        rGeo.translate(rx, 0.012, 0);
        return rGeo;
      })
    );
    const barrierX = half + 6.7;
    const trackArmcoParts = [];
    const trackMarshalParts = [];
    const trackFenceParts = [];
    [-1, 1].forEach((side) => {
      const bx = side * barrierX;
      trackArmcoParts.push(placed(new THREE.BoxGeometry(0.18, 0.28, spacing), bx, 0.32, 0));
      trackArmcoParts.push(placed(new THREE.BoxGeometry(0.18, 0.28, spacing), bx, 0.68, 0));
      trackArmcoParts.push(placed(new THREE.BoxGeometry(0.18, 0.28, spacing), bx, 1.04, 0));
      trackMarshalParts.push(placed(new THREE.BoxGeometry(0.22, 1.15, 1.8), bx - side * 0.03, 0.6, -7.5));
      for (let k = -2; k <= 2; k++) {
        const pz = k * 4.5;
        trackArmcoParts.push(placed(new THREE.BoxGeometry(0.14, 4.2, 0.14), bx + side * 0.12, 2.1, pz));
        trackArmcoParts.push(placed(new THREE.BoxGeometry(0.95, 0.1, 0.1), bx - side * 0.28, 4.35, pz, 0, 0, side * 0.35));
      }
      trackFenceParts.push(placed(new THREE.PlaneGeometry(spacing, 3.0), bx + side * 0.05, 2.7, 0, 0, Math.PI / 2, 0));
    });
    const trackArmcoGeo = mergeAndDispose(trackArmcoParts);
    const trackMarshalGeo = mergeAndDispose(trackMarshalParts);
    const trackFenceGeo = mergeAndDispose(trackFenceParts);
    const trackFinishLineGeo = keep(new THREE.PlaneGeometry(half * 2 + 1.2, 3.2));
    const trackGridParts = [];
    [-3.2, 3.2].forEach((gx, gIdx) => {
      const gz = gIdx === 0 ? -3.5 : 3.5;
      trackGridParts.push(placed(new THREE.PlaneGeometry(2.5, 0.18), gx, 0.02, gz - 2.1, -Math.PI / 2, 0, 0));
      trackGridParts.push(placed(new THREE.PlaneGeometry(0.16, 1.8), gx - 1.17, 0.02, gz - 1.2, -Math.PI / 2, 0, 0));
      trackGridParts.push(placed(new THREE.PlaneGeometry(0.16, 1.8), gx + 1.17, 0.02, gz - 1.2, -Math.PI / 2, 0, 0));
    });
    const trackGridGeo = mergeAndDispose(trackGridParts);

    const spanW = (half + 2.8) * 2;
    const trackGantryFrameGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(0.55, 9.8, 0.55), -half - 2.6, 4.9, 0),
      placed(new THREE.BoxGeometry(0.55, 9.8, 0.55), half + 2.6, 4.9, 0),
      placed(new THREE.BoxGeometry(spanW, 0.5, 0.5), 0, 9.4, 0),
      placed(new THREE.BoxGeometry(spanW, 0.35, 0.35), 0, 7.6, 0),
    ]);
    const trackGantrySignGeo = keep(new THREE.BoxGeometry(half * 2 + 2.4, 2.5, 0.18));

    const ovSpan = (barrierX + 1.5) * 2;
    const trackOvBridgeFrameGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(1.4, 9.2, 2.2), -barrierX - 1.2, 4.6, 0),
      placed(new THREE.BoxGeometry(1.4, 9.2, 2.2), barrierX + 1.2, 4.6, 0),
      placed(new THREE.BoxGeometry(ovSpan, 0.8, 2.4), 0, 8.4, 0),
    ]);
    this.trackBridgeBannerGeos = [0, 1, 2].map((idx) =>
      keep(
        sliceBoxUV(
          new THREE.BoxGeometry(ovSpan - 1.2, 1.9, 0.16),
          idx,
          bannerAtlas.rowCount,
          bannerAtlas.height
        )
      )
    );

    const pitX = half + 12.0;
    const trackPitBodyGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(0.55, 1.35, spacing), half + 1.8, 0.68, 0),
      placed(new THREE.BoxGeometry(9.0, 8.2, spacing - 0.3), pitX, 4.1, 0),
    ]);
    const trackPitGlassGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(1.1, 1.2, 3.8), half + 1.9, 1.95, 0),
      placed(new THREE.BoxGeometry(0.3, 2.6, spacing - 0.6), pitX - 4.42, 5.8, 0),
    ]);
    const trackPitRoofGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(11.4, 0.45, spacing), pitX - 0.8, 8.35, 0),
    ]);
    const trackPitLightGeo = mergeAndDispose(
      [-1, 1].map((gBay) => placed(new THREE.BoxGeometry(0.25, 2.8, 6.5), pitX - 4.45, 1.5, gBay * 4.8))
    );
    const trackPitRedGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(0.35, 0.85, spacing - 0.2), pitX - 4.45, 3.55, 0),
    ]);

    const txTower = half + 18.5;
    const trackTowerStructGeo = mergeAndDispose([
      placed(new THREE.CylinderGeometry(2.6, 3.2, 24.0, 8), txTower, 12.0, 0),
      placed(new THREE.CylinderGeometry(5.4, 4.9, 1.1, 8), txTower, 27.6, 0),
      placed(new THREE.CylinderGeometry(0.18, 0.18, 6.0, 6), txTower, 31.0, 0),
    ]);
    const trackTowerGlassGeo = mergeAndDispose([
      placed(new THREE.CylinderGeometry(4.8, 3.0, 5.2, 8), txTower, 24.5, 0),
    ]);

    const gsBaseX = -barrierX - 2.2;
    const gsColors = [0xdc2626, 0xf8fafc, 0x0284c7];
    const trackGrandstandSeatGeos = [0, 1, 2].map((mod) =>
      mergeAndDispose(
        [0, 1, 2, 3, 4].map((tier) => {
          const tH = 0.8 + tier * 0.85;
          return colorizeGeo(
            placed(new THREE.BoxGeometry(1.85, tH, spacing - 0.2), gsBaseX - tier * 1.85, tH * 0.5, 0),
            gsColors[(tier + mod) % 3]
          );
        })
      )
    );
    const trackGrandstandRoofGeo = mergeAndDispose([
      placed(new THREE.BoxGeometry(11.8, 0.24, spacing - 0.1), gsBaseX - 3.6, 7.6, 0, 0, 0, -0.14),
      placed(new THREE.ConeGeometry(4.2, 2.2, 4), gsBaseX - 3.6, 8.7, 0, 0, Math.PI / 4, 0),
    ]);
    const trackGrandstandMastGeo = mergeAndDispose([
      placed(new THREE.CylinderGeometry(0.18, 0.28, 13.5, 8), gsBaseX - 8.8, 6.75, 0, 0, 0, -0.1),
      placed(new THREE.CylinderGeometry(0.05, 0.05, 7.2, 6), gsBaseX - 5.2, 10.2, 0, 0, 0, 0.72),
    ]);

    const makeGravelGeo = (side) => {
      const g = keep(new THREE.PlaneGeometry(4.2, spacing));
      g.rotateX(-Math.PI / 2);
      g.translate(side * (half + 4.3), 0.022, 0);
      return g;
    };
    const trackGravelGeos = { [-1]: makeGravelGeo(-1), [1]: makeGravelGeo(1) };
    const tireColors = [0xdc2626, 0xf8fafc, 0x0891b2];
    const makeTireGeo = (side, mod) => {
      const parts = [];
      const tireX = side * (barrierX - 0.55);
      for (let row = 0; row < 3; row++) {
        for (let col = -4; col <= 4; col++) {
          const tGeo = placed(
            new THREE.CylinderGeometry(0.42, 0.42, 0.36, 8),
            tireX,
            0.2 + row * 0.36,
            col * 2.1,
            0,
            0,
            Math.PI / 2
          );
          parts.push(colorizeGeo(tGeo, tireColors[Math.abs(row + col + mod) % 3]));
        }
      }
      return mergeAndDispose(parts);
    };
    const trackTireGeos = {
      [-1]: [0, 1, 2].map((m) => makeTireGeo(-1, m)),
      [1]: [0, 1, 2].map((m) => makeTireGeo(1, m)),
    };

    const trackFloodlightPoleGeos = [1, -1].map((flSide) => {
      const flX = flSide * (barrierX + 1.6);
      return mergeAndDispose([
        placed(new THREE.CylinderGeometry(0.22, 0.36, 17.0, 8), flX, 8.5, 0),
        placed(new THREE.BoxGeometry(3.4, 0.22, 0.8), flX, 16.7, 0),
      ]);
    });
    const trackFloodlightLampGeos = [1, -1].map((flSide) => {
      const flX = flSide * (barrierX + 1.6);
      return mergeAndDispose(
        [-1, 0, 1].map((k) => placed(new THREE.BoxGeometry(0.85, 0.52, 0.4), flX + k * 1.05, 16.9, 0.3, 0.25, 0, 0))
      );
    });
    const trackFlagPoleGeos = [1, -1].map((flagSide) =>
      keep(placed(new THREE.CylinderGeometry(0.06, 0.08, 7.5, 6), flagSide * (barrierX + 0.9), 3.75, -5))
    );
    const trackFlagClothGeos = [1, -1].map((flagSide) =>
      keep(placed(new THREE.PlaneGeometry(1.9, 1.15), flagSide * (barrierX + 0.9) - flagSide * 0.95, 6.8, -5, 0, 0.2, 0))
    );
    const trackLedPanelGeo = keep(placed(new THREE.BoxGeometry(1.1, 0.85, 0.12), barrierX - 0.2, 2.2, 4));
    const trackBrakePoleGeo = keep(new THREE.CylinderGeometry(0.06, 0.06, 1.45, 6));

    for (let i = 0; i < numSegments; i++) {
      const z = 40 - i * spacing;
      const segGroup = new THREE.Group();
      segGroup.rotation.order = 'YXZ';
      segGroup.position.z = z;

      // 1. Reflective Cat-Eye Posts on top of Jersey Barriers (Hidden in track mode)
      const reflectors = new THREE.Mesh(reflectorsGeo, reflectorMat);
      segGroup.add(reflectors);
      segGroup.reflectors = reflectors;

      // --- A. HIGHWAY GROUP ---
      const highwayGroup = new THREE.Group();
      const buildingParts = [];

      // Stagger opposite sides independently without adding blocks or faces.
      for (const side of [-1, 1]) {
        const id = i + (side > 0 ? 19 : 0);
        const floors = 4 + ((id * 5 + i * i) % 7);
        const width = 9 + ((id * 3) % 8);
        const setback = 26 + ((id * 13 + i * i) % 26);
        const block = cityBlock(width, floors, id, includeCity || twoWay ? gantryAtlas : null);
        if (includeCity) buildingParts.push(buildingFootprint(side * setback, width));
        buildingParts.push(placed(block, side * setback, floors * 1.6 - 0.5, 0));
      }

      highwayGroup.add(new THREE.Mesh(hwPoleGeo, fittings));
      highwayGroup.add(new THREE.Mesh(hwBulbGeo, lampGlowMat));
      if (includeCity) buildingParts.push(bank(-1), bank(1));
      const buildings = new THREE.Mesh(mergeAndDispose(buildingParts), buildingMat);
      if (includeCity) {
        // Swap the same batched slot at the segment boundary, including replay seeks.
        const coastParts = [bank(1), treePanel(i, 1, 18 + i % 7)];
        if (i === 5 || i === 16) coastParts.push(headland(38 + i, i % 4));
        if (i === 3) coastParts.push(sailboat(68, 0.84));
        if (i === 14) coastParts.push(sailboat(112, 1.1));
        if (this.enhanced) {
          coastParts.push(treePanel(i + 4, 1, 30 + i % 6).translate(0, 0, 7));
          if (i % 3 !== 1) {
            const floors = 2 + (i * 7) % 4;
            const house = cityBlock(10 + i % 5, floors, i % 2 ? 1 : 3, gantryAtlas);
            coastParts.push(buildingFootprint(38 + i % 9, 10 + i % 5, -3));
            coastParts.push(placed(house, 38 + i % 9, floors * 1.6 - .3, -3, 0, .12 * (i % 5 - 2)));
          }
        }
        const coast = mergeAndDispose(coastParts);
        const forest = mergeAndDispose([
          bank(-1), bank(1), treePanel(i, 1, 18 + i % 5), treePanel(i + 3, -1, 19 + i % 4),
          treePanel(i + 5, 1, 29), treePanel(i + 6, -1, 31),
        ]);
        const city = buildings.geometry;
        // All 18 meshes share the same batch. Register each variant only once.
        buildings.userData.batchGeometries = [city, coast, forest];
        const variant = { city, coast, forest };
        if (this.enhanced) {
          for (const key of ['coast', 'city', 'forest']) {
            const parts = [variant[key].clone(), roadsideShrubs(i, 1)];
            if (key !== 'coast') parts.push(roadsideShrubs(i + 3, -1));
            variant[key + 'Near'] = mergeAndDispose(parts);
            buildings.userData.batchGeometries.push(variant[key + 'Near']);
          }
        }
        landscapes.push(variant);
        segGroup.landscape = { mesh: buildings, variants: landscapes, cell: -1 };
        buildings.geometry = coast;
      }
      buildings.layers.set(MIRROR_SKIP_LAYER);
      highwayGroup.add(buildings);


      // One overhead gantry sign per 360 m loop; it shows the next text each loop (update)
      if (i === 8 && !twoWay) {
        const gantry = new THREE.Group();
        const sign = new THREE.Mesh(gantrySignGeos[0], gantrySignMat);
        sign.userData.batchGeometries = gantrySignGeos;
        gantry.add(new THREE.Mesh(gantryFrameGeo, fittings), sign);
        highwayGroup.add(gantry);
        segGroup.gantry = gantry;
        segGroup.gantrySign = sign;
      }
      segGroup.add(highwayGroup);
      segGroup.highwayGroup = highwayGroup;

      // --- B. TUNNEL GROUP ---
      const tunnelGroup = new THREE.Group();
      tunnelGroup.add(new THREE.Mesh(tunnelArchGeo, tunnelCeilingMat));
      tunnelGroup.add(new THREE.Mesh(tunnelWallGeo, tunnelWallMat));
      tunnelGroup.add(new THREE.Mesh(tunnelLightGeo, tunnelLightMat));

      // Jet fans on every 3rd segment (reuses fittings so they batch with streetlamp poles)
      if (i % 3 === 0) {
        tunnelGroup.add(new THREE.Mesh(tunnelJetGeo, fittings));
      }

      // Portal Group (Entrance / Exit portal frame and signboard)
      const portalGroup = new THREE.Group();
      portalGroup.add(new THREE.Mesh(tunnelPortalFrameGeo, tunnelFrameMat));
      const portalSign = new THREE.Mesh(tunnelPortalSignGeo, tunnelPortalSignMat);
      portalSign.position.set(0, 8.6, 1.32);
      portalGroup.add(portalSign);
      portalGroup.visible = false;
      tunnelGroup.add(portalGroup);

      tunnelGroup.visible = false;
      segGroup.add(tunnelGroup);
      segGroup.tunnelGroup = tunnelGroup;
      segGroup.portalGroup = portalGroup;

      // --- C. BRIDGE GROUP ---
      const bridgeGroup = new THREE.Group();
      bridgeGroup.add(new THREE.Mesh(bridgeRailingGeo, poleMat));
      if (!includeCity) {
        bridgeGroup.add(new THREE.Mesh(bridgeCableGeo, bridgeCableMat));
        bridgeGroup.add(new THREE.Mesh(bridgeWaterGeo, bridgeWaterMat));
      }

      // Bridge Pylon (Suspension Tower) Group
      const pylonGroup = new THREE.Group();
      if (!includeCity) {
        pylonGroup.add(new THREE.Mesh(bridgePylonGeo, bridgePylonMat));
        pylonGroup.add(new THREE.Mesh(bridgePylonNeonGeo, bridgeNeonRedMat));
      }
      const bridgeSign = new THREE.Mesh(bridgeSignGeo, bridgeSignMat);
      if (includeCity) bridgeSign.position.set(0, 10, 11.6);
      else bridgeSign.position.set(0, 9.2, -1.4);
      pylonGroup.add(bridgeSign);
      pylonGroup.visible = false;
      bridgeGroup.add(pylonGroup);

      bridgeGroup.visible = false;
      segGroup.add(bridgeGroup);
      segGroup.bridgeGroup = bridgeGroup;
      segGroup.pylonGroup = pylonGroup;

      // --- D. TRACK GROUP (Intercity İstanbul Park Grand Prix Circuit) ---
      const trackGroup = new THREE.Group();
      const trackHillParts = [];
      const trackTreeParts = [];

      // 1. Wide FIA Green Astroturf + Turkish GP Red/White/Turquoise Painted Asphalt Run-Off Aprons
      trackGroup.add(new THREE.Mesh(trackRunoffGeo, trackRunoffMat));

      // 2. Set-Back Steel Triple-Wave Armco Guardrails & Tall FIA Debris Catch Fencing
      trackGroup.add(new THREE.Mesh(trackArmcoGeo, trackArmcoMat));
      if (i % 3 === 0) trackGroup.add(new THREE.Mesh(trackMarshalGeo, trackMarshalOrangeMat));
      trackGroup.add(new THREE.Mesh(trackFenceGeo, trackCatchFenceMat));

      // 3. Natural Rolling Akfırat / Tepeören Anatolian Hills & Pine/Cypress Trees (Background Silhouette)
      [-1, 1].forEach((side) => {
        const hDist = 36 + ((i * 5 + (side > 0 ? 2 : 0)) % 3) * 9;
        const hHeight = 9 + ((i * 7 + (side > 0 ? 4 : 1)) % 14);
        const hWidth = 24 + (i % 3) * 8;
        trackHillParts.push(
          placed(new THREE.ConeGeometry(hWidth * 0.65, hHeight, 6), side * hDist, hHeight * 0.42 - 0.5, 0)
        );
        // Cluster of Mediterranean Cypress / Pine trees on the hillside slopes
        for (let tIdx = 0; tIdx < 2; tIdx++) {
          const tx = side * (20 + ((i * 3 + tIdx * 7) % 16));
          const tz = (tIdx - 0.5) * 9;
          const th = 4.8 + ((i + tIdx) % 3) * 1.6;
          trackTreeParts.push(placed(new THREE.ConeGeometry(1.45, th, 6), tx, th * 0.5, tz));
        }
      });
      const hillsMesh = new THREE.Mesh(mergeAndDispose(trackHillParts), trackHillMat);
      hillsMesh.layers.set(MIRROR_SKIP_LAYER);
      trackGroup.add(hillsMesh);
      const treesMesh = new THREE.Mesh(mergeAndDispose(trackTreeParts), trackTreeMat);
      treesMesh.layers.set(MIRROR_SKIP_LAYER);
      trackGroup.add(treesMesh);

      // 4. Checkered Start/Finish Line Mesh on the road plane
      const trackFinishLine = new THREE.Mesh(trackFinishLineGeo, trackFinishLineMat);
      trackFinishLine.rotation.x = -Math.PI / 2;
      trackFinishLine.position.set(0, 0.025, 0);
      trackFinishLine.visible = false;
      trackGroup.add(trackFinishLine);
      segGroup.trackFinishLine = trackFinishLine;

      // 5. Formula 1 Staggered Starting Grid Boxes on the Main Straight
      const gridGroup = new THREE.Group();
      gridGroup.add(new THREE.Mesh(trackGridGeo, trackGridLineMat));
      gridGroup.visible = false;
      trackGroup.add(gridGroup);
      segGroup.trackGridBoxes = gridGroup;

      // 6. Start/Finish Overhead FIA Light Gantry Bridge
      const gantryGroup = new THREE.Group();
      gantryGroup.add(new THREE.Mesh(trackGantryFrameGeo, trackGantryFrameMat));
      const gantrySign = new THREE.Mesh(trackGantrySignGeo, trackGantryMat);
      gantrySign.position.set(0, 8.7, 0.28);
      gantryGroup.add(gantrySign);
      gantryGroup.visible = false;
      trackGroup.add(gantryGroup);
      segGroup.trackGantry = gantryGroup;

      // 7. Overhead Track Sponsor & VIP Pedestrian Bridge (Turn 1, Turn 8 Approach, Back Straight DRS)
      const ovBridgeGroup = new THREE.Group();
      ovBridgeGroup.add(new THREE.Mesh(trackOvBridgeFrameGeo, trackGantryFrameMat));
      const ovBannerMesh = new THREE.Mesh(this.trackBridgeBannerGeos[0], trackBridgeBannerAtlasMat);
      ovBannerMesh.position.set(0, 8.6, 1.25);
      ovBannerMesh.userData.batchGeometries = this.trackBridgeBannerGeos;
      ovBridgeGroup.add(ovBannerMesh);
      ovBridgeGroup.visible = false;
      trackGroup.add(ovBridgeGroup);
      segGroup.trackOverheadBridge = ovBridgeGroup;
      segGroup.trackBridgeBanner = ovBannerMesh;

      // 8. Right Side Pit Wall, F1 Team Garages & Paddock Club Building (Main Straight)
      const pitGroup = new THREE.Group();
      pitGroup.add(new THREE.Mesh(trackPitBodyGeo, trackPitGarageMat));
      pitGroup.add(new THREE.Mesh(trackPitGlassGeo, trackPitGlassMat));
      pitGroup.add(new THREE.Mesh(trackPitRoofGeo, trackGrandstandRoofMat));
      pitGroup.add(new THREE.Mesh(trackPitLightGeo, trackPitLightMat));
      pitGroup.add(new THREE.Mesh(trackPitRedGeo, trackTireRedMat));
      pitGroup.visible = false;
      trackGroup.add(pitGroup);
      segGroup.trackPit = pitGroup;

      // 9. Iconic Intercity İstanbul Park Octagonal VIP & Race Control Tower (Main Straight Right)
      const towerGroup = new THREE.Group();
      towerGroup.add(new THREE.Mesh(trackTowerStructGeo, trackGrandstandRoofMat));
      towerGroup.add(new THREE.Mesh(trackTowerGlassGeo, trackPitGlassMat));
      towerGroup.visible = false;
      trackGroup.add(towerGroup);
      segGroup.trackControlTower = towerGroup;

      // 10. Iconic İstanbul Park Wing-Roof Grandstand (Multi-color seats + Suspended Tent Wing Roof & Masts)
      const grandstandGroup = new THREE.Group();
      grandstandGroup.add(new THREE.Mesh(trackGrandstandSeatGeos[i % 3], trackGrandstandSeatMat));
      grandstandGroup.add(new THREE.Mesh(trackGrandstandRoofGeo, trackGrandstandRoofMat));
      grandstandGroup.add(new THREE.Mesh(trackGrandstandMastGeo, trackFloodlightPoleMat));
      grandstandGroup.visible = false;
      trackGroup.add(grandstandGroup);
      segGroup.trackGrandstand = grandstandGroup;

      // 11. Corner Outside Safety Zones: Gravel Trap + Red/White/Turquoise Tire Stacks + Corner Chevron Boards
      const buildCornerOutsideSide = (side, chevGeo) => {
        const cGroup = new THREE.Group();
        cGroup.add(new THREE.Mesh(trackGravelGeos[side], trackGravelMat));
        cGroup.add(new THREE.Mesh(trackTireGeos[side][i % 3], trackTireMat));
        const chevBoard = new THREE.Mesh(chevGeo, trackChevronMat);
        chevBoard.position.set(side * (barrierX - 0.25), 1.85, 0);
        chevBoard.rotation.y = -side * 0.28;
        cGroup.add(chevBoard);
        cGroup.visible = false;
        return cGroup;
      };

      // Left corners throw cars to the RIGHT (+1) outside; Right corners throw cars to the LEFT (-1) outside
      const cornerOutsideRight = buildCornerOutsideSide(1, trackChevronLeftGeo);
      const cornerOutsideLeft = buildCornerOutsideSide(-1, trackChevronRightGeo);
      trackGroup.add(cornerOutsideRight);
      trackGroup.add(cornerOutsideLeft);
      segGroup.trackCornerRight = cornerOutsideRight;
      segGroup.trackCornerLeft = cornerOutsideLeft;

      // 12. Stadium Floodlight Tower & Turkish / Racing Flagpoles
      const floodlightGroup = new THREE.Group();
      const flIdx = i % 2;
      floodlightGroup.add(new THREE.Mesh(trackFloodlightPoleGeos[flIdx], trackFloodlightPoleMat));
      floodlightGroup.add(new THREE.Mesh(trackFloodlightLampGeos[flIdx], trackFloodlightGlowMat));
      floodlightGroup.visible = false;
      trackGroup.add(floodlightGroup);
      segGroup.trackFloodlight = floodlightGroup;

      // Trackside Flagpoles & FIA Digital LED Flag Panel (every 2nd segment)
      if (i % 2 === 0) {
        const flagIdx = i % 4 === 0 ? 0 : 1;
        trackGroup.add(new THREE.Mesh(trackFlagPoleGeos[flagIdx], trackFloodlightPoleMat));
        trackGroup.add(new THREE.Mesh(trackFlagClothGeos[flagIdx], trackTurkishFlagMat));
      }
      if (i % 4 === 1) {
        trackGroup.add(new THREE.Mesh(trackLedPanelGeo, trackLedFlagMat));
      }

      // 13. Sequential Brake Marker Boards (150m, 100m, 50m - dynamically placed on Left or Right verge)
      const brakeBoardGroup = new THREE.Group();
      const bMesh = new THREE.Mesh(this.trackBrakeGeos[150], trackBrakeAtlasMat);
      bMesh.position.set(0, 1.45, 0);
      bMesh.userData.batchGeometries = Object.values(this.trackBrakeGeos);
      const bPole = new THREE.Mesh(trackBrakePoleGeo, trackArmcoMat);
      bPole.position.set(0, 0.72, 0);
      brakeBoardGroup.add(bMesh);
      brakeBoardGroup.add(bPole);
      brakeBoardGroup.visible = false;
      trackGroup.add(brakeBoardGroup);
      segGroup.trackBrakeBoards = brakeBoardGroup;
      segGroup.trackBrakeMesh = bMesh;

      trackGroup.visible = false;
      segGroup.add(trackGroup);
      segGroup.trackGroup = trackGroup;
      segGroup.segIndex = i;

      // The rear-view mirror shows only the road and the traffic: everything at the roadside
      // (posts, lamps, signs, tunnels, bridges, buildings) is left out of its pass
      segGroup.traverse((o) => {
        // The road moves the segment as a unit. Brake boards change sides
        // on the circuit, all other local transforms stay fixed.
        if (o !== segGroup && o !== segGroup.trackBrakeBoards && o.matrixAutoUpdate) {
          o.updateMatrix();
          o.matrixAutoUpdate = false;
        }
        if (o.isMesh && !o.userData.mirrorKeep) o.layers.set(MIRROR_SKIP_LAYER);
      });
      skipHiddenTransforms(segGroup);
      this.scene.add(segGroup);
      this.sceneryItems.push(segGroup);
    }
  }

  // `midFade`: called half way through a day/night fade (blendWeather), whose blended
  // reflections carry on instead of being dropped and built again
  applyWeather(key, { midFade = false } = {}) {
    const preset = WEATHER_PRESETS[key] || WEATHER_PRESETS.night;
    this.weatherKey = preset.key;
    this.lightTarget = null; // a day/night fade's in-between light (blendWeather)
    this.sunBlend = null;
    if (this.blendEnvKey && !midFade) {
      this.environments[this.blendEnvKey]?.dispose();
      delete this.environments[this.blendEnvKey];
      this.blendEnvKey = null;
      this.environmentKey = null; // let setEnvironment below put the preset's back
    }
    // 0 day … 1 night: how far the lamps are lit (part way during a day/night fade)
    this.horizon?.setSky(preset.key);
    this.nightLevel = preset.streetlightsOn ? 1 : 0;
    this.cityNight.value = this.nightLevel;
    this.fittingMaterial.color.setHex(0xb2bfd2).multiplyScalar(1 - .91 * this.nightLevel);
    this.portalMaterial.color.setHex(0x606f84).multiplyScalar(1 - .72 * this.nightLevel);

    // Recoloured in place: a new fog object makes every fogged material look up its shader
    // program again (and the day/night fade calls this half way through, while driving)
    this.outdoorSky ??= new THREE.Color();
    this.tunnelSky ??= new THREE.Color(TUNNEL_ENVIRONMENT.skyColor);
    this.outdoorSky.setHex(preset.skyColor);
    if (this.scene.background !== this.tunnelSky) this.scene.background = this.outdoorSky;
    if (this.scene.fog?.isFogExp2) {
      this.scene.fog.color.setHex(preset.fogColor);
      this.scene.fog.density = preset.fogDensity;
    } else {
      this.scene.fog = new THREE.FogExp2(preset.fogColor, preset.fogDensity);
    }
    if (!(midFade && this.blendEnvKey)) this.setEnvironment(preset.key);

    this.ambientLight.color.setHex(preset.ambientColor);
    this.ambientLight.intensity = preset.ambientIntensity;

    if (this.hemiLight) {
      this.hemiLight.color.setHex(preset.dirColor);
      this.hemiLight.groundColor.setHex(preset.hemiGroundColor || 0x2a364f);
      this.hemiLight.intensity = preset.ambientIntensity * 0.85;
    }

    this.dirLight.color.setHex(preset.dirColor);
    this.dirLight.intensity = preset.dirIntensity;

    if (this.roadMat) {
      this.roadMat.roughness = preset.roadRoughness;
      this.roadMat.metalness = preset.roadMetalness;
    }

    this.lampFixtures.forEach((mat) => {
      mat.color.setHex(preset.streetlightsOn ? LAMP_LIT : LAMP_OFF);
    });

    this.setLampGlow((preset.lampPool ?? 0) * LAMP_GLOW);

    // Adjust player low-beams based on day/night
    // Daylight drowns the pool of the headlamps; at dusk, at night and in the rain it shows
    this.headlightPoolStrength = preset.streetlightsOn ? 0.6 : 0.06;

    this.updateGroundAndTrackColors();

    return preset;
  }

  // Reflections follow the weather, and the tunnel while the player is inside it
  setEnvironment(key) {
    if (key === this.environmentKey || !this.environments[key]) return;
    this.environmentKey = key;
    this.scene.environment = this.environments[key];
  }

  // The light part way (t: 0..1) from one preset to the next, for the slow day/night cycle
  // (dayCycle.js). Lamps, reflections and everything keyed on the weather switch half way.
  blendWeather(fromKey, toKey, t) {
    const a = WEATHER_PRESETS[fromKey];
    const b = WEATHER_PRESETS[toKey];
    const key = t < 0.5 ? fromKey : toKey;
    if (this.weatherKey !== key) this.applyWeather(key, { midFade: true });
    const lerp = THREE.MathUtils.lerp;
    const mix = (target, x, y) => target.setHex(x).lerp(this._blendTmp.setHex(y), t);
    this._blendTmp ??= new THREE.Color();
    const L = (this.lightTarget ??= { ambientColorObj: new THREE.Color(), dirColorObj: new THREE.Color() });
    mix(L.ambientColorObj, a.ambientColor, b.ambientColor);
    mix(L.dirColorObj, a.dirColor, b.dirColor);
    L.ambientIntensity = lerp(a.ambientIntensity, b.ambientIntensity, t);
    L.dirIntensity = lerp(a.dirIntensity, b.dirIntensity, t);

    mix(this.outdoorSky, a.skyColor, b.skyColor);
    if (this.scene.fog) {
      mix(this.scene.fog.color, a.fogColor, b.fogColor);
      this.scene.fog.density = lerp(a.fogDensity, b.fogDensity, t);
    }
    this.dirLight.color.copy(L.dirColorObj);
    this.hemiLight?.groundColor.setHex(a.hemiGroundColor || 0x2a364f).lerp(this._blendTmp.setHex(b.hemiGroundColor || 0x2a364f), t);
    if (this.roadMat) {
      this.roadMat.roughness = lerp(a.roadRoughness, b.roadRoughness, t);
      this.roadMat.metalness = lerp(a.roadMetalness, b.roadMetalness, t);
    }
    this.setLampGlow(lerp(a.lampPool ?? 0, b.lampPool ?? 0, t) * LAMP_GLOW);
    const beam = (p) => (p.streetlightsOn ? 0.6 : 0.06);
    this.headlightPoolStrength = lerp(beam(a), beam(b), t);

    // The lamps come on (or go off) over the middle of the fade, not all at once; the traffic
    // and the cabin follow this level too
    const lit = (p) => (p.streetlightsOn ? 1 : 0);
    const mid = THREE.MathUtils.smoothstep(t, 0.3, 0.7);
    this.nightLevel = lerp(lit(a), lit(b), mid);
    this.cityNight.value = this.nightLevel;
    this.fittingMaterial.color.setHex(0xb2bfd2).multiplyScalar(1 - .91 * this.nightLevel);
    this.portalMaterial.color.setHex(0x606f84).multiplyScalar(1 - .72 * this.nightLevel);
    this.lampFixtures.forEach((mat) => mat.color.setHex(LAMP_OFF).lerp(this._blendTmp.setHex(LAMP_LIT), this.nightLevel));
    // Where the sun stands through the fade (physics.js → updateShadowSun); one object, reused
    const sb = (this._sunBlend ??= { from: '', to: '', t: 0 });
    sb.from = fromKey;
    sb.to = toKey;
    sb.t = t;
    this.sunBlend = sb;
    this.horizon?.setSky(fromKey, toKey, t);
    this.setBlendEnvironment(fromKey, toKey, t);
  }

  // Reflections fade from one weather's environment to the next in BLEND_STEPS steps: each step
  // is a new texture (the renderer prefilters a texture once, so one canvas can't just be
  // redrawn). Each costs a prefilter pass and every lit material a program look-up, while driving.
  setBlendEnvironment(fromKey, toKey, t) {
    const step = Math.round(t * BLEND_STEPS);
    if (step <= 0 || step >= BLEND_STEPS) {
      if (this.blendEnvKey) {
        const blendTex = this.environments[this.blendEnvKey];
        if (this.environmentKey === this.blendEnvKey) this.setEnvironment(this.weatherKey);
        blendTex?.dispose();
        delete this.environments[this.blendEnvKey];
        this.blendEnvKey = null;
      }
      return;
    }
    const key = `blend:${fromKey}>${toKey}:${step}`;
    if (this.blendEnvKey === key) return;
    const a = this.environments[fromKey].image;
    const b = this.environments[toKey].image;
    const canvas = document.createElement('canvas');
    canvas.width = a.width;
    canvas.height = a.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(a, 0, 0);
    ctx.globalAlpha = step / BLEND_STEPS;
    ctx.drawImage(b, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const old = this.blendEnvKey && this.environments[this.blendEnvKey];
    this.environments[key] = tex;
    this.blendEnvKey = key;
    if (this.environmentKey !== 'tunnel') this.setEnvironment(key);
    if (old) {
      delete this.environments[Object.keys(this.environments).find((k) => this.environments[k] === old)];
      old.dispose();
    }
  }

  cycleWeather() {
    const keys = Object.keys(WEATHER_PRESETS);
    const idx = keys.indexOf(this.weatherKey);
    const nextKey = keys[(idx + 1) % keys.length];
    return this.applyWeather(nextKey);
  }

  update(dt, speedMs, playerX, highBeamActive, customWorldDistM = null) {
    if (customWorldDistM !== null) {
      this.worldDistM = customWorldDistM;
    } else {
      this.worldDistM += speedMs * dt;
    }

    // Replay interpolates the continuous distance. Wrap only the sampled
    // coordinates, together at the longest tile boundary (80 metres).
    this.scrollOffset += speedMs * dt / 20;
    const offset = this.scrollOffset % 4;
    this.roadTexture.offset.y = (offset * this.asphaltRepeats) % 1;
    this.roadMat.roughnessMap.offset.y = offset / 4;
    this.barrierMap.offset.x = offset * 2;
    this.dashTexture.offset.y = this.solidTexture.offset.y = offset;

    // Deform subdivided road, ground, and concrete Jersey barriers along the 3D curve & track elevation
    const isTrack = this.roadMode === 'track';
    const s0 = this.worldDistM;
    const c0 = this.evalRoadCenterX(s0);
    const d0 = this.evalRoadDeriv1(s0);
    const y0 = isTrack ? this.evalTrackElevation(s0) : 0;
    const dy0 = isTrack ? this.evalTrackElevDeriv1(s0) : 0;
    if (!this.roadSamples) this.indexRoadSamples();
    const { z, x, y } = this.roadSamples;
    let maxAbsOffset = 0;
    for (let i = 0; i < z.length; i++) {
      x[i] = this.evalRoadCenterX(s0 - z[i]) - c0 + z[i] * d0;
      maxAbsOffset = Math.max(maxAbsOffset, Math.abs(x[i]));
      if (isTrack) {
        y[i] = this.evalTrackElevation(s0 - z[i]) - y0 + z[i] * dy0;
        maxAbsOffset = Math.max(maxAbsOffset, Math.abs(y[i]));
      }
    }
    for (const { geo, baseX, baseY, samples } of this.curvableGeometries) {
      const arr = geo.attributes.position.array;
      for (let i = 0; i < samples.length; i++) {
        arr[i * 3] = baseX[i] + x[samples[i]];
        if (isTrack) arr[i * 3 + 1] = baseY[i] + y[samples[i]];
      }
    }

    // Only upload vertex buffers to GPU if the road is actually curved/sloped or just returned to straight
    const isCurved = maxAbsOffset > 0.0001;
    if (isCurved || this._prevMaxCurveOffset > 0.0001) {
      for (let j = 0; j < this.curvableGeometries.length; j++) {
        this.curvableGeometries[j].geo.attributes.position.needsUpdate = true;
      }
    }
    this._prevMaxCurveOffset = maxAbsOffset;

    // Move roadside poles, barriers, buildings & overhead signs toward player (+Z) and follow the 3D curve
    const totalSpan = this.sceneryItems.length * 20; // 360m loop
    const half = this.roadHalfWidth;
    for (const seg of this.sceneryItems) {
      if (!isTrack) {
        // Anchor each segment at the centre of its 20 m cell, even after
        // jumping to a replay frame or joining a multiplayer room.
        const z = this.worldDistM + 30 - seg.segIndex * 20;
        seg.position.z = z - totalSpan * Math.ceil((z - 45) / totalSpan);
      } else {
        seg.position.z += speedMs * dt;
        if (seg.position.z > 45) seg.position.z -= totalSpan;
      }
      seg.position.x = this.getCurveOffsetAtZ(seg.position.z);
      seg.position.y = isTrack ? this.getElevationOffsetAtZ(seg.position.z) : 0;
      seg.rotation.y = this.getCurveYawAtZ(seg.position.z);
      seg.rotation.x = isTrack ? this.getElevationPitchAtZ(seg.position.z) : 0;

      if (seg.reflectors) seg.reflectors.visible = !isTrack;

      // Zone visibility per segment
      const trackS = this.worldDistM - seg.position.z;
      const s = seg.landscape ? routeDistance(trackS) : ((trackS % TWO_WAY_CYCLE) + TWO_WAY_CYCLE) % TWO_WAY_CYCLE;
      if (seg.landscape) {
        const land = seg.landscape;
        // Leave a clear sightline down the approach to the first tower.
        if (seg.gantry) seg.gantry.visible = (s > 40 && s < 2000) || s >= BRIDGE_END;
        const cell = Math.floor(s / 20);
        if (seg.gantrySign) {
          const signs = seg.gantrySign.userData.batchGeometries;
          const sign = signs[Math.floor(s / totalSpan) % signs.length];
          if (seg.gantrySign.geometry !== sign) seg.gantrySign.geometry = sign;
        }
        const near = this.enhanced && nearScenery(Math.abs(seg.position.z), cell === land.cell && land.near);
        if (cell !== land.cell || land.near !== near) {
          land.near = near;
          land.cell = cell;
          const variant = land.variants[sceneryVariant(s, land.variants.length)];
          const key = s < BRIDGE_START ? 'coast' : s < TUNNEL_END ? 'city' : 'forest';
          land.mesh.geometry = variant[near ? key + 'Near' : key];
        }
      }
      const zone = getZoneAt(trackS, this.roadMode);

      const isTunnel = zone === 'tunnel';
      const isBridge = zone === 'bridge';
      const isHighway = zone === 'highway';

      if (seg.highwayGroup) seg.highwayGroup.visible = !isTrack && isHighway;
      if (seg.tunnelGroup) seg.tunnelGroup.visible = !isTrack && isTunnel;
      if (seg.bridgeGroup) seg.bridgeGroup.visible = !isTrack && isBridge;
      if (seg.trackGroup) {
        seg.trackGroup.visible = isTrack;
        if (isTrack) {
          const { sec, u } = getTrackSectionAt(trackS);
          const isFinish = u < 20 || u > TRACK_LAP_LENGTH - 20;
          if (seg.trackFinishLine) seg.trackFinishLine.visible = isFinish;
          if (seg.trackGantry) seg.trackGantry.visible = isFinish;
          if (seg.trackGridBoxes) seg.trackGridBoxes.visible = (u >= 22 && u < 220) || u >= TRACK_LAP_LENGTH - 180;
          if (seg.trackPit) seg.trackPit.visible = u >= 15 && u < 445;
          if (seg.trackControlTower) seg.trackControlTower.visible = u >= 75 && u < 105;
          if (seg.trackGrandstand) {
            seg.trackGrandstand.visible =
              (u >= 15 && u < 445) || (u >= 2320 && u < 2940) || (u >= 4160 && u < 4680);
          }

          // Overhead Track Bridges (Turn 1 approach, Turn 7-8 approach, Back Straight DRS zone)
          if (seg.trackOverheadBridge) {
            let bridgeIdx = -1;
            if (u >= 335 && u < 358) bridgeIdx = 0;
            else if (u >= 1815 && u < 1838) bridgeIdx = 1;
            else if (u >= 3640 && u < 3663) bridgeIdx = 2;
            seg.trackOverheadBridge.visible = bridgeIdx >= 0;
            if (bridgeIdx >= 0 && seg.trackBridgeBanner && this.trackBridgeBannerGeos) {
              seg.trackBridgeBanner.geometry = this.trackBridgeBannerGeos[bridgeIdx];
            }
          }

          // Outside Corner Gravel Traps, Tire Stacks & Chevron Direction Boards
          if (seg.trackCornerRight) seg.trackCornerRight.visible = sec.turnDir < 0;
          if (seg.trackCornerLeft) seg.trackCornerLeft.visible = sec.turnDir > 0;

          // Sequential 150m -> 100m -> 50m Brake Marker Boards before major corners
          if (seg.trackBrakeBoards) {
            let bMeters = 0;
            let bSide = 1;
            for (let bIdx = 0; bIdx < TRACK_BRAKE_ZONES.length; bIdx++) {
              const bz = TRACK_BRAKE_ZONES[bIdx];
              const distToTurn = bz.cornerStart - u;
              if (distToTurn >= 38 && distToTurn <= 162) {
                bSide = bz.side;
                if (distToTurn >= 135 && distToTurn < 160) bMeters = 150;
                else if (distToTurn >= 88 && distToTurn < 113) bMeters = 100;
                else if (distToTurn >= 40 && distToTurn < 65) bMeters = 50;
                break;
              }
            }
            seg.trackBrakeBoards.visible = bMeters > 0;
            if (bMeters > 0 && seg.trackBrakeMesh && this.trackBrakeGeos) {
              seg.trackBrakeBoards.position.x = bSide * (half + 2.2);
              seg.trackBrakeMesh.geometry = this.trackBrakeGeos[bMeters];
            }
          }

          if (seg.trackFloodlight) seg.trackFloodlight.visible = seg.segIndex % 3 === 0;
        }
      }

      if (isTunnel) {
        const isPortal = seg.landscape ? s < TUNNEL_START + 20 || s >= TUNNEL_END - 20
          : s < 5520 || s >= 6680;
        if (seg.portalGroup) {
          const entry = s < (seg.landscape ? TUNNEL_START : 5500) + 20;
          const offset = entry ? 10 : -10;
          if (isPortal && seg.portalGroup.position.z !== offset) {
            seg.portalGroup.position.z = offset;
            seg.portalGroup.updateMatrix();
          }
          seg.portalGroup.visible = isPortal;
        }
      } else if (isBridge) {
        const isPylon = seg.landscape ? s >= BRIDGE_START + TOWER_INSET && s < BRIDGE_START + TOWER_INSET + 20
          : (s >= 12520 && s < 12540) || (s >= 13420 && s < 13440);
        if (seg.pylonGroup) seg.pylonGroup.visible = isPylon;
      }
    }

    // Update player zone environment & lighting transitions
    const playerZone = getZoneAt(this.worldDistM, this.roadMode);
    this.currentZone = playerZone;
    // The panorama is 240 m away. Show it through the exit only when
    // the opening lies in front of the panorama, never inside the bore.
    const enclosed = playerZone === 'tunnel' && (this.roadMode === 'highway'
      ? routeDistance(this.worldDistM) < TUNNEL_END - 230
      : ((this.worldDistM % TWO_WAY_CYCLE) + TWO_WAY_CYCLE) % TWO_WAY_CYCLE < 6700 - 230);
    this.scene.background = enclosed ? this.tunnelSky : this.outdoorSky;
    if (this.horizon) {
      const s = routeDistance(this.worldDistM);
      this.horizon.rotation.y = Math.atan(d0);
      this.horizon.visible = !enclosed;
      const bridge = this.suspensionBridge;
      bridge.visible = s >= 1910 && s < BRIDGE_END + 80;
      if (bridge.visible) {
        const z = s - BRIDGE_START;
        bridge.position.set(this.getCurveOffsetAtZ(z), 0, z);
        bridge.rotation.y = this.getCurveYawAtZ(z);
      }
    }

    const preset = WEATHER_PRESETS[this.weatherKey] || WEATHER_PRESETS.night;
    this.setEnvironment(playerZone === 'tunnel' ? 'tunnel' : this.blendEnvKey ?? preset.key);
    // Where the lights settle: the preset's, or part way to the next during a day/night fade
    const light = this.lightTarget ?? preset;

    if (playerZone === 'tunnel') {
      if (this.groundMesh) this.groundMesh.visible = false;
      this.ambientLight.color.lerp(this.tunnelAmbientColor, dt * 3.5);
      this.ambientLight.intensity = THREE.MathUtils.lerp(this.ambientLight.intensity, 1.85, dt * 3.5);
      this.hemiLight.color.lerp(this.tunnelHemiColor, dt * 3.5);
      this.dirLight.intensity = THREE.MathUtils.lerp(this.dirLight.intensity, 0.2, dt * 3.5);
    } else if (playerZone === 'bridge') {
      if (this.groundMesh) this.groundMesh.visible = false;
      this.ambientLight.color.lerp(light.ambientColorObj, dt * 3.5);
      this.ambientLight.intensity = THREE.MathUtils.lerp(this.ambientLight.intensity, light.ambientIntensity, dt * 3.5);
      this.hemiLight.color.lerp(light.dirColorObj, dt * 3.5);
      this.dirLight.intensity = THREE.MathUtils.lerp(this.dirLight.intensity, light.dirIntensity, dt * 3.5);
    } else {
      if (this.groundMesh) this.groundMesh.visible = !this.horizon;
      this.ambientLight.color.lerp(light.ambientColorObj, dt * 3.5);
      this.ambientLight.intensity = THREE.MathUtils.lerp(this.ambientLight.intensity, light.ambientIntensity, dt * 3.5);
      this.hemiLight.color.lerp(light.dirColorObj, dt * 3.5);
      this.dirLight.intensity = THREE.MathUtils.lerp(this.dirLight.intensity, light.dirIntensity, dt * 3.5);
    }

    // Update Headlight & Selektör position to follow player car X + Audi Matrix Adaptive Cornering light swivel
    this.headlightGroup.position.x = playerX;
    const poolFade = Math.min(1, dt * 10);
    const lowPool = this.lowBeamPool.material;
    lowPool.opacity += (this.headlightPoolStrength - lowPool.opacity) * poolFade;
    const highPool = this.highBeamPool.material;
    highPool.opacity += ((highBeamActive ? this.headlightPoolStrength * 0.8 : 0) - highPool.opacity) * poolFade;
    this.lineBeam.set(playerX, lowPool.opacity, highPool.opacity);
    this.lowBeamPool.visible = lowPool.opacity > 0.005;
    this.highBeamPool.visible = highPool.opacity > 0.005;
  }

  getCurrentZone() {
    return getZoneAt(this.worldDistM, this.roadMode);
  }
}
