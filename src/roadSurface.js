import * as THREE from 'three';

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

// A small tile of crushed stone. Wrap height differences at both edges so
// the normals remain continuous. Canvas Y points opposite to texture V.
export function aggregateNormals(length) {
  const size = 256;
  const map = surface(size, size, 4, length / 4);
  const random = noiseSource(73);
  const heights = Float32Array.from({ length: size * size }, random);
  const at = (x, y) => heights[(y & 255) * size + (x & 255)];
  const ctx = map.image.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i += 4) {
      const dx = at(x - 1, y) - at(x + 1, y);
      const dy = at(x, y + 1) - at(x, y - 1);
      const scale = 127 / Math.sqrt(1 + dx * dx + dy * dy);
      img.data[i] = 128 + dx * scale;
      img.data[i + 1] = 128 + dy * scale;
      img.data[i + 2] = 128 + scale;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return map;
}

// An 80 m greyscale mask shared by roughness and colour. Darker areas
// represent newer binder and sealed cracks. Keep the ends identical.
export function pavementMask(length) {
  const map = surface(512, 2048, 1, length / 80);
  const ctx = map.image.getContext('2d');
  const random = noiseSource(431);
  const tone = ctx.createLinearGradient(0, 0, 0, 2048);
  for (const [y, value] of [[0, 220], [432, 232], [440, 207], [900, 216], [1470, 228], [1480, 216], [2048, 220]]) {
    tone.addColorStop(y / 2048, 'rgb(' + value + ',' + value + ',' + value + ')');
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
  return map;
}

export function shadePavement(shader) {
  // Reuse Three's existing sample. Preserve the weather preset at the base tone (220/255).
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <emissivemap_fragment>',
    `#include <emissivemap_fragment>
    float binder = texelRoughness.g / 0.863;
    roughnessFactor = clamp(roughness * mix(1.0, binder, 0.24), 0.1, 1.0);
    diffuseColor.rgb *= binder;
    totalEmissiveRadiance *= binder;`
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
  for (let y = 0; y < 1024; y += 256) {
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
      ctx.fillRect(x - px, 0, px * 2, 1024);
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
  for (let x = 0; x < 1024; x += 512) {
    ctx.fillStyle = '#242831';
    ctx.fillRect(x, 0, 3, 128);
    ctx.fillStyle = '#87898e';
    ctx.fillRect(x + 3, 0, 1, 128);
  }
  ctx.fillStyle = 'rgba(22,19,17,0.12)';
  for (let i = 0; i < 100; i++) ctx.fillRect(random() * 1024, 0, random() * 5, random() * 74);
  for (let i = 0; i < 32; i++) ctx.fillRect(240 + random() * 190, 62 + random() * 16, random() * 165, random() * 2);
  return map;
}
