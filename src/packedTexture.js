import * as THREE from 'three';

// CanvasTexture would upload all four channels. Keep just the two used by
// a static mask, with the same orientation, sampling and mip chain.
export function channelPair(ctx, first, second) {
  const { width, height } = ctx.canvas;
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const bytes = new Uint8Array(width * height * 2);
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    bytes[j++] = rgba[i + first];
    bytes[j++] = rgba[i + second];
  }
  const map = new THREE.DataTexture(bytes, width, height, THREE.RGFormat);
  map.flipY = true;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}
