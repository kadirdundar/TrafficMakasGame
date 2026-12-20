import * as THREE from 'three';

// One opaque 512 x 128 Blender strip shared by road furniture and traffic.
// It lives across layout changes, like the shared traffic materials.
let texture;
export function fittingsMap() {
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#737b86';
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = '#242a32';
    ctx.fillRect(128, 0, 128, 128);
    ctx.fillStyle = '#9098a4';
    ctx.beginPath();
    ctx.arc(192, 64, 44, 0, Math.PI * 2);
    ctx.fill();
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
  }
  return texture;
}

export function fittingUV(geometry, tile) {
  const { uv, normal } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) {
    // Fan end caps use the grille, its barrel uses the galvanized finish.
    const cell = tile === 0 && Math.abs(normal.getY(i)) < 0.9 ? 3 : tile;
    uv.setXY(i, (cell + .025 + .95 * uv.getX(i)) / 4, .025 + .95 * uv.getY(i));
  }
  return geometry;
}

// All metal detail levels need the same attributes to stay in one draw batch.
// Chrome outside the wheels samples a neutral swatch in the upper left.
export function metalUV(geometry) {
  if (!geometry || geometry.attributes.uv) return geometry;
  const uv = new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 8 / 512, 1 - 8 / 128);
  geometry.setAttribute('uv', uv);
  return geometry;
}

// Converted traffic models only. Retain the original tyre volume and all
// non-wheel chrome. A textured disc replaces the spokes, hub and brake faces.
export function bakedRims(source, wheels) {
  const { position, normal, color, spin } = source.attributes;
  if (!source.index || !wheels.length) return metalUV(source);
  const segments = 24;
  const indices = source.index.array;
  const remap = new Int32Array(position.count).fill(-1);
  const faces = [];
  let count = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (spin.getZ(indices[i]) && spin.getZ(indices[i + 1]) && spin.getZ(indices[i + 2])) continue;
    for (let j = i; j < i + 3; j++) {
      const n = indices[j];
      if (remap[n] < 0) remap[n] = count++;
      faces.push(remap[n]);
    }
  }
  if (faces.length + wheels.length * segments * 3 >= indices.length) return metalUV(source);
  const geometry = new THREE.BufferGeometry();
  const size = count + wheels.length * (segments + 1);
  for (const attr of ['position', 'normal', 'color', 'spin']) {
    geometry.setAttribute(attr, new THREE.BufferAttribute(new Float32Array(size * 3), 3));
  }
  metalUV(geometry);
  const out = geometry.attributes;
  for (let n = 0; n < remap.length; n++) {
    const i = remap[n];
    if (i < 0) continue;
    out.position.copyAt(i, position, n);
    out.normal.copyAt(i, normal, n);
    out.color.copyAt(i, color, n);
  }
  for (const wheel of wheels) {
    // locateWheels pads each tyre by 20 mm. Put the disc 4 mm outside the tyre.
    const side = Math.sign(wheel.x0);
    const x = side > 0 ? wheel.x1 - .016 : wheel.x0 + .016;
    const base = count;
    for (let j = -1; j < segments; j++) {
      const angle = j * 2 * Math.PI / segments;
      const u = j < 0 ? 0 : Math.cos(angle);
      const v = j < 0 ? 0 : Math.sin(angle);
      out.position.setXYZ(count, x, wheel.y + v * wheel.r * .96, wheel.z - side * u * wheel.r * .96);
      out.normal.setXYZ(count, side, 0, 0);
      out.color.setXYZ(count, 1, 1, 1);
      out.spin.setXYZ(count, wheel.y, wheel.z, 1);
      out.uv.setXY(count, .375 + .122 * u, .5 + .488 * v);
      if (j >= 0) faces.push(base, count, base + 1 + (j + 1) % segments);
      count++;
    }
  }
  geometry.setIndex(faces);
  return geometry;
}
