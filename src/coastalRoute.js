import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const ROUTE_LENGTH = 10000;
export const BRIDGE_START = 3000;
export const BRIDGE_END = 4500;
export const TOWER_INSET = 200;
export const TUNNEL_START = 6000;
export const TUNNEL_END = 7000;

export function routeDistance(metres) {
  return metres - ROUTE_LENGTH * Math.floor(metres / ROUTE_LENGTH);
}

// Map the six 450 m bends onto the original alternating curve profile.
// Only straight stretches are skipped or extended. The approach and deck
// stay straight, and position, slope and curvature match at the loop seam.
export function coastalProfileDistance(metres) {
  const s = routeDistance(metres);
  if (s < 1500) return s;
  if (s < 2000) return s + 1000;
  return Math.max(3000, s - 450);
}

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Three prepainted horizons in a single mipmapped texture. No bridge in the
// artwork: both towers and all the suspension cables are in world space.
const palettes = {
  day: ['#4a89dc', '#75afe7', '#cee7fa', '#e7edf0', '#90afbe', '#608695', '#375464', '#539fb3', '#204668'],
  sunset: ['#2c1630', '#995279', '#f58d69', '#ffdb98', '#ac5962', '#753f56', '#392e47', '#cf746b', '#352d4b'],
  night: ['#0d1528', '#172542', '#315078', '#966675', '#384368', '#292f50', '#161f38', '#234161', '#081329'],
};

function paintHorizon(ctx, key) {
  const random = randomSource(223);
  const colors = palettes[key];
  const night = key === 'night';
  const sky = ctx.createLinearGradient(0, 0, 0, 68);
  for (let i = 0; i < 4; i++) sky.addColorStop(i / 3, colors[i]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 96);
  if (night) {
    ctx.fillStyle = '#ffffff80';
    for (let i = 0; i < 240; i++) ctx.fillRect(random() * 1024, 4 + random() * 47, 0.7, 0.7);
  }
  const y = night ? 40 : key === 'day' ? 31 : 48;
  const glow = ctx.createRadialGradient(664, y, 1, 664, y, night ? 25 : 64);
  glow.addColorStop(0, night ? '#ddebff88' : '#ffebb3');
  glow.addColorStop(1, '#ffdc9700');
  ctx.fillStyle = glow;
  ctx.fillRect(490, 0, 270, 75);
  ctx.fillStyle = night ? '#e5efff' : '#fff3cd';
  ctx.beginPath();
  ctx.ellipse(664, y, night ? 6 : 9, night ? 4 : 6, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = night ? '#7387ac18' : '#fff4e12a';
  for (let i = 0; i < 90; i++) {
    const x = random() * 1024;
    const h = 10 + random() * 42;
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + 18, h - random() * 1.8);
    ctx.lineTo(x + 24 + random() * 60, h - 0.8);
    ctx.fill();
  }
  const sea = ctx.createLinearGradient(0, 69, 0, 96);
  sea.addColorStop(0, colors[7]);
  sea.addColorStop(1, colors[8]);
  ctx.fillStyle = sea;
  ctx.fillRect(0, 69, 1024, 27);
  for (let i = 0; i < 1100; i++) {
    const x = random() * 1024;
    ctx.fillStyle = Math.abs(x - 664) < random() * 30 ? '#ffe2aa91' : '#92c6eb40';
    ctx.fillRect(x, 69 + random() * 26, 1 + random() * 5, 0.6);
  }
  // The lowest edge stretches below the roadside in wide chase views.
  ctx.fillStyle = colors[8];
  ctx.fillRect(0, 91, 1024, 5);
  for (let layer = 0; layer < 3; layer++) {
    for (let x = 0; x < 1024; x++) {
      const a = x * Math.PI / 512;
      const h = 54 + layer * 5 + Math.sin(a * 5 + layer * 2) * 4 + Math.sin(a * 16) * 2 - random() * 2;
      ctx.fillStyle = colors[4 + layer];
      ctx.fillRect(x, h, 1, 69 - h);
      if (layer === 2 && random() < 0.45) {
        ctx.fillRect(x, h - random() * 3, 2, 4);
        if (key !== 'day') {
          ctx.fillStyle = random() < 0.5 ? '#ffce88' : '#ff9a66';
          ctx.fillRect(x, h + random() * (69 - h), 1, 0.85);
        }
      }
    }
  }
}

export function createHorizon(keep) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 288;
  const ctx = canvas.getContext('2d');
  for (const key of Object.keys(palettes)) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 1024, 96);
    ctx.clip();
    paintHorizon(ctx, key);
    ctx.restore();
    ctx.translate(0, 96);
  }
  const map = keep(new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  const geometry = keep(new THREE.CylinderGeometry(240, 240, 180, 48, 1, true));
  // Spend most of the horizontal resolution in the forward view.
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const x = uv.getX(i);
    uv.setX(i, x - 0.105 * Math.sin(x * 2 * Math.PI));
  }
  // Cover wide-angle and chase cameras. Clamp the outer bands to the
  // top and bottom of the panorama instead of sampling another weather.
  geometry.scale(-1, 4, 1);
  const mat = keep(new THREE.MeshBasicMaterial({
    map, fog: false, toneMapped: false, depthWrite: false,
  }));
  const rows = { value: new THREE.Vector3() };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.horizonRows = rows;
    // Draw only the pixels that the opaque scene left uncovered.
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      gl_Position.z = gl_Position.w;`
    );
    shader.fragmentShader = 'uniform vec3 horizonRows;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `vec2 st = vec2(vMapUv.x, (3.0 + 90.0 * clamp((vMapUv.y - 0.5) * 4.0 + 0.5, 0., 1.)) / 288.0);
       vec3 sky = texture2D(map, st + vec2(0., horizonRows.x)).rgb;
       if (horizonRows.z > 0.) {
         sky = mix(sky, texture2D(map, st + vec2(0., horizonRows.y)).rgb, horizonRows.z);
       }
       diffuseColor.rgb *= sky;`
    );
  };
  const mesh = new THREE.Mesh(geometry, mat);
  // The water starts at row 69, 21 texels below the centre, at 2 m/texel.
  // Put that line at road level, just below the driver's eye.
  mesh.position.y = (69 - 48) * 2;
  mesh.renderOrder = 100;
  const row = (key) => key === 'day' ? 2 / 3 : key === 'sunset' ? 1 / 3 : 0;
  mesh.setSky = (a, b = a, t = 0) => {
    rows.value.set(row(a), row(b), t);
    mat.color.setScalar(THREE.MathUtils.lerp(a === 'rain' ? 0.46 : 1, b === 'rain' ? 0.46 : 1, t));
  };
  return mesh;
}

// The lower half of the old facade row is now reserved for evergreens.
export function paintTrees(ctx) {
  const random = randomSource(793);
  for (let i = 0; i < 8; i++) {
    const x = i * 128 + 64;
    const trunk = '#302b32';
    const leaf = i % 2 ? '#315645' : '#244844';
    const crown = (cx, cy, radius) => {
      ctx.fillStyle = random() < 0.38 ? '#193431' : leaf;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    };
    if (i < 4) {
      for (let k = -2; k <= 2; k++) {
        const tx = x + k * 21;
        const height = 48 + random() * 26 + (k === 0 ? 7 : 0);
        ctx.fillStyle = trunk;
        ctx.fillRect(tx - 1.3, 90 - height, 2.6, height + 4);
        ctx.fillStyle = leaf;
        ctx.beginPath();
        ctx.ellipse(tx, 86 - height / 2, 5, height / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        for (let j = 0; j < 80; j++) {
          const t = random();
          crown(tx + (random() - 0.5) * 12 * Math.sin(t * 2.7), 86 - height + t * height, 1 + t * 1.7);
        }
      }
    } else {
      ctx.fillStyle = trunk;
      ctx.fillRect(x - 2, 39, 4, 55);
      for (let j = 0; j < 11; j++) {
        const cx = x + (random() - 0.5) * 79;
        const cy = 14 + random() * 18;
        ctx.strokeStyle = trunk;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, 62);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        for (let k = 0; k < 48; k++) {
          const dx = (random() - 0.5) * 30;
          crown(cx + dx, cy + random() * 14 + dx * dx * 0.025, random() * 4 + 1);
        }
      }
    }
  }
  // Solid patch for banks at the feet of the trees.
  ctx.fillStyle = '#283931';
  ctx.fillRect(0, 0, 12, 12);
}

export function treePanel(index, side, distance) {
  const tile = index % 8;
  const height = 8 + (index * 7) % 6;
  const geo = new THREE.PlaneGeometry(tile < 4 ? 15 : 19, height);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    // The first 12 pixels of tile zero are reserved for the bank.
    const gutter = tile === 0 ? 15 : 3;
    uv.setXY(i, (tile * 128 + gutter + uv.getX(i) * (125 - gutter)) / 1024, (1 + uv.getY(i) * 93) / 768);
  }
  return geo.rotateY(-side * 0.62).translate(side * distance, height / 2 - 0.75, 0);
}

export function bank(side) {
  const geo = new THREE.PlaneGeometry(48, 24);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 6 / 1024, 90 / 768);
  return geo.rotateX(-Math.PI / 2).translate(side * 32.6, -0.1, 0);
}

// Build the entire span once. Open triangular cables and flat hangers share
// one vertex-coloured draw with the towers, deck extension and marker lights.
export function createSuspensionBridge(half, keep) {
  const parts = [];
  const color = new THREE.Color();
  function add(geo, x, y, z, hex) {
    geo.translate(x, y, z);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    color.setHex(hex);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geo);
  }
  const box = (x, y, z, w, h, d, hex) => add(new THREE.BoxGeometry(w, h, d), x, y, z, hex);
  const length = BRIDGE_END - BRIDGE_START;
  const tower = half + 3;
  const inset = TOWER_INSET;
  box(0, -1.1, -length / 2, 2 * (half + 1), 1.7, length, 0x343c51);
  for (const z of [-inset, inset - length]) {
    for (const side of [-1, 1]) {
      box(side * tower, 32, z, 2.6, 82, 3, 0x8791ac);
      box(side * (tower + 0.87), 34, z + 1.53, 0.25, 77, 0.1, 0xff3647);
      box(side * tower, 73.3, z, 0.7, 0.6, 0.7, 0xff3549);
    }
    for (const y of [10, 39, 70]) box(0, y, z, tower * 2, 1.65, 2.8, 0x7886a4);
  }
  const height = (d) => {
    const end = Math.min(d, length - d);
    return end < inset ? 2 + 69 * (end / inset) ** 2 : 12 + 59 * ((d - length / 2) / (length / 2 - inset)) ** 2;
  };
  for (const side of [-1, 1]) {
    const x = side * (tower - 0.6);
    for (let d = 0; d < length; d += 20) {
      const a = height(d);
      const b = height(d + 20);
      const cable = new THREE.CylinderGeometry(0.29, 0.29, Math.hypot(20, b - a), 3, 1, true);
      cable.rotateX(Math.atan2(-20, b - a));
      add(cable, x, (a + b) / 2, -d - 10, 0xffd59a);
      const hanger = new THREE.PlaneGeometry(0.14, a - 1).rotateY(-side * 0.95);
      add(hanger, x, (a + 1) / 2, -d, 0x8395ad);
    }
  }
  const geo = keep(mergeGeometries(parts));
  parts.forEach((part) => part.dispose());
  const mat = keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  return new THREE.Mesh(geo, mat);
}
