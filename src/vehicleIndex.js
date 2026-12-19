import { BufferAttribute } from 'three';

function sameVertex(streams, i, j) {
  for (const { words, size } of streams) {
    for (let k = 0; k < size; k++) {
      if (words[i * size + k] !== words[j * size + k]) return false;
    }
  }
  return true;
}

// For static vehicle parts with privately owned attributes, before upload.
export function ensureIndexed(geo) {
  if (!geo || geo.index) return geo;
  const count = geo.attributes.position.count;
  const idx = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  // Extrusions and creased normals arrive as triangle soup. Compact once at
  // construction, comparing every float bit so seams and hard edges survive.
  const attrs = Object.entries(geo.attributes);
  if (attrs.every(([, a]) => !a.isInterleavedBufferAttribute && a.array instanceof Float32Array)) {
    const streams = attrs.map(([, a]) => ({
      words: new Uint32Array(a.array.buffer, a.array.byteOffset, a.array.length),
      size: a.itemSize,
    }));
    let capacity = 1;
    while (capacity < 2 * count) capacity *= 2;
    const slots = new Uint32Array(capacity);
    let unique = 0;
    for (let i = 0; i < count; i++) {
      let hash = 2166136261;
      for (const { words, size } of streams) {
        for (let k = 0; k < size; k++) hash = Math.imul(hash ^ words[i * size + k], 16777619);
      }
      let slot = (hash ^ (hash >>> 16)) & (capacity - 1);
      while (slots[slot] && !sameVertex(streams, i, slots[slot] - 1)) slot = (slot + 1) & (capacity - 1);
      if (!slots[slot]) {
        for (const { words, size } of streams) {
          for (let k = 0; k < size; k++) words[unique * size + k] = words[i * size + k];
        }
        slots[slot] = ++unique;
      }
      idx[i] = slots[slot] - 1;
    }
    if (unique < count) {
      for (const [name, a] of attrs) {
        geo.setAttribute(name, new BufferAttribute(a.array.slice(0, unique * a.itemSize), a.itemSize, a.normalized));
      }
    }
  } else {
    for (let i = 0; i < count; i++) idx[i] = i;
  }
  geo.setIndex(new BufferAttribute(idx, 1));
  return geo;
}
