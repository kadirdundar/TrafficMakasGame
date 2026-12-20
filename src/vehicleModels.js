import { bakedRims, fittingsMap, metalUV } from './fittings.js';
import { skipHiddenTransforms } from './visibleTransforms.js';
import { ensureIndexed } from './vehicleIndex.js';
import * as THREE from 'three';
import { cacheVehicleParts } from './vehicleTransforms.js';
import { followSceneEnvironment } from './sceneEnvironment.js';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// Modern procedural traffic vehicles.
// Every body style is built ONCE (side-profile extrusions with rounded bevels, wheel arches,
// tumblehome greenhouse) and merged into one geometry per material. All cars of the same
// style share those geometries and almost all materials. Lamps of different colours are one
// vertex-coloured mesh (and so are the night glows), and the plate and chrome/rims are dropped
// far away, so a car costs 5-7 draw calls (+1 for the glows at night) instead of ~40 boxes.
// Traffic cars converted from the real car models (src/trafficModels.js) come through the same
// factory with their own geometry, so they cost the same.

// ---------------------------------------------------------------------------------------------
// Paints (hex is what multiplayer syncs; the finish is looked up from the hex on both peers)
// ---------------------------------------------------------------------------------------------
export const PAINTS = [
  { hex: 0xf1f3f5, metalness: 0.12, roughness: 0.34, weight: 3 }, // Glacier White (solid)
  { hex: 0xdfe3e8, metalness: 0.55, roughness: 0.24, weight: 3 }, // Pearl White
  { hex: 0x0c0e11, metalness: 0.7, roughness: 0.2, weight: 3 }, // Obsidian Black
  { hex: 0x2a2f37, metalness: 0.85, roughness: 0.26, weight: 3 }, // Graphite Grey
  { hex: 0x80868e, metalness: 0.08, roughness: 0.42, weight: 2 }, // Nardo Grey (solid)
  { hex: 0xb6bdc6, metalness: 0.95, roughness: 0.22, weight: 3 }, // Silver
  { hex: 0x9c0e1b, metalness: 0.7, roughness: 0.22, weight: 1.5 }, // Soul Red
  { hex: 0x16336d, metalness: 0.85, roughness: 0.24, weight: 1.2 }, // Navarra Blue
  { hex: 0x2c6bd4, metalness: 0.6, roughness: 0.25, weight: 1 }, // Electric Blue
  { hex: 0x1b3d31, metalness: 0.8, roughness: 0.28, weight: 0.8 }, // Racing Green
  { hex: 0x7c8876, metalness: 0.15, roughness: 0.4, weight: 0.7 }, // Sage Green
  { hex: 0x86705e, metalness: 0.9, roughness: 0.3, weight: 0.8 }, // Bronze
  { hex: 0xdfa023, metalness: 0.45, roughness: 0.26, weight: 0.5 }, // Sport Yellow
  { hex: 0xd2541b, metalness: 0.5, roughness: 0.26, weight: 0.5 }, // Lava Orange
];

const PAINT_FINISH = new Map(PAINTS.map((p) => [p.hex, p]));
const PAINT_WEIGHT_SUM = PAINTS.reduce((sum, p) => sum + p.weight, 0);

export function pickRandomPaint() {
  let roll = Math.random() * PAINT_WEIGHT_SUM;
  for (const p of PAINTS) {
    roll -= p.weight;
    if (roll <= 0) return p.hex;
  }
  return PAINTS[0].hex;
}

export function paintForIndex(index) {
  return PAINTS[(index * 5) % PAINTS.length].hex;
}

export function applyPaint(mat, hex) {
  const finish = PAINT_FINISH.get(hex);
  mat.color.setHex(hex);
  mat.metalness = finish ? finish.metalness : 0.6;
  mat.roughness = finish ? finish.roughness : 0.25;
  // Lambert shells have no metallic response. Match the standard paint's diffuse
  // component once per repaint so silver doesn't turn white at the LOD boundary.
  mat.distantColor?.copy(mat.color).multiplyScalar(1 - mat.metalness);
}

// ---------------------------------------------------------------------------------------------
// Shared materials & textures
// ---------------------------------------------------------------------------------------------
const LIGHT_COLORS = {
  day: { head: 0xd4e2f4, tail: 0xb0081c, brake: 0xff2a40 },
  night: { head: 0xffffff, tail: 0xff1a2e, brake: 0xff5463 },
};

const PLATE_TEXTS = ['34 IST 34', '06 AB 1923', '35 KRZ 35', '16 BRS 160', '41 KCL 41', '07 AT 707'];

let SHARED = null;

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawPlate(ctx, text) {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);

  // Turkish EU blue strip ("TR")
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(4, 4, 30, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TR', 19, 50);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 32px ui-monospace, monospace';
  const maxW = 206;
  const w = ctx.measureText(text).width;
  if (w > maxW) ctx.font = `900 ${Math.floor((32 * maxW) / w)}px ui-monospace, monospace`;
  ctx.fillText(text, 142, 44);
}

// Turkish plate (white, blue "TR" strip). `scale` 1 is 256×64 for traffic; the garage car,
// seen up close, uses a sharper one.
export function makePlateTexture(text, scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = 256 * scale;
  canvas.height = 64 * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawPlate(ctx, text);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (scale > 1) tex.anisotropy = 4;
  return tex;
}

function makePlateAtlas(texts) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64 * texts.length;
  const ctx = canvas.getContext('2d');
  texts.forEach((text, i) => {
    ctx.save();
    ctx.translate(0, i * 64);
    drawPlate(ctx, text);
    ctx.restore();
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const PLATE_VARIANT_CACHE = new WeakMap();
function plateVariant(baseGeo, slot) {
  if (!baseGeo) return null;
  let variants = PLATE_VARIANT_CACHE.get(baseGeo);
  if (!variants) {
    const N = PLATE_TEXTS.length;
    const pad = 1 / (64 * N);
    variants = PLATE_TEXTS.map((_, idx) => {
      const g = baseGeo.clone();
      const uv = g.attributes.uv;
      if (uv) {
        const v0 = (N - 1 - idx) / N + pad;
        const v1 = (N - idx) / N - pad;
        const arr = uv.array;
        for (let i = 1; i < arr.length; i += 2) arr[i] = v0 + arr[i] * (v1 - v0);
        uv.needsUpdate = true;
      }
      return g;
    });
    PLATE_VARIANT_CACHE.set(baseGeo, variants);
  }
  return variants[slot % variants.length];
}

const RIM_COLOR_HEXES = [0xc9d0d9, 0x3a3f47, 0x9a8258];
const CARGO_COLOR_HEXES = [0xf1f4f7, 0xc3c9d1, 0x334155];

// Keep the existing atlas and batch. Fade on the four corners of each plate
// independently of the body LOD, leaving room for the overhang of the truck.
const PLATE_RANGE = 50;
function trafficPlateMaterial(map) {
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    const varying = 'varying float plateOpacity;\n';
    shader.vertexShader = varying + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
       plateOpacity = 1.0 - smoothstep(24.0, 46.0, length(mvPosition.xyz));`
    );
    shader.fragmentShader = varying + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       diffuseColor.a *= plateOpacity;`
    );
  };
  return material;
}

function shared() {
  if (SHARED) return SHARED;
  const led = (hex) => new THREE.MeshBasicMaterial({ color: hex, toneMapped: false });
  const glowTex = makeGlowTexture();
  const glow = (hex, opacity) =>
    new THREE.MeshBasicMaterial({
      color: hex,
      map: glowTex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });

  const plateAtlas = makePlateAtlas(PLATE_TEXTS);
  SHARED = {
    // Dark tinted glass; also used for piano-black grilles, light housings & black roofs
    glass: followSceneEnvironment(new THREE.MeshStandardMaterial({
      color: 0x0b0f16,
      roughness: 0.12,
      metalness: 0.66,
      envMapIntensity: 1.18,
    })),
    // Converted + procedural car trim / tyres and chrome / rims share vertex-coloured materials
    modelTrim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08 }),
    modelMetal: addWheelSpin(
      new THREE.MeshStandardMaterial({ map: fittingsMap(), vertexColors: true, roughness: 0.52, metalness: 0.42 })
    ),
    cargo: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 }),
    head: led(LIGHT_COLORS.day.head),
    tail: led(LIGHT_COLORS.day.tail),
    tailBrake: led(LIGHT_COLORS.day.brake),
    amber: led(0xff9a1f),
    glowFront: glow(0xe4eeff, 0.95),
    glowRear: glow(0xff2032, 0.7),
    glowBrake: glow(0xff3043, 1.0),
    glowAmber: glow(0xffa020, 1.0),
    plate: new THREE.MeshBasicMaterial({ map: plateAtlas }),
    trafficPlate: trafficPlateMaterial(plateAtlas),
    // Head + tail lamps and front + rear glows of traffic cars, coloured per vertex (see painted)
    lamps: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    glows: new THREE.MeshBasicMaterial({
      map: glowTex,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  };
  return SHARED;
}

// Additive halo material (shared soft-glow texture) for externally loaded models
export function createGlowMaterial(hex, opacity) {
  const mat = shared().glowFront.clone();
  mat.color.setHex(hex);
  mat.opacity = opacity;
  return mat;
}

export function setVehicleLightsNightMode(night) {
  const m = shared();
  const c = night ? LIGHT_COLORS.night : LIGHT_COLORS.day;
  m.head.color.setHex(c.head);
  m.tail.color.setHex(c.tail);
  m.tailBrake.color.setHex(c.brake);
}

// ---------------------------------------------------------------------------------------------
// Turning wheels
// ---------------------------------------------------------------------------------------------
// Wheels are part of a car's merged geometry, so they turn in the vertex shader: every vertex of
// a wheel carries its hub in the `spin` attribute (y, z of the axle in the mesh's space, then 1,
// or -1 where the mesh's X axis points the other way) and is rotated around it by the uniform;
// all other vertices carry (0, 0, 0). No extra draw calls.
// Every traffic car shares one angle: at motorway speed a wheel turns several times a frame, so
// what the eye sees is the capped step below, the same for all of them.
const TRAFFIC_WHEEL_SPIN = { value: 0 };
const MAX_SPIN_STEP = 0.26; // rad a frame: under half the gap between the spokes of any rim

export function advanceTrafficWheelSpin(dt) {
  TRAFFIC_WHEEL_SPIN.value = (TRAFFIC_WHEEL_SPIN.value - Math.min(dt * 16, MAX_SPIN_STEP)) % (Math.PI * 2);
}

// Makes `mat` turn the wheel vertices of its geometry by `uniform.value` (rad, negative rolls
// forward). The geometry needs the `spin` attribute (see wheelSpinAttribute).
export function addWheelSpin(mat, uniform = TRAFFIC_WHEEL_SPIN) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWheelSpin = uniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 spin;\nuniform float uWheelSpin;')
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        float spinC = cos(uWheelSpin * spin.z);
        float spinS = sin(uWheelSpin * spin.z);
        if (spin.z != 0.0) objectNormal.yz = vec2(spinC * objectNormal.y - spinS * objectNormal.z, spinS * objectNormal.y + spinC * objectNormal.z);`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (spin.z != 0.0) {
          vec2 fromHub = transformed.yz - spin.xy;
          transformed.yz = spin.xy + vec2(spinC * fromHub.x - spinS * fromHub.y, spinS * fromHub.x + spinC * fromHub.y);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'wheelSpin';
  return mat;
}

// `spin` attribute for a geometry: `hubOf(x, y, z)` returns [hubY, hubZ] for a vertex that
// belongs to a wheel and null for the rest
export function wheelSpinAttribute(geo, hubOf) {
  const pos = geo.attributes.position;
  const spin = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const hub = hubOf(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (!hub) continue;
    spin[i * 3] = hub[0];
    spin[i * 3 + 1] = hub[1];
    spin[i * 3 + 2] = 1;
  }
  geo.setAttribute('spin', new THREE.BufferAttribute(spin, 3));
  return geo;
}

// rollWheels(distM) for one car with its own spin uniform: turns the wheels by the distance the
// car has covered since the last call (either way, so a replay can run backwards), at most
// MAX_SPIN_STEP a call so the spokes never appear to stand still or run backwards at speed
export function createWheelRoller(uniform, radius) {
  let last = null;
  return (distM) => {
    const moved = last === null ? 0 : distM - last;
    last = distM;
    const step = THREE.MathUtils.clamp(moved / radius, -MAX_SPIN_STEP, MAX_SPIN_STEP);
    uniform.value = (uniform.value - step) % (Math.PI * 2);
  };
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------
const lerp = THREE.MathUtils.lerp;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function colorizeGeometry(geo, hex) {
  if (!geo) return null;
  const c = new THREE.Color(hex);
  const out = geo.clone();
  const n = out.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return ensureIndexed(out);
}

function prep(geo, keepUv) {
  // Retain shared vertices. Only flatten when flat normals must be generated.
  const g = geo.index && !geo.attributes.normal ? geo.toNonIndexed() : geo;
  if (!keepUv && g.attributes.uv) g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  return ensureIndexed(g);
}

function merge(list, keepUv = false) {
  if (!list.length) return null;
  const merged = mergeGeometries(list.map((g) => prep(g, keepUv)));
  merged.computeBoundingSphere();
  return merged;
}

// Parts of different colours merged into one geometry, each painted a flat colour × intensity
// through a vertex colour, so they draw in one call. parts: [geometry | null, hex, intensity?]
function painted(parts) {
  const list = parts
    .filter(([g]) => g)
    .map(([g, hex, k = 1]) => {
      const c = new THREE.Color(hex).multiplyScalar(k);
      const out = g.clone();
      const n = out.attributes.position.count;
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return out;
    });
  if (!list.length) return null;
  const merged = mergeGeometries(list);
  merged.computeBoundingSphere();
  return merged;
}

function box(w, h, d, x, y, z, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

function rbox(w, h, d, x, y, z, radius = 0.03) {
  const r = Math.min(radius, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
  const g = new RoundedBoxGeometry(w, h, d, 2, r);
  g.translate(x, y, z);
  return g;
}

function cyl(radius, len, x, y, z, axis = 'x', segs = 12) {
  const g = new THREE.CylinderGeometry(radius, radius, len, segs);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function quad(w, h, x, y, z, facingFront = false) {
  const g = new THREE.PlaneGeometry(w, h);
  if (facingFront) g.rotateY(Math.PI);
  g.translate(x, y, z);
  return g;
}

// Extrude a side profile drawn in (u = longitudinal, v = height) coordinates across the car's
// width. u maps to world Z (front of the car is -Z), extrusion is centred on X.
function extrudeSide(draw, width, { bevel = 0.04, bevelSegs = 2, segs = 6 } = {}) {
  const shape = new THREE.Shape();
  draw(shape);
  const depth = Math.max(0.01, width - 2 * bevel);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    curveSegments: segs,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: bevelSegs,
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

// Non-uniform X scale per vertex (tumblehome, rounded nose in plan view, tucked sills...)
function deformX(geo, scaleFn) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) * scaleFn(pos.getY(i), pos.getZ(i)));
  }
  pos.needsUpdate = true;
  return geo;
}

// Smooth shading across curved panels while keeping sharp feature lines crisp
function smooth(geo, crease = 0.62) {
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  return toCreasedNormals(geo, crease);
}

function polyPath(path, pts) {
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]);
  return path;
}

function arcPts(radius, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([radius * Math.cos(a), radius * Math.sin(a)]);
  }
  return pts;
}

// ---------------------------------------------------------------------------------------------
// Wheels (low-profile tyres + machined alloy discs with spoke windows)
// ---------------------------------------------------------------------------------------------
const RIM_DESIGNS = {
  aero: { n: 5, inner: 0.36, outer: 0.84, fill: 0.6, skew: 0.28 },
  multi: { n: 10, inner: 0.42, outer: 0.88, fill: 0.48, skew: 0 },
  twin: { n: 6, inner: 0.34, outer: 0.86, fill: 0.68, skew: 0.12 },
};
const RIM_DESIGN_KEYS = Object.keys(RIM_DESIGNS);

const rimDiscCache = new Map();
function rimDisc(radius, designKey) {
  const key = `${radius.toFixed(3)}|${designKey}`;
  if (rimDiscCache.has(key)) return rimDiscCache.get(key);
  const d = RIM_DESIGNS[designKey];
  const outline = arcPts(radius, 0, Math.PI * 2, 24);
  outline.pop(); // no duplicated closing point
  const shape = polyPath(new THREE.Shape(), outline);
  const slot = (Math.PI * 2) / d.n;
  for (let k = 0; k < d.n; k++) {
    const a0 = k * slot + 0.3;
    const a1 = a0 + slot * d.fill;
    const outerArc = arcPts(radius * d.outer, a0 + d.skew, a1 + d.skew, 3);
    const innerArc = arcPts(radius * d.inner, a1, a0, 1);
    shape.holes.push(polyPath(new THREE.Path(), outerArc.concat(innerArc)));
  }
  // Flat machined face only (wheels are mostly seen from behind/at speed): ~100 triangles
  const g = new THREE.ShapeGeometry(shape);
  g.deleteAttribute('uv');
  rimDiscCache.set(key, g);
  return g;
}

function addWheels(parts, wheels, r, tw, designKey, detail = 0) {
  const rimR = r * 0.74;
  for (const [x, z] of wheels) {
    if (detail) {
      parts.trim.push(cyl(r, tw, x, r, z, 'x', detail === 3 ? 6 : 12));
      if (detail === 2) {
        // Plain wheel faces for the small rear-view mirror.
        const side = Math.sign(x);
        parts.rim.push(new THREE.CircleGeometry(rimR, 10)
          .rotateY(side * Math.PI / 2).translate(x + side * (tw / 2 + 0.006), r, z));
      }
      continue;
    }
    const sx = Math.sign(x);
    parts.trim.push(cyl(r, tw, x, r, z, 'x', 18));
    // Slightly rounded sidewall shoulder
    parts.trim.push(cyl(r * 0.93, tw + 0.025, x, r, z, 'x', 18));
    const hub = () => [r, z];
    parts.rim.push(
      wheelSpinAttribute(
        rimDisc(rimR, designKey)
          .clone()
          .rotateY((sx * Math.PI) / 2)
          .translate(x + sx * (tw / 2 + 0.016), r, z),
        hub
      )
    );
    parts.rim.push(wheelSpinAttribute(cyl(r * 0.11, 0.03, x + sx * (tw / 2 + 0.012), r, z, 'x', 10), hub));
  }
}

// ---------------------------------------------------------------------------------------------
// Body style catalog (dimensions come from the gameplay spec, so hitboxes never change)
// u-values are fractions of the length, heights in metres.
// ---------------------------------------------------------------------------------------------
const STYLE_DEFS = {
  sedan: {
    axle: 0.31, r: 0.35, tw: 0.25, gc: 0.16, noseY: 0.7, beltY: 0.94, deckY: 0.95, lip: 0.035,
    aU: -0.2, rfU: -0.03, rrU: 0.16, cU: 0.33, cabinW: 0.84, tumble: 0.14, rearCurve: 0.35,
    grille: 'wide', frontBar: false, rearBar: true, exhaust: 'twin', twoTone: true,
  },
  fastback: {
    axle: 0.31, r: 0.35, tw: 0.25, gc: 0.15, noseY: 0.68, beltY: 0.93, deckY: 0.96, lip: 0.05,
    aU: -0.19, rfU: -0.02, rrU: 0.08, cU: 0.44, cabinW: 0.84, tumble: 0.15, rearCurve: 0.75,
    grille: 'closed', frontBar: true, rearBar: true, exhaust: null, twoTone: true,
  },
  coupe: {
    axle: 0.31, r: 0.34, tw: 0.27, gc: 0.13, noseY: 0.66, beltY: 0.86, deckY: 0.9, lip: 0.07,
    aU: -0.12, rfU: 0.03, rrU: 0.14, cU: 0.44, cabinW: 0.78, tumble: 0.18, rearCurve: 0.85,
    grille: 'sport', frontBar: false, rearBar: true, exhaust: 'quad', twoTone: true,
  },
  suv: {
    axle: 0.315, r: 0.38, tw: 0.27, gc: 0.22, noseY: 0.92, beltY: 1.08, deckY: 1.08, lip: 0.0,
    aU: -0.2, rfU: -0.08, rrU: 0.43, cU: 0.465, cabinW: 0.86, tumble: 0.1, rearCurve: 0.1,
    grille: 'wide', frontBar: false, rearBar: false, exhaust: 'twin', twoTone: true,
    rails: true, cladding: true, roofSpoiler: true,
  },
  crossover: {
    axle: 0.315, r: 0.37, tw: 0.26, gc: 0.2, noseY: 0.88, beltY: 1.05, deckY: 1.07, lip: 0.05,
    aU: -0.2, rfU: -0.07, rrU: 0.25, cU: 0.45, cabinW: 0.85, tumble: 0.12, rearCurve: 0.55,
    grille: 'closed', frontBar: true, rearBar: true, exhaust: null, twoTone: true, cladding: true,
  },
  van: {
    axle: 0.33, r: 0.37, tw: 0.26, gc: 0.2, noseY: 0.98, beltY: 1.12, deckY: 1.12, lip: 0.0,
    aU: -0.33, rfU: -0.2, rrU: 0.45, cU: 0.44, cabinW: 0.92, tumble: 0.05, rearCurve: 0,
    grille: 'wide', frontBar: false, rearBar: false, exhaust: null, twoTone: false, van: true,
  },
  truck: { truck: true, twoTone: false },
  // A8-style flagship saloon (online friend's car): long hood, Singleframe grille, chrome DLO,
  // OLED-style full-width rear bar. Only used by the multiplayer peer car.
  luxury: {
    axle: 0.29, r: 0.36, tw: 0.26, gc: 0.15, noseY: 0.76, beltY: 0.99, deckY: 1.0, lip: 0.03,
    aU: -0.17, rfU: -0.01, rrU: 0.19, cU: 0.345, cabinW: 0.84, tumble: 0.13, rearCurve: 0.3,
    grille: 'singleframe', frontBar: false, rearBar: true, exhaust: 'twin', twoTone: false,
    nose: 0.12, hx: 0.33, hw: 0.2, chrome: true, flare: true,
  },
};

export const LUXURY_SPEC = { type: 'luxury', length: 4.85, width: 1.94, height: 1.45 };

export const STYLE_VARIANTS = {
  sedan: ['sedan', 'fastback'],
  sport: ['coupe'],
  suv: ['suv', 'crossover'],
  van: ['van'],
  truck: ['truck'],
};

function newParts() {
  return {
    body: [], glass: [], trim: [], rim: [], cargo: [], head: [], tail: [],
    blinkL: [], blinkR: [], haloL: [], haloR: [], plate: [], glowF: [], glowR: [], flare: [],
    poolF: [], poolR: [],
  };
}

// Light the lamps throw on the road at night: a soft patch ahead of the headlights and a faint
// red one behind the tail lamps. They are flat quads just above the asphalt, merged into the
// car's glow mesh (so they cost no draw call) and drawn with the same soft-glow texture.
function roadPool(w, len, zCentre) {
  const g = new THREE.PlaneGeometry(w, len);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0.035, zCentre);
  return g;
}

function addRoadPools(P, frontZ, rearZ, width) {
  P.poolF.push(roadPool(width * 2.3, 17, frontZ - 6.5));
  // Two short pools line up with the tail lamps. They share the existing glow draw.
  for (const side of [-1, 1]) P.poolR.push(roadPool(width * 0.86, 3.9, rearZ + 1.1).translate(side * width * 0.31, 0, 0));
}

// Distant bodies reuse the same profiles and axle positions, with fewer curve
// samples and no small fittings. They are built once per silhouette, never per frame.
function profileOptions(bevel, detail) {
  if (!detail) return { bevel };
  return detail === 3 ? { bevel: 0, segs: 2 } : { bevel, bevelSegs: 1, segs: 3 };
}

function buildCar(spec, S, blackRoof, rimDesign, detail = 0) {
  const P = newParts();
  const L = spec.length;
  const W = spec.width;
  const H = spec.height;
  const f = -L / 2;
  const b = L / 2;
  const { r, tw, gc, noseY, beltY, deckY } = S;
  const ar = r + 0.045;
  const fw = -L * S.axle;
  const rw = L * S.axle;
  const aU = S.aU * L;
  const rfU = S.rfU * L;
  const rrU = S.rrU * L;
  const cU = S.cU * L;
  const bodyW = W * 0.98;
  const gBase = beltY - 0.04;
  const glassW = W * S.cabinW;
  const topW = glassW * (1 - S.tumble);
  const roofParts = blackRoof ? P.glass : P.body;
  const nose = S.nose ?? 0.2;

  // 1. Lower body: one rounded extrusion with real wheel arches, sloped hood, trunk lip
  const lower = extrudeSide(
    (s) => {
      s.moveTo(f + 0.18, gc);
      s.lineTo(fw - ar, gc);
      s.absarc(fw, r, ar, Math.PI, 0, true);
      s.lineTo(fw + ar, gc);
      s.lineTo(rw - ar, gc);
      s.absarc(rw, r, ar, Math.PI, 0, true);
      s.lineTo(rw + ar, gc);
      s.lineTo(b - 0.16, gc);
      s.quadraticCurveTo(b, gc, b, gc + 0.16);
      if (S.van) {
        s.lineTo(b, deckY);
      } else {
        s.lineTo(b, deckY - 0.14);
        s.quadraticCurveTo(b + 0.005, deckY + 0.01, b - 0.14, deckY + S.lip);
      }
      s.lineTo(cU, beltY);
      s.lineTo(aU, beltY);
      s.quadraticCurveTo((aU + f) / 2, beltY - (beltY - noseY) * 0.25, f + nose * 1.1, noseY);
      s.quadraticCurveTo(f + 0.01, noseY - 0.02, f, noseY - nose);
      s.lineTo(f, gc + 0.14);
      s.quadraticCurveTo(f, gc, f + 0.18, gc);
    },
    bodyW,
    profileOptions(0.05, detail)
  );
  // Normals are taken from the untapered extrusion: the side panels are single large polygons,
  // so tapered normals would smear into dark diagonal wedges across the fenders.
  const lowerBody = smooth(lower);
  deformX(lowerBody, (y, z) => {
    const end = smoothstep(0.72, 1.0, Math.abs(z) / b);
    const plan = 1 - (z < 0 ? 0.09 : 0.06) * end;
    const shoulder = 1 - 0.05 * smoothstep(beltY - 0.16, beltY + 0.02, y);
    const tuck = 1 - 0.035 * (1 - smoothstep(gc, gc + 0.18, y));
    return plan * shoulder * tuck;
  });
  P.body.push(lowerBody);

  // 2. Greenhouse: continuous dark glass band (blacked-out pillars) with tumblehome
  const glassTaper = (base) => (y) => 1 - S.tumble * clamp01((y - base) / (H - base));
  const greenhouse = extrudeSide(
    (s) => {
      const a0 = aU - 0.03;
      const cEnd = cU + 0.03;
      s.moveTo(a0, gBase);
      s.quadraticCurveTo(lerp(a0, rfU, 0.6), lerp(gBase, H, 0.72), rfU, H - 0.015);
      s.quadraticCurveTo((rfU + rrU) / 2, H + 0.035, rrU, H - 0.015);
      const cx = lerp((rrU + cEnd) / 2, rrU + (cEnd - rrU) * 0.3, S.rearCurve);
      const cy = lerp((H + gBase) / 2, H - 0.01, S.rearCurve);
      s.quadraticCurveTo(cx, cy, cEnd, gBase);
    },
    glassW,
    profileOptions(0.035, detail)
  );
  P.glass.push(smooth(deformX(greenhouse, glassTaper(gBase))));

  // Floating roof panel (body colour, or gloss black on two-tone cars)
  const r0 = rfU + 0.05;
  const r1 = rrU - 0.02;
  const roofCap = extrudeSide(
    (s) => {
      s.moveTo(r0, H - 0.05);
      s.lineTo(r0, H);
      s.quadraticCurveTo((r0 + r1) / 2, H + 0.05, r1, H);
      s.lineTo(r1, H - 0.05);
    },
    topW + 0.03,
    profileOptions(0.02, detail)
  );
  roofParts.push(smooth(roofCap));

  if (S.van) {
    // Cargo-van upper body behind the front doors (glass only up front)
    const p0 = -0.02 * L;
    const panel = extrudeSide(
      (s) => {
        s.moveTo(p0, gBase);
        s.lineTo(b, gBase);
        s.lineTo(b, H - 0.12);
        s.quadraticCurveTo(b, H, b - 0.12, H);
        s.lineTo(p0, H);
      },
      glassW + 0.03,
      profileOptions(0.03, detail)
    );
    P.body.push(smooth(deformX(panel, glassTaper(gBase))));
  }

  // 3. Wheels, wheel-well liners, sills
  const wx = W / 2 - tw / 2 - 0.035;
  addWheels(
    P,
    [[-wx, fw], [wx, fw], [-wx, rw], [wx, rw]],
    r,
    tw,
    rimDesign,
    detail
  );
  const linerW = 2 * (wx - tw / 2) - 0.02;
  [fw, rw].forEach((az) => {
    P.trim.push(box(linerW, ar + 0.05, ar * 1.9, 0, r - 0.05 + (ar + 0.05) / 2, az));
  });
  if (detail) {
    P.glass.push(box(W * 0.54, 0.17, 0.06, 0, gc + 0.21, f + 0.01));
    if (S.van) {
      for (const side of [-1, 1]) P.glass.push(box(W * 0.36, 0.42, 0.02, side * W * 0.2, 1.62, b + 0.003));
    }
    P.trim.push(box(W * 0.8, 0.1, 0.12, 0, gc + 0.06, b - 0.04));
    return P;
  }
  const sillLen = rw - fw - 2 * ar - 0.06;
  [-1, 1].forEach((sx) => {
    P.trim.push(box(0.03, 0.08, sillLen, sx * (bodyW * 0.965) / 2, gc + 0.04, 0));
  });

  if (S.cladding) {
    // Black SUV cladding: arch flares + lower door band + bumper skirts
    const flareRing = (cz) =>
      extrudeSide(
        (s) => {
          const outer = arcPts(ar + 0.07, Math.PI, 0, 10).map(([x, y]) => [cz + x, r + y]);
          const inner = arcPts(ar, 0, Math.PI, 10).map(([x, y]) => [cz + x, r + y]);
          polyPath(s, outer.concat(inner));
        },
        0.05,
        { bevel: 0.012, bevelSegs: 1 }
      );
    [-1, 1].forEach((sx) => {
      [fw, rw].forEach((cz) => {
        P.trim.push(flareRing(cz).translate(sx * (bodyW / 2 - 0.012), 0, 0));
      });
      P.trim.push(box(0.03, 0.14, sillLen + 0.02, sx * (bodyW * 0.965 / 2 + 0.006), gc + 0.12, 0));
    });
    P.trim.push(box(W * 0.9, 0.13, 0.08, 0, gc + 0.07, f + 0.05));
    P.trim.push(box(W * 0.9, 0.13, 0.08, 0, gc + 0.07, b - 0.05));
  }

  // 4. Side mirrors with LED repeaters
  const mx = glassW / 2 + 0.1;
  const my = beltY + 0.07;
  const mz = aU + 0.2;
  [-1, 1].forEach((sx) => {
    P.body.push(rbox(0.2, 0.1, 0.12, sx * mx, my, mz, 0.04));
    P.trim.push(box(0.12, 0.03, 0.05, sx * (glassW / 2 + 0.02), my - 0.03, mz + 0.02));
    (sx < 0 ? P.blinkL : P.blinkR).push(box(0.13, 0.014, 0.03, sx * (mx + 0.01), my - 0.045, mz - 0.04));
  });

  if (S.chrome) {
    // Chrome window-line (DLO) trim + flush door handles
    [-1, 1].forEach((sx) => {
      P.rim.push(box(0.012, 0.02, (cU - aU) * 0.92, sx * (glassW / 2 + 0.004), beltY + 0.012, (aU + cU) / 2));
      [-0.06 * L, 0.12 * L].forEach((hz) => {
        P.rim.push(box(0.015, 0.025, 0.16, sx * W * 0.478, beltY - 0.08, hz));
      });
    });
  }

  // 5. Roof details
  P.glass.push(rbox(0.055, 0.065, 0.17, 0, H + 0.04, rrU - 0.2, 0.025)); // shark-fin antenna
  if (S.rails) {
    [-1, 1].forEach((sx) => {
      P.trim.push(box(0.035, 0.035, (rrU - rfU) * 0.9, sx * (topW / 2 - 0.04), H + 0.035, (rfU + rrU) / 2));
    });
  }
  if (S.roofSpoiler || S.van) {
    roofParts.push(rbox(topW * 0.94, 0.04, 0.2, 0, H + 0.005, rrU + 0.04, 0.015));
  }

  // 6. FRONT (-Z): slim matrix-LED headlights, DRL signature, grille / closed EV nose
  const yH = noseY - 0.1;
  const hx = W * (S.hx ?? 0.3);
  const hw = W * (S.hw ?? 0.2);
  [-1, 1].forEach((sx) => {
    P.glass.push(box(hw + 0.04, 0.12, 0.06, sx * hx, yH - 0.03, f + 0.04));
    P.head.push(box(hw, 0.036, 0.07, sx * hx, yH, f + 0.02));
    P.head.push(box(0.03, 0.08, 0.07, sx * (hx + hw / 2 - 0.015), yH - 0.05, f + 0.025));
    const fbx = sx * (hx - hw / 2 + 0.08);
    (sx < 0 ? P.blinkL : P.blinkR).push(box(0.18, 0.055, 0.065, fbx, yH - 0.075, f + 0.028));
    (sx < 0 ? P.haloL : P.haloR).push(...blinkerHalo(1.2, 0.7, fbx, yH - 0.075, f - 0.08, true));
    P.glowF.push(quad(1.1, 0.55, sx * hx, yH - 0.02, f - 0.07, true));
    if (S.flare) P.flare.push(quad(2.4, 1.3, sx * hx, yH - 0.02, f - 0.1, true));
    if (S.chrome) P.head.push(box(hw * 0.8, 0.014, 0.07, sx * hx, yH - 0.035, f + 0.022)); // matrix row
  });
  if (S.frontBar) {
    P.head.push(box(2 * hx - hw, 0.016, 0.07, 0, yH + 0.004, f + 0.025));
  }

  const faceBot = gc + 0.12;
  const faceTop = noseY - 0.14;
  const grilleY = lerp(faceBot, faceTop, 0.45);
  const grilleH = (faceTop - faceBot) * 0.55;
  if (S.grille === 'wide') {
    P.glass.push(rbox(W * 0.52, grilleH, 0.06, 0, grilleY, f + 0.01, 0.025));
    P.rim.push(box(W * 0.54, 0.012, 0.02, 0, grilleY + grilleH / 2 + 0.008, f - 0.012));
  } else if (S.grille === 'sport') {
    P.glass.push(rbox(W * 0.4, grilleH * 0.8, 0.06, 0, grilleY - 0.02, f + 0.01, 0.025));
    [-1, 1].forEach((sx) => {
      P.glass.push(rbox(W * 0.18, grilleH * 0.9, 0.06, sx * W * 0.34, grilleY - 0.03, f + 0.012, 0.025));
    });
  } else if (S.grille === 'singleframe') {
    // Octagonal Singleframe grille: piano-black mesh, chrome surround, vertical chrome slats
    const gTop = noseY - 0.08;
    const gBot = gc + 0.1;
    const gh = gTop - gBot;
    const outline = [
      [-0.21, 1], [0.21, 1], [0.28, 0.85], [0.31, 0.42], [0.26, 0.08],
      [0.21, 0], [-0.21, 0], [-0.26, 0.08], [-0.31, 0.42], [-0.28, 0.85],
    ];
    const grillePanel = (scale, depth, frontZ) => {
      const cy = gBot + gh / 2;
      const pts = outline.map(([x, t]) => [x * W * scale, cy + (gBot + t * gh - cy) * scale]);
      const g = new THREE.ExtrudeGeometry(polyPath(new THREE.Shape(), pts), {
        depth,
        steps: 1,
        bevelEnabled: false,
      });
      g.translate(0, 0, frontZ);
      return g;
    };
    P.glass.push(grillePanel(1, 0.08, f - 0.02));
    P.rim.push(grillePanel(1.07, 0.08, f - 0.012));
    for (let k = -4; k <= 4; k++) {
      P.rim.push(box(0.012, gh * 0.76, 0.012, k * W * 0.055, gBot + gh * 0.5, f - 0.026));
    }
    [-1, 1].forEach((sx) => {
      P.glass.push(rbox(W * 0.16, 0.1, 0.06, sx * W * 0.4, gc + 0.17, f + 0.012, 0.02));
    });
    P.rim.push(box(W * 0.62, 0.012, 0.02, 0, gc + 0.075, f + 0.02));
  } else {
    P.glass.push(rbox(W * 0.6, 0.09, 0.06, 0, faceBot + 0.04, f + 0.012, 0.02));
  }
  if (!S.cladding) {
    P.trim.push(box(W * 0.84, 0.05, 0.1, 0, gc + 0.03, f + 0.06)); // front splitter
  }
  const frontPlateY =
    S.grille === 'closed'
      ? faceBot + 0.14
      : S.grille === 'singleframe'
        ? gc + 0.1 + (noseY - 0.18 - gc) * 0.35
        : grilleY;
  P.plate.push(quad(0.52, 0.12, 0, frontPlateY, f - 0.036, true));

  // 7. REAR (+Z): full-width light bar, L-shaped LED clusters, smoked panel, diffuser
  if (S.van) {
    [-1, 1].forEach((sx) => {
      const lx = sx * W * 0.45;
      P.glass.push(box(0.1, 0.5, 0.04, lx, 0.95, b - 0.005));
      P.tail.push(box(0.07, 0.4, 0.05, lx, 1.0, b + 0.004));
      (sx < 0 ? P.blinkL : P.blinkR).push(box(0.1, 0.16, 0.05, lx, 0.71, b + 0.006));
      (sx < 0 ? P.haloL : P.haloR).push(...blinkerHalo(1.3, 0.9, lx, 0.71, b + 0.07));
      P.glass.push(box(W * 0.36, 0.42, 0.02, sx * W * 0.2, 1.62, b + 0.003));
      P.glowR.push(quad(0.6, 0.8, lx, 0.95, b + 0.06));
    });
    P.trim.push(box(0.02, 1.05, 0.012, 0, 1.28, b + 0.004));
    P.tail.push(box(0.36, 0.03, 0.03, 0, H - 0.06, b + 0.004));
    P.trim.push(box(W * 0.94, 0.14, 0.1, 0, gc + 0.06, b - 0.03));
    P.plate.push(quad(0.52, 0.12, 0, 0.55, b + 0.008));
    P.trim.push(box(0.56, 0.15, 0.01, 0, 0.55, b + 0.002));
  } else {
    const yT = deckY - 0.12;
    const tx = W * 0.33;
    const tw2 = W * 0.22;
    if (S.rearBar) {
      P.glass.push(box(W * 0.86, 0.085, 0.05, 0, yT, b - 0.008)); // smoked band behind the bar
      P.tail.push(box(2 * tx - tw2 + 0.02, 0.02, 0.05, 0, yT + 0.008, b + 0.003));
    }
    [-1, 1].forEach((sx) => {
      if (!S.rearBar) P.glass.push(box(tw2 + 0.05, 0.11, 0.05, sx * tx, yT - 0.01, b - 0.008));
      P.tail.push(box(tw2, 0.045, 0.05, sx * tx, yT + 0.008, b + 0.004));
      P.tail.push(box(0.035, 0.1, 0.05, sx * (tx + tw2 / 2 - 0.0175), yT - 0.03, b + 0.002));
      // Outer corner, under the tail lamp, so the amber never blends into the red bar
      const rbx = sx * (tx + tw2 / 2 - 0.15);
      (sx < 0 ? P.blinkL : P.blinkR).push(box(0.22, 0.065, 0.05, rbx, yT - 0.05, b + 0.006));
      (sx < 0 ? P.haloL : P.haloR).push(...blinkerHalo(1.4, 0.8, rbx, yT - 0.05, b + 0.07));
      P.glowR.push(quad(0.85, 0.46, sx * tx, yT, b + 0.06));
    });
    // Third brake light on top of the rear glass
    P.tail.push(box(topW * 0.32, 0.022, 0.035, 0, H - 0.025, rrU + 0.012));

    const plateY = lerp(gc + 0.16, deckY - 0.14, 0.35);
    P.plate.push(quad(0.52, 0.12, 0, plateY, b + 0.008));
    P.trim.push(box(0.56, 0.15, 0.01, 0, plateY, b + 0.002));
    P.trim.push(box(W * 0.8, 0.1, 0.12, 0, gc + 0.06, b - 0.04)); // diffuser

    if (S.chrome) P.rim.push(box(W * 0.66, 0.014, 0.02, 0, yT - 0.07, b + 0.006));

    if (S.exhaust === 'twin') {
      [-1, 1].forEach((sx) => P.rim.push(box(0.17, 0.05, 0.04, sx * W * 0.3, gc + 0.07, b + 0.01)));
    } else if (S.exhaust === 'quad') {
      [-0.36, -0.27, 0.27, 0.36].forEach((k) => P.rim.push(cyl(0.042, 0.08, k * W, gc + 0.07, b, 'z', 12)));
    }
  }

  addRoadPools(P, f, b, W);
  return P;
}

function buildTruck(spec, rimDesign, detail = 0) {
  const P = newParts();
  const L = spec.length;
  const W = spec.width;
  const H = spec.height;
  const f = -L / 2;
  const b = L / 2;
  const r = 0.5;
  const tw = 0.32;
  const gc = 0.5;
  const ar = r + 0.06;
  const fw = f + 1.0;
  const cabRear = f + 2.1;
  const cabW = W * 0.96;
  const roofTaper = (y) => 1 - 0.05 * smoothstep(2.3, 2.66, y);

  // Modern cab-over tractor cab
  const cab = extrudeSide(
    (s) => {
      s.moveTo(f + 0.12, gc);
      s.lineTo(fw - ar, gc);
      s.absarc(fw, r, ar, Math.PI, 0, true);
      s.lineTo(cabRear, gc);
      s.lineTo(cabRear, 2.66);
      s.lineTo(f + 0.36, 2.66);
      s.quadraticCurveTo(f + 0.14, 2.65, f + 0.12, 2.42);
      s.lineTo(f + 0.02, 1.15);
      s.quadraticCurveTo(f, 1.0, f, 0.85);
      s.lineTo(f, gc + 0.12);
      s.quadraticCurveTo(f, gc, f + 0.12, gc);
    },
    cabW,
    profileOptions(0.07, detail)
  );
  P.body.push(smooth(deformX(cab, roofTaper)));

  // Wrap-around windscreen + side windows
  const glass = extrudeSide(
    (s) => {
      s.moveTo(f + 0.045, 1.6);
      s.lineTo(f + 0.105, 2.38);
      s.lineTo(cabRear - 0.62, 2.38);
      s.lineTo(cabRear - 0.62, 1.6);
    },
    cabW + 0.014,
    profileOptions(0, detail)
  );
  P.glass.push(deformX(glass, roofTaper));

  // Roof wind deflector up to the box height
  const deflector = extrudeSide(
    (s) => {
      s.moveTo(cabRear - 1.3, 2.6);
      s.quadraticCurveTo(cabRear - 0.45, 2.64, cabRear - 0.02, H - 0.03);
      s.lineTo(cabRear + 0.1, H - 0.03);
      s.lineTo(cabRear + 0.1, 2.6);
    },
    W * 0.9,
    profileOptions(0.04, detail)
  );
  P.body.push(smooth(deflector));

  // Cargo box with body-colour livery stripes
  const boxStart = cabRear + 0.15;
  const boxLen = b - boxStart;
  const boxZ = (b + boxStart) / 2;
  P.cargo.push(detail ? box(W, H - 1.1, boxLen, 0, (H + 1.1) / 2, boxZ)
    : rbox(W, H - 1.1, boxLen, 0, (H + 1.1) / 2, boxZ, 0.06));
  P.body.push(box(W + 0.012, 0.2, boxLen - 0.3, 0, 1.38, boxZ));
  P.body.push(box(W + 0.012, 0.05, boxLen - 0.3, 0, 1.56, boxZ));

  // Chassis, side guards, aluminium tank
  P.trim.push(box(W * 0.72, 0.26, L - 0.9, 0, 0.78, 0.2));
  [-1, 1].forEach((sx) => P.trim.push(box(0.04, 0.16, 4.2, sx * (W / 2 - 0.08), 0.72, -0.48)));
  if (!detail) P.rim.push(cyl(0.28, 1.0, -(W / 2 - 0.38), 0.8, -1.6, 'z', 16));

  // Wheels: steering axle + tandem rear axle
  const wx = W / 2 - tw / 2 - 0.04;
  const rearA = b - 1.95;
  const rearB = b - 0.9;
  addWheels(
    P,
    [[-wx, fw], [wx, fw], [-wx, rearA], [wx, rearA], [-wx, rearB], [wx, rearB]],
    r,
    tw,
    rimDesign,
    detail
  );

  if (detail) {
    P.glass.push(box(W * 0.62, 0.42, 0.05, 0, 1.3, f + 0.01));
    P.trim.push(box(W * 0.92, 0.18, 0.06, 0, 0.92, b - 0.04));
    return P;
  }

  // Front: grille with chrome slats, LED headlights, bumper, mirrors
  P.glass.push(rbox(W * 0.62, 0.42, 0.05, 0, 1.3, f + 0.01, 0.03));
  [1.17, 1.3, 1.43].forEach((y) => P.rim.push(box(W * 0.6, 0.025, 0.02, 0, y, f - 0.02)));
  P.trim.push(box(W * 0.97, 0.22, 0.12, 0, 0.62, f + 0.04));
  [-1, 1].forEach((sx) => {
    P.glass.push(box(0.42, 0.16, 0.05, sx * 0.8, 0.86, f + 0.01));
    P.head.push(box(0.36, 0.035, 0.05, sx * 0.8, 0.9, f - 0.005));
    P.head.push(box(0.03, 0.09, 0.05, sx * 0.995, 0.85, f - 0.004));
    (sx < 0 ? P.blinkL : P.blinkR).push(box(0.12, 0.08, 0.05, sx * 1.07, 0.82, f - 0.002));
    (sx < 0 ? P.haloL : P.haloR).push(...blinkerHalo(1.3, 0.8, sx * 1.07, 0.82, f - 0.08, true));
    P.glowF.push(quad(1.3, 0.65, sx * 0.8, 0.88, f - 0.08, true));
    P.trim.push(box(0.25, 0.03, 0.03, sx * (cabW / 2 + 0.1), 2.05, f + 0.35));
    P.trim.push(rbox(0.07, 0.42, 0.2, sx * (cabW / 2 + 0.22), 1.95, f + 0.35, 0.025));
  });
  P.plate.push(quad(0.52, 0.12, 0, 0.62, f - 0.028, true));

  // Rear: doors, lock bars, light bracket, underrun bar, marker lamps
  P.trim.push(box(0.025, H - 1.25, 0.012, 0, (H + 1.1) / 2, b + 0.005));
  [-0.85, -0.3, 0.3, 0.85].forEach((x) => P.rim.push(box(0.03, H - 1.4, 0.03, x, (H + 1.1) / 2, b + 0.015)));
  P.trim.push(box(W * 0.92, 0.18, 0.06, 0, 0.92, b - 0.04));
  P.trim.push(box(W * 0.92, 0.12, 0.1, 0, 0.55, b - 0.05));
  [-1, 1].forEach((sx) => {
    P.tail.push(box(0.3, 0.07, 0.04, sx * 0.8, 0.94, b));
    (sx < 0 ? P.blinkL : P.blinkR).push(box(0.16, 0.12, 0.04, sx * 1.04, 0.94, b));
    (sx < 0 ? P.haloL : P.haloR).push(...blinkerHalo(1.5, 0.9, sx * 1.04, 0.94, b + 0.07));
    P.tail.push(box(0.18, 0.035, 0.03, sx * (W / 2 - 0.15), H - 0.07, b + 0.01));
    P.glowR.push(quad(0.9, 0.45, sx * 0.8, 0.94, b + 0.06));
  });
  P.plate.push(quad(0.52, 0.12, 0, 0.72, b + 0.005));

  addRoadPools(P, f, b, W);
  return P;
}

// Merged geometry per (style, roof, rim design) – shared by every car using that combination
const geometryCache = new Map();
function getStyleGeometry(spec, style, blackRoof, rimDesign) {
  const key = `${spec.type}|${style}|${blackRoof ? 1 : 0}|${rimDesign}`;
  if (geometryCache.has(key)) return geometryCache.get(key);
  const S = STYLE_DEFS[style];
  const P = S.truck ? buildTruck(spec, rimDesign) : buildCar(spec, S, blackRoof, rimDesign);
  // Chrome and exhaust tips share the rim mesh: they get an empty `spin` so they stay put
  for (const g of P.rim) if (!g.attributes.spin) wheelSpinAttribute(g, () => null);
  const out = finishLights(mergeParts(P));
  // Match converted model attribute signatures so procedural and 3D traffic cars batch together
  out.body = ensureIndexed(out.body);
  out.glass = ensureIndexed(out.glass);
  out.trim = colorizeGeometry(out.trim, 0x15171c);
  out.rim = ensureIndexed(out.rim);
  out.rimVariants = RIM_COLOR_HEXES.map((hex) => colorizeGeometry(out.rim, hex));
  if (out.cargo) out.cargoVariants = CARGO_COLOR_HEXES.map((hex) => colorizeGeometry(out.cargo, hex));
  geometryCache.set(key, out);
  return out;
}

// Each list of parts merged into one geometry (textured quads keep their UVs)
function mergeParts(P) {
  const out = {};
  for (const k of Object.keys(P)) {
    out[k] = merge(P[k], k === 'plate' || k.startsWith('glow') || k.startsWith('halo') || k === 'flare' || k.startsWith('pool'));
  }
  return out;
}

// Geometry of a converted car model for createTrafficVehicle, in the layout getStyleGeometry
// returns. `parts` are the model's own meshes (body, glass, trim, rim, head, tail; see
// tools/convert-traffic.mjs) and `info` what was measured on it: wheels, lamp and plate anchors.
// Everything the model does not bring is added here the way the procedural cars have it:
// blinkers, night glows, number plates and the light on the road.
export function createModelGeometry(parts, info) {
  const P = newParts();
  const front = -info.length / 2;
  const rear = info.length / 2;
  [-1, 1].forEach((sx) => {
    const [hx, hy, hz] = info.head.centre;
    const [tx, ty, tz] = info.tail.centre;
    P.glowF.push(quad(1.1, 0.55, sx * hx, hy, hz - 0.07, true));
    P.glowR.push(quad(0.85, 0.46, sx * tx, ty, tz + 0.06));
    const [fx, fy, fz] = info.head.outer;
    const [rx, ry, rz] = info.tail.outer;
    const blink = sx < 0 ? P.blinkL : P.blinkR;
    const halo = sx < 0 ? P.haloL : P.haloR;
    blink.push(box(0.16, 0.05, 0.05, sx * fx, fy, fz + 0.01));
    blink.push(box(0.16, 0.05, 0.05, sx * rx, ry, rz - 0.01));
    halo.push(...blinkerHalo(1.2, 0.7, sx * fx, fy, fz - 0.08, true));
    halo.push(...blinkerHalo(1.4, 0.8, sx * rx, ry, rz + 0.07));
  });
  P.plate.push(quad(0.52, 0.12, 0, info.plateFront[0], info.plateFront[1] - 0.012, true));
  P.plate.push(quad(0.52, 0.12, 0, info.plateRear[0], info.plateRear[1] + 0.012));
  addRoadPools(P, front, rear, info.width);

  const out = mergeParts(P);
  out.id = info.id;
  out.body = parts.body;
  out.glass = parts.glass;
  out.trim = parts.trim;
  // Rims, hubs and brake discs turn: every metal vertex inside a wheel
  const hubOf = (x, y, z) => {
    const w = info.wheels.find((wh) => x >= wh.x0 && x <= wh.x1 && Math.hypot(y - wh.y, z - wh.z) < wh.r);
    return w ? [w.y, w.z] : null;
  };
  out.rim = bakedRims(wheelSpinAttribute(parts.rim, hubOf), info.wheels);
  // Lamps are lit by vertex colour (finishLights): only their shape is taken from the model
  const lamp = (g) => {
    const lampGeo = g.clone();
    for (const name of Object.keys(lampGeo.attributes)) {
      if (name !== 'position' && name !== 'normal') lampGeo.deleteAttribute(name);
    }
    return ensureIndexed(lampGeo);
  };
  out.head = lamp(parts.head);
  out.tail = lamp(parts.tail);
  finishLights(out);
  tintTailLenses(out.lamps, out.tail, info.lens?.[0]);

  // The same car in a quarter of the triangles, for when it is far away (`<part>_far` in the
  // file, see tools/convert-traffic.mjs).
  const farParts = ['body', 'glass', 'trim', 'rim', 'head', 'tail'].map((name) => parts[`${name}_far`]);
  if (farParts.every(Boolean)) {
    const [body, glass, trim, rim, head, tail] = farParts;
    const far = { head: lamp(head), tail: lamp(tail) };
    out.far = {
      body,
      glass,
      trim,
      rim: metalUV(wheelSpinAttribute(rim, hubOf)),
      lamps: [LIGHT_COLORS.day, LIGHT_COLORS.night].map((c) =>
        [c.tail, c.brake].map((tailHex) => painted([[far.head, c.head], [far.tail, tailHex]]))
      ),
    };
    tintTailLenses(out.far.lamps, far.tail, info.lens?.[1]);
  }
  return out;
}

// painted() merges headlights first, then tail lights. Modulate only the latter
// once at load time. Full brake brightness and old GLBs without a bake stay intact.
function tintTailLenses(lamps, tail, encoded) {
  if (!encoded) return;
  const light = atob(encoded);
  if (light.length !== tail.attributes.position.count) return;
  for (const [night, states] of lamps.entries()) {
    const color = states[0].attributes.color;
    const offset = color.count - light.length;
    for (let i = 0; i < light.length; i++) {
      const k = offset + i;
      const gain = 1 + (light.charCodeAt(i) / 128 - 1) * (night ? 0.34 : 1);
      color.setXYZ(k, Math.min(1, color.getX(k) * gain), color.getY(k) * gain, color.getZ(k) * gain);
    }
  }
}

// One copy of the lamps per light state, [night][braking], and of the glows per [braking]:
// a car switches lights by swapping geometry, all cars sharing one material. A glow's opacity
// is folded into its colour (the same thing under additive blending). `out` holds the merged
// head / tail lamps, front / rear glows and road pools.
export function finishLights(out) {
  out.lamps = [LIGHT_COLORS.day, LIGHT_COLORS.night].map((c) =>
    [c.tail, c.brake].map((tail) => painted([[out.head, c.head], [out.tail, tail]]))
  );
  out.glows = [
    [0xff2032, 0.7, 0.09],
    [0xff3043, 1.0, 0.26],
  ].map(([rear, k, pool]) =>
    painted([
      [out.glowF, 0xe4eeff, 0.95],
      [out.glowR, rear, k],
      [out.poolF, 0xfff0d2, 0.24],
      [out.poolR, rear, pool],
    ])
  );
  return out;
}

// ---------------------------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------------------------
// Amber halo around each blinker's lamps: a child of the blinker mesh, so it flashes with it and
// costs a draw call only while that blinker is lit
// Wide soft glow plus a bright core, so a lit blinker reads from far away, day and night
function blinkerHalo(w, h, x, y, z, facingFront = false) {
  return [quad(w, h, x, y, z, facingFront), quad(w * 0.4, h * 0.45, x, y, z + (facingFront ? -0.01 : 0.01), facingFront)];
}

function addBlinkerHalo(blinker, haloGeo) {
  if (!blinker || !haloGeo) return;
  const halo = new THREE.Mesh(haloGeo, shared().glowAmber);
  halo.renderOrder = 2;
  blinker.add(halo);
}

// Per-car paint (colour is synced in multiplayer). No clear-coat layer: it is one of the most
// expensive lighting terms and there can be 24 cars on screen.
function createPaintMaterial(paintHex, distantColor) {
  const mat = followSceneEnvironment(new THREE.MeshStandardMaterial({ envMapIntensity: 1.15 }));
  mat.distantColor = distantColor;
  applyPaint(mat, paintHex);
  return mat;
}

const distantBodies = new Map();
function distantBody(spec, style, blackRoof, detail) {
  const key = [style, blackRoof, spec.length, spec.width, spec.height, detail].join('|');
  if (distantBodies.has(key)) return distantBodies.get(key);
  const S = STYLE_DEFS[style];
  const parts = S.truck ? buildTruck(spec, null, detail) : buildCar(spec, S, blackRoof, null, detail);
  const body = {
    body: ensureIndexed(merge(parts.body)),
    glass: ensureIndexed(merge(parts.glass)),
    trim: colorizeGeometry(merge(parts.trim), 0x15171c),
  };
  if (detail === 2) body.rim = wheelSpinAttribute(colorizeGeometry(merge(parts.rim), 0x90959c), () => null);
  if (parts.cargo.length) {
    const cargo = merge(parts.cargo);
    body.cargoVariants = CARGO_COLOR_HEXES.map((hex) => colorizeGeometry(cargo, hex));
  }
  // One lit silhouette without environment reflections for distant traffic.
  // Dark glass and tyres multiply the instance's paint colour.
  body.shell = mergeGeometries([
    colorizeGeometry(body.body, 0xffffff), colorizeGeometry(body.glass, 0x404654), body.trim,
  ]);
  distantBodies.set(key, body);
  return body;
}

const DISTANCES = {
  balanced: [25, 60, 120],
  performance: [12, 35, 75],
  high: [70, 140, 240],
};

// A small return margin prevents repeated swaps when following another car.
export function trafficDetail(distance, previous, quality = 'balanced', speedKmh = 140) {
  const limits = DISTANCES[quality];
  // Interpolate around the speed bands; keep the other presets predictable.
  let near = limits[0];
  if (quality === 'balanced') {
    near = speedKmh < 180 ? Math.min(30, 30 - (speedKmh - 100) / 8) : Math.max(15, 20 - (speedKmh - 180) / 14);
  }
  let level = previous;
  while (level < 3 && distance >= (level === 0 ? near : limits[level])) level++;
  while (level > 0 && distance < (level === 1 ? near : limits[level - 1]) - 3) level--;
  return level;
}

// `model` is the geometry of a converted car model (src/trafficModels.js), in the same layout as
// getStyleGeometry returns; without it the car is one of the procedural body styles.
export function createTrafficVehicle(spec, index, variant, paintHex, model = null) {
  const m = shared();
  const styles = STYLE_VARIANTS[spec.type] || ['sedan'];
  const style = model ? model.id : styles[variant % styles.length];
  const S = model ? {} : STYLE_DEFS[style];
  const blackRoof = Boolean(S.twoTone) && index % 3 === 1;
  const rimDesign = S.truck ? 'multi' : RIM_DESIGN_KEYS[(index + variant) % RIM_DESIGN_KEYS.length];
  const geo = model || getStyleGeometry(spec, style, blackRoof, rimDesign);

  const farPaint = new THREE.MeshLambertMaterial({ vertexColors: true });
  const bodyMat = createPaintMaterial(paintHex, farPaint.color);

  // `group` is placed on the road and turned by the traffic; `body` inside it rolls, pitches and
  // bobs on its suspension. The glows and road pools stay level with the road.
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const add = (g, mat, parent = body) => {
    if (!g) return null;
    const mesh = new THREE.Mesh(g, mat);
    parent.add(mesh);
    return mesh;
  };

  // Drawn in batches (drawBatcher.js): the bodies differ only in colour, the lamps and glows
  // switch between these geometries
  const bodyMesh = add(geo.body, bodyMat);
  bodyMesh.userData.batchTint = true;
  const glassMesh = add(geo.glass, m.glass);
  const trimMesh = add(geo.trim, m.modelTrim);
  const rimGeo = model
    ? geo.rim
    : geo.rimVariants[S.truck ? 0 : (index * 7 + variant) % geo.rimVariants.length];
  const cargoMesh = geo.cargoVariants && add(geo.cargoVariants[index % geo.cargoVariants.length], m.cargo);
  const plateMesh = add(plateVariant(geo.plate, index % PLATE_TEXTS.length), m.trafficPlate);
  const rimMesh = add(metalUV(rimGeo), m.modelMetal);
  const lamps = add(geo.lamps[0][0], m.lamps);
  const leftBlinker = add(geo.blinkL, m.amber);
  const rightBlinker = add(geo.blinkR, m.amber);
  addBlinkerHalo(leftBlinker, geo.haloL);
  addBlinkerHalo(rightBlinker, geo.haloR);
  const glows = add(geo.glows[0], m.glows, group);
  leftBlinker.visible = false;
  rightBlinker.visible = false;
  if (glows) {
    glows.visible = false;
    glows.renderOrder = 2;
  }

  const silhouette = styles[variant % styles.length];
  const roof = Boolean(STYLE_DEFS[silhouette].twoTone) && index % 3 === 1;
  const standard = model ? getStyleGeometry(spec, silhouette, roof, rimDesign) : geo;
  const low = distantBody(spec, silhouette, roof, 2);
  const tiny = distantBody(spec, silhouette, roof, 3);
  const medium = geo.far || low;
  const shell = add(low.shell, farPaint);
  shell.userData.batchTint = true;
  shell.userData.batchGeometries = [low.shell, tiny.shell];
  shell.visible = false;
  // Keep the material and attribute layout stable so all levels share the same batches.
  const parts = [];
  const register = (mesh, mid, far, last) => {
    const variants = [mesh.geometry, mid, far, last];
    mesh.userData.batchGeometries = variants;
    parts.push({ mesh, variants });
  };
  for (const [mesh, key] of [[bodyMesh, 'body'], [glassMesh, 'glass'], [trimMesh, 'trim']]) {
    register(mesh, medium[key], low[key], tiny[key]);
  }
  if (cargoMesh) {
    const slot = index % geo.cargoVariants.length;
    register(cargoMesh, low.cargoVariants[slot], low.cargoVariants[slot], tiny.cargoVariants[slot]);
  }
  if (model) {
    // Keep the turn signals on the matching silhouette, including their night halos.
    for (const [mesh, key] of [[leftBlinker, 'blinkL'], [rightBlinker, 'blinkR'],
      [leftBlinker.children[0], 'haloL'], [rightBlinker.children[0], 'haloR']]) {
      register(mesh, mesh.geometry, standard[key], standard[key]);
    }
  }
  if (model && plateMesh) {
    const plate = plateVariant(standard.plate, index % PLATE_TEXTS.length);
    register(plateMesh, plateMesh.geometry, plate, plate);
  }
  if (rimMesh) register(rimMesh, geo.far?.rim || rimGeo, metalUV(low.rim), low.rim);
  if (glows) glows.userData.batchGeometries = model ? [...geo.glows, ...standard.glows] : geo.glows;
  const lightSets = [geo, geo.far || geo, standard, standard];
  lamps.userData.batchGeometries = [...new Set(lightSets.flatMap((set) => set.lamps.flat()))];

  let braking = false;
  let night = false;
  let detail = 0;
  let drawn = 0;
  skipHiddenTransforms(group);
  cacheVehicleParts(group, null, true);
  const showLights = () => {
    lamps.geometry = lightSets[drawn].lamps[night ? 1 : 0][braking ? 1 : 0];
    if (glows) glows.geometry = (drawn >= 2 ? standard : geo).glows[braking ? 1 : 0];
  };
  const drawLevel = (level) => {
    if (drawn === level) return;
    drawn = level;
    for (const { mesh, variants } of parts) mesh.geometry = variants[level];
    showLights();
  };
  return {
    group,
    body,
    style,
    bodyMat,
    leftBlinker,
    rightBlinker,
    setBraking(isBraking) {
      if (isBraking === braking) return;
      braking = isBraking;
      showLights();
    },
    setNight(isNight) {
      night = isNight;
      if (glows) glows.visible = isNight && detail < 2;
      showLights();
    },
    setDistance(distM, quality = 'balanced', speedKmh) {
      detail = trafficDetail(distM, detail, quality, speedKmh);
      drawLevel(detail);
      const simplified = quality !== 'high' && detail >= 2;
      shell.visible = simplified;
      shell.geometry = detail === 3 ? tiny.shell : low.shell;
      bodyMesh.visible = glassMesh.visible = trimMesh.visible = !simplified;
      if (plateMesh) plateMesh.visible = distM < PLATE_RANGE;
      if (rimMesh) rimMesh.visible = detail < 2 && distM < (quality === 'high' ? 140 : 50);
      if (glows) glows.visible = night && detail < 2;
    },
    // Only swap geometries here: the batcher reuses visibility across both passes.
    setMirrorDetail(on) {
      drawLevel(on ? Math.max(2, detail) : detail);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Online friend's car: A8-style flagship saloon with its own light materials
// (braking / high-beam / night are driven by the peer's synced state)
// ---------------------------------------------------------------------------------------------
export function createLuxurySedan({ paintHex = 0xd6182c, metalness = 0.82, roughness = 0.2 } = {}) {
  const m = shared();
  const geo = getStyleGeometry(LUXURY_SPEC, 'luxury', false, 'multi');

  const bodyMat = followSceneEnvironment(new THREE.MeshStandardMaterial({
    color: paintHex,
    metalness,
    roughness,
    envMapIntensity: 1.2,
  }));
  const wheelSpin = { value: 0 };
  const chromeMat = addWheelSpin(
    new THREE.MeshStandardMaterial({ color: 0xe6ebf1, roughness: 0.12, metalness: 1.0 }),
    wheelSpin
  );
  const headMat = m.head.clone();
  const tailMat = m.tail.clone();
  const glowFrontMat = m.glowFront.clone();
  const glowRearMat = m.glowRear.clone();
  const flareMat = m.glowFront.clone();
  flareMat.color.setHex(0x9cc4ff);

  const group = new THREE.Group();
  const add = (g, mat) => {
    const mesh = new THREE.Mesh(g, mat);
    group.add(mesh);
    return mesh;
  };
  add(geo.body, bodyMat);
  add(geo.glass, m.glass);
  add(geo.trim, m.modelTrim);
  add(geo.rim, chromeMat);
  add(geo.head, headMat);
  add(geo.tail, tailMat);
  add(plateVariant(geo.plate, 0), m.plate);
  // Blinker state is not part of the peer packet, so the amber repeaters are not drawn
  const frontGlow = add(geo.glowF, glowFrontMat);
  const rearGlow = add(geo.glowR, glowRearMat);
  const flare = add(geo.flare, flareMat);
  [frontGlow, rearGlow, flare].forEach((mesh) => {
    mesh.visible = false;
    mesh.renderOrder = 2;
  });

  let lastKey = '';
  return {
    group,
    bodyMat,
    rollWheels: createWheelRoller(wheelSpin, 0.36),
    setLights({ night = false, braking = false, highBeam = false }) {
      const key = `${night ? 1 : 0}${braking ? 1 : 0}${highBeam ? 1 : 0}`;
      if (key === lastKey) return;
      lastKey = key;
      const c = night ? LIGHT_COLORS.night : LIGHT_COLORS.day;
      headMat.color.setHex(highBeam ? 0xcfe2ff : c.head);
      tailMat.color.setHex(braking ? c.brake : c.tail);
      glowRearMat.opacity = braking ? 1.0 : 0.7;
      frontGlow.visible = night || highBeam;
      rearGlow.visible = night || braking;
      flare.visible = highBeam;
    },
  };
}
