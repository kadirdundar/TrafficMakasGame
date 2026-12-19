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
  day: ['#4a89dc', '#75afe7', '#cee7fa', '#e7edf0', '#90afbe', '#608695', '#365b60', '#397f99', '#144568'],
  sunset: ['#2c1630', '#995279', '#f58d69', '#ffdb98', '#ac5962', '#753f56', '#392e47', '#cf746b', '#352d4b'],
  night: ['#0d1528', '#172542', '#315078', '#966675', '#384368', '#292f50', '#161f38', '#234161', '#081329'],
};

function paintHorizon(ctx, key, enhanced) {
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
  paintCoast(ctx, key, colors, enhanced);
}

// Work in the original 1024 x 96 landscape coordinates, at double resolution.
// The coasts have the same shape across all weather rows, including during fades.
function paintCoast(ctx, key, colors, enhanced) {
  const rand = randomSource(3481);
  const day = key === 'day';
  const night = key === 'night';
  const water = ctx.createLinearGradient(0, 69, 0, 93);
  water.addColorStop(0, day ? '#91c3ce' : night ? '#405674' : '#e8a47c');
  water.addColorStop(0.24, colors[7]);
  water.addColorStop(1, colors[8]);
  ctx.fillStyle = water;
  ctx.fillRect(0, 68, 1024, 28);

  const ridge = (x, layer) => {
    const a = x * Math.PI / 512;
    return 53 + layer * 5 + 3.2 * Math.sin(5 * a + layer * 2)
      + 1.6 * Math.sin(13 * a + layer) + Math.sin(29 * a) * 0.7 + Math.sin(66 * a) * 0.34;
  };
  for (let layer = 0; layer < 3; layer++) {
    const haze = ctx.createLinearGradient(0, 48 + layer * 5, 0, 69);
    haze.addColorStop(0, colors[4 + layer]);
    haze.addColorStop(1, colors[3 + layer]);
    ctx.fillStyle = haze;
    ctx.beginPath();
    ctx.moveTo(0, 69);
    for (let i = 0; i <= 2048; i++) ctx.lineTo(i / 2, ridge(i / 2, layer) - rand() * 0.48);
    ctx.lineTo(1024, 69);
    ctx.fill();
  }

  if (enhanced) {
    // A second shoreline painted once in the panorama. Keep the same skyline
    // and window placement through day/night crossfades.
    const skyline = randomSource(583);
    for (const center of [74, 236, 396, 552, 745, 921]) {
      for (let i = -10; i <= 10; i++) {
        const x = center + i * 2.65;
        const width = 1.3 + skyline() * 1.8;
        const base = ridge(x, 2) + 1;
        const h = 2 + (1 - Math.abs(i) / 12) * (2 + skyline() * 8);
        ctx.fillStyle = colors[5];
        ctx.fillRect(x, base - h, width, h);
        ctx.fillStyle = colors[4];
        ctx.fillRect(x, base - h, width * .3, h);
        for (let y = base - h + .5; y < base - .3; y += .91) {
          if (skyline() > .42) continue;
          ctx.fillStyle = day ? '#c3d9df80' : '#ffd598a8';
          ctx.fillRect(x + .4, y, width - .8, .32);
        }
      }
    }
    const mist = ctx.createLinearGradient(0, 51, 0, 69);
    mist.addColorStop(0, colors[3] + '00');
    mist.addColorStop(.8, colors[3] + '40');
    mist.addColorStop(1, colors[3] + '00');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 51, 1024, 18);
  }

  // Small clusters of hillside homes, with one shaded wall and roof per house.
  const walls = day ? ['#d9d3bf', '#b6c3bf', '#e0c1a2'] : night
    ? ['#27354b', '#354059', '#202a40'] : ['#b77b68', '#935969', '#704657'];
  const lamp = day ? '#fff2cd' : '#ffcf87';
  for (let i = 0; i < 800; i++) {
    const x = rand() * 1024;
    const base = 68.8 - rand() ** 2 * (68 - ridge(x, 2));
    const w = 1.3 + rand() * 2.4;
    const h = 0.8 + rand() * 1.9;
    if (Math.sin(x * 0.13) + Math.cos(x * 0.059) < -0.65) continue;
    ctx.fillStyle = walls[i % 3];
    ctx.fillRect(x, base - h, w, h);
    ctx.fillStyle = night ? '#131c33' : '#253e5599';
    ctx.fillRect(x, base - h, w * 0.35, h);
    ctx.fillStyle = day ? '#9e6852' : '#37283a';
    ctx.beginPath();
    ctx.moveTo(x - 0.15, base - h);
    ctx.lineTo(x + w * 0.46, base - h - 0.55);
    ctx.lineTo(x + w + 0.15, base - h);
    ctx.fill();
    ctx.fillStyle = day ? '#476071' : lamp;
    ctx.fillRect(x + w * 0.54, base - h + 0.55, 0.5, 0.46);
    if (h > 2) ctx.fillRect(x + w * 0.54, base - 0.7, 0.5, 0.46);
  }
  // Tree clusters break up the repeating roofline.
  ctx.fillStyle = day ? '#345953' : night ? '#142135' : '#412e44';
  for (let i = 0; i < 520; i++) {
    const x = rand() * 1024;
    const y = 68.8 - rand() * (68 - ridge(x, 2));
    ctx.beginPath();
    ctx.ellipse(x, y - 0.75, 0.4 + rand() * 0.7, 0.8 + rand() * 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = colors[6];
  ctx.fillRect(0, 68.5, 1024, 0.55);

  // Broken, perspective-scaled ripples and long reflections below the quay lights.
  for (let i = 0; i < 220; i++) {
    const x = rand() * 1024;
    ctx.fillStyle = day ? '#def0ee99' : lamp;
    ctx.fillRect(x, 68.1, 0.7, 0.5);
    ctx.fillStyle = day ? '#31546138' : '#ffad594d';
    for (let j = 0; j < 6; j++) {
      const d = rand() ** 2 * 6;
      ctx.fillRect(x - 0.5 + (rand() - 0.5) * d, 69 + d, 0.5 + rand(), 0.3);
    }
  }
  for (let i = 0; i < 3600; i++) {
    const x = rand() * 1024;
    const d = rand() * 24;
    ctx.fillStyle = i % 2 ? '#c1e5fc38' : '#03264633';
    ctx.fillRect(x, 69 + d, 0.6 + rand() * (1 + d * 0.25), 0.18 + d * 0.014);
  }
  ctx.fillStyle = night ? '#c2e0ff80' : '#ffefc58c';
  for (let i = 0; i < 180; i++) {
    const d = rand() * 22;
    const dx = (rand() + rand() - 1) * (6 + d * 1.3);
    ctx.fillRect(663 + dx, 69 + d, 0.4 + rand() * 3, 0.26);
  }
  // Fade out the ripples before the panorama clamps in wide chase views.
  const near = ctx.createLinearGradient(0, 84, 0, 92);
  near.addColorStop(0, colors[8] + '00');
  near.addColorStop(1, colors[8]);
  ctx.fillStyle = near;
  ctx.fillRect(0, 84, 1024, 12);
}

export function createHorizon(keep, enhanced) {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 576;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  for (const key of Object.keys(palettes)) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 1024, 96);
    ctx.clip();
    paintHorizon(ctx, key, enhanced);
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
  const rows = { value: new THREE.Vector4() };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.horizonRows = rows;
    // Draw only the pixels that the opaque scene left uncovered.
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      gl_Position.z = gl_Position.w;`
    );
    shader.fragmentShader = 'uniform vec4 horizonRows;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `vec2 st = vec2(vMapUv.x, (3.0 + 90.0 * clamp((vMapUv.y - 0.5) * 4.0 + 0.5, 0., 1.)) / 288.0);
       vec3 sky = texture2D(map, st + vec2(0., horizonRows.x)).rgb;
       if (horizonRows.z > 0.) {
         sky = mix(sky, texture2D(map, st + vec2(0., horizonRows.y)).rgb, horizonRows.z);
       }
       if (horizonRows.w > 0.) {
         float height = clamp((vMapUv.y - 0.44) * 5., 0., 1.);
         vec3 cloud = mix(vec3(0.115, 0.155, 0.22), vec3(0.022, 0.037, 0.068), height);
         sky = mix(sky, cloud, horizonRows.w * smoothstep(0.432, 0.49, vMapUv.y));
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
  // Night shares the panorama with rain. Tint only the backdrop, leaving road lighting intact.
  const brightness = (key) => key === 'night' ? 0.32 : key === 'rain' ? 0.46 : 1;
  mesh.setSky = (a, b = a, t = 0) => {
    rows.value.set(row(a), row(b), t, THREE.MathUtils.lerp(+(a === 'rain'), +(b === 'rain'), t));
    mat.color.setScalar(THREE.MathUtils.lerp(brightness(a), brightness(b), t));
  };
  return mesh;
}

// The lower half of the old facade row is now reserved for evergreens.
export function paintTrees(ctx) {
  const random = randomSource(793);
  for (let i = 0; i < 8; i++) {
    const x = i * 128 + 64;
    const trunk = '#302b32';
    const leaf = ['#355443', '#465c39', '#28483f', '#305748'][i % 4];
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
  ctx.fillStyle = '#f3e9d6';
  ctx.fillRect(0, 13, 12, 12);
  // Vertical stone gradient in the same unused gutter of the first tree tile.
  const stone = ctx.createLinearGradient(0, 26, 0, 58);
  stone.addColorStop(0, '#3f5539');
  stone.addColorStop(0.36, '#344133');
  stone.addColorStop(0.56, '#766e5f');
  stone.addColorStop(1, '#2d3b3d');
  ctx.fillStyle = stone;
  ctx.fillRect(0, 26, 12, 32);
}

export function treePanel(index, side, distance) {
  const tile = index % 8;
  const height = 7 + (index * 7) % 8;
  const width = (tile < 4 ? 14 : 17) + (index * 3) % 5;
  const geo = new THREE.PlaneGeometry(width, height);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    // The first 12 pixels of tile zero are reserved for the bank.
    const gutter = tile === 0 ? 15 : 3;
    uv.setXY(i, (tile * 128 + gutter + uv.getX(i) * (125 - gutter)) / 1024, (1 + uv.getY(i) * 93) / 768);
  }
  return geo.rotateY(-side * (0.48 + (index % 5) * 0.067))
    .translate(side * distance, height / 2 - 0.75, (index * 7) % 5 - 2);
}

// A hull and two sails in the existing scenery batch. The road segments
// carry them past the camera while the distant shoreline stays on the horizon.
export function sailboat(distance, scale) {
  const geometry = new THREE.BufferGeometry();
  const positions = [
    -4, 1, 0, -3, 0, 0, 3, 0, 0, 4.5, 1, 0,
    -3.4, 1.45, 0, 0, 1.45, 0, 0, 9.8, 0,
    0.25, 1.45, 0, 3.6, 1.65, 0, 0.25, 8, 0,
  ];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 7, 8, 9]);
  geometry.computeVertexNormals();
  const uv = new THREE.BufferAttribute(new Float32Array(20), 2);
  for (let i = 0; i < 10; i++) uv.setXY(i, 6 / 1024, (i < 4 ? 90 : 77) / 768);
  geometry.setAttribute('uv', uv);
  return geometry.scale(scale, scale, scale).rotateY(1.05).translate(-distance, -2.4, 0);
}

// The nearer shore slips by faster than the sailboats and distant panorama.
// A low rocky point with a stand of pines, using the existing atlas.
export function headland(distance, index) {
  const rock = new THREE.CylinderGeometry(6, 13, 3.2, 7, 1, false);
  const { uv, position } = rock.attributes;
  for (let i = 0; i < uv.count; i++) {
    const top = position.getY(i) > 0;
    const relief = Math.sin(position.getX(i) * 1.5 + position.getZ(i) + index);
    if (top) position.setY(i, 1.65 + relief * 0.46);
    uv.setXY(i, 6 / 1024, (top ? 65 + 2 * relief : 41) / 768);
  }
  rock.scale(1, 1, 1.5).translate(-distance, -1.45, 0);
  const trees = treePanel(index, -1, distance).scale(1, 0.76, 1);
  const shrubs = treePanel(index + 4, -1, distance - 3).scale(1, 0.36, 1);
  return mergeGeometries([rock, trees, shrubs]);
}

// A different permutation for every 360 m pool cycle. Key by route cell,
// not by pooled object, so replay seeks and multiplayer use the same layout.
export function sceneryVariant(metres, count) {
  const cell = Math.floor(routeDistance(metres) / 20);
  const cycle = Math.floor(cell / count);
  const stride = [1, 5, 7, 11, 13, 17][cycle % 6]; // coprime to 18
  return (cell * stride + cycle * 7) % count;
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

// The same tree line and houses remain at both distances. Only small
// foreground clusters use a different mesh. A dead band avoids flicker.
export function nearScenery(distance, previous) {
  return distance < (previous ? 130 : 110);
}

export function roadsideShrubs(index, side) {
  return treePanel(index + 1, side, 0)
    .scale(.46, .19 + .025 * (index % 4), .48)
    .translate(side * (12.8 + index % 3), 0, index % 2 ? 5 : -5);
}
