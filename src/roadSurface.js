import * as THREE from 'three';
import { channelPair } from './packedTexture.js';

// Reproducible surfaces without consuming the traffic simulation's random sequence.
function noiseSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function surface(width, height, repeatX, repeatY) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.anisotropy = 4;
  return map;
}

// An 80 m greyscale mask shared by roughness and colour. Darker areas
// represent newer binder and sealed cracks. Keep the ends identical.
export function pavementMask(length, mode = 'highway') {
  // Keep the 80 m repeat but store only the broad variations at half resolution.
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.scale(0.5, 0.5);
  const random = noiseSource(431);
  const tone = ctx.createLinearGradient(0, 0, 0, 2048);
  for (const [y, value] of [[0, 220], [432, 232], [440, 207], [900, 216], [1470, 228], [1480, 216], [2048, 220]]) {
    tone.addColorStop(y / 2048, 'rgb(' + value + ',' + value + ',0)');
  }
  ctx.fillStyle = tone;
  ctx.fillRect(0, 0, 512, 2048);
  for (let i = 0; i < 9; i++) {
    const x = 40 + random() * 390;
    const y = 60 + random() * 1770;
    const w = 14 + random() * 36;
    const h = 30 + random() * 135;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.strokeRect(x, y, w, h);
  }
  ctx.lineJoin = 'round';
  for (let i = 0; i < 34; i++) {
    let x = 52 + random() * 408;
    let y = 65 + random() * 1790;
    const drift = random() * 3 - 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let j = 0; j < 24; j++) {
      x += drift + (random() - 0.5) * 6;
      y += random() * 5;
      ctx.lineTo(x, y);
      if (random() < 0.1) {
        ctx.lineTo(x + 6, y - 4);
        ctx.lineTo(x + 9, y - 11);
        ctx.moveTo(x, y);
      }
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    ctx.lineWidth = i % 4 ? 0.8 : 1.8;
    ctx.stroke();
  }
  // The unused blue channel holds rainwater. Keep the green binder mask
  // intact, and avoid a second texture lookup on every asphalt pixel.
  ctx.globalCompositeOperation = 'lighter';
  const twoWay = mode === 'twoway';
  const lanes = twoWay ? [-1.8, 1.8] : [-5.4, -1.8, 1.8, 5.4];
  const px = 256 / (twoWay ? 5.4 : mode === 'track' ? 10 : 9.2);
  for (const lane of lanes) {
    for (const side of [-1, 1]) {
      const x = 256 + (lane + side * 0.78) * px;
      const band = ctx.createLinearGradient(x - px * 0.55, 0, x + px * 0.55, 0);
      band.addColorStop(0, '#000000');
      band.addColorStop(0.5, '#000069');
      band.addColorStop(1, '#000000');
      ctx.fillStyle = band;
      ctx.fillRect(x - px, 0, 2 * px, 2048);
    }
  }
  for (let i = 0; i < 64; i++) {
    const x = i % 3 ? 45 + random() * 422 : (i % 2 ? 44 : 468) + (random() - 0.5) * 24;
    ctx.save();
    ctx.translate(x, 145 + random() * 1758);
    ctx.scale(8 + random() * 30, 35 + random() * 105);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    pool.addColorStop(0, '#0000bb');
    pool.addColorStop(1, '#000000');
    ctx.fillStyle = pool;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  const map = channelPair(ctx, 2, 1); // R: rainwater, G: standard roughness
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, length / 80);
  return map;
}

export function shadePavement(shader, enhanced = false) {
  // The road material is white. Reuse the asphalt colour for the lamp glow
  // and its fine grain for subtle variation in wet highlights.
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <emissivemap_fragment>',
    `#include <emissivemap_fragment>
    float binder = texelRoughness.g / 0.863;
    float grain = clamp((diffuseColor.g - 0.033) * 4.0, -0.08, 0.08);
    roughnessFactor = clamp(roughness * (mix(1.0, binder, 0.24) + grain), 0.1, 1.0);
    float rain = clamp((0.36 - roughness) * 5.56, 0.0, 1.0);
    float water = texelRoughness.r * rain;
    roughnessFactor = clamp(roughnessFactor + 0.085 * rain - ${enhanced === true ? '0.235' : '0.19'} * water, 0.09, 1.0);
    diffuseColor.rgb *= binder * (1.0 - ${enhanced === true ? '0.31' : '0.24'} * water);
    totalEmissiveRadiance *= diffuseColor.rgb;
    ${enhanced === true ? `// Continuous verge light, without pulsing as lamp posts pass.
    float verge = smoothstep(0.18, 0.47, abs(vMapUv.x - 0.5));
    totalEmissiveRadiance *= mix(vec3(1.0), vec3(1.46, 1.19, 1.04), verge);
    totalEmissiveRadiance += vec3(0.042, 0.021, 0.008) * (verge * water);` : ''}
    totalEmissiveRadiance += vec3(0.027, 0.036, 0.05) * water;`
  );
}

// Fine-grained mottling instead of large isolated flecks.
export function drawAsphalt(ctx) {
  const random = noiseSource(902);
  const image = ctx.createImageData(256, 256);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = 45 + (random() + random() - 1) * 20;
    image.data[i] = v;
    image.data[i + 1] = v + 6;
    image.data[i + 2] = v + 16;
    image.data[i + 3] = 255;
  }
  for (let y = 0; y < ctx.canvas.height; y += 256) {
    for (let x = 0; x < 1024; x += 256) ctx.putImageData(image, x, y);
  }
}

export function drawWheelPaths(ctx, halfWidth, laneCenters) {
  const px = 512 / halfWidth;
  for (const center of laneCenters) {
    for (const side of [-1, 1]) {
      const x = 512 + (center + side * 0.78) * px;
      const gradient = ctx.createLinearGradient(x - px * 0.54, 0, x + px * 0.54, 0);
      gradient.addColorStop(0, 'transparent');
      gradient.addColorStop(0.5, 'rgba(8,10,14,0.22)');
      gradient.addColorStop(1, 'transparent');
      ctx.fillStyle = gradient;
      ctx.fillRect(x - px, 0, px * 2, ctx.canvas.height);
    }
  }
}

export function paintStripe(map, spans) {
  const ctx = map.image.getContext('2d');
  const random = noiseSource(811);
  ctx.clearRect(0, 0, 16, 1024);
  ctx.fillStyle = '#fff';
  for (const [from, to] of spans) ctx.fillRect(0, from, 16, to - from);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 850; i++) {
    const x = random() * 16;
    ctx.globalAlpha = x < 2 || x > 14 ? 0.6 : 0.26;
    ctx.fillRect(x, random() * 1024, 1 + random(), 1 + random() * 4);
  }
  ctx.restore();
  map.needsUpdate = true;
}

// One 10 m section with two cast panels, runoff stains and tyre scuffs.
export function barrierConcrete(length) {
  const map = surface(1024, 128, length / 10, 1);
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const ctx = map.image.getContext('2d');
  const random = noiseSource(97);
  const img = ctx.createImageData(1024, 128);
  for (let y = 0, i = 0; y < 128; y++) {
    for (let x = 0; x < 1024; x++, i += 4) {
      const v = 91 - y * 0.21 - Math.max(0, y - 93) * 0.7 + (random() - 0.5) * 28;
      img.data[i] = v;
      img.data[i + 1] = v + 4;
      img.data[i + 2] = v + 9;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Bake relief into the existing ten-metre tile. Keep the cap (v=0.96)
  // free of tie holes and hardware, since it samples one row across its width.
  const relief = ctx.createLinearGradient(0, 0, 0, 128);
  relief.addColorStop(0, 'rgba(225,226,220,.35)');
  relief.addColorStop(0.07, 'rgba(202,208,211,.12)');
  relief.addColorStop(0.09, 'rgba(19,23,28,.19)');
  relief.addColorStop(0.22, 'rgba(19,23,28,0)');
  relief.addColorStop(0.61, 'rgba(19,23,28,.08)');
  relief.addColorStop(0.64, 'rgba(218,217,204,.19)');
  relief.addColorStop(0.88, 'rgba(160,154,142,.07)');
  relief.addColorStop(1, 'rgba(23,19,15,.42)');
  ctx.fillStyle = relief;
  ctx.fillRect(0, 0, 1024, 128);
  for (let x = 0; x < 1024; x += 512) {
    // Recessed expansion joint and rain streaks along its edges.
    ctx.fillStyle = 'rgba(23,21,19,.18)';
    ctx.fillRect(x, 0, 10, 128);
    ctx.fillStyle = '#242831';
    ctx.fillRect(x + 2, 0, 3, 128);
    ctx.fillStyle = '#87898e';
    ctx.fillRect(x + 5, 0, 1, 128);
    for (const dx of [51, 461]) {
      for (const y of [26, 70]) {
        for (const [dy, color] of [[1.5, '#848589'], [0, '#303338']]) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // Light abrasion on the sloped foot and dirt near the road.
    for (let i = 0; i < 54; i++) {
      ctx.fillStyle = i % 4 ? 'rgba(32,29,24,.13)' : 'rgba(210,205,194,.12)';
      ctx.fillRect(x + 8 + random() * 390, 85 + random() * 42, 8 + random() * 98, 1 + random() * 2);
    }
  }
  ctx.fillStyle = 'rgba(22,19,17,0.12)';
  for (let i = 0; i < 100; i++) ctx.fillRect(random() * 1024, 0, random() * 5, random() * 74);
  for (let i = 0; i < 32; i++) ctx.fillRect(240 + random() * 190, 62 + random() * 16, random() * 165, random() * 2);
  return map;
}
