// Decode during garage startup. A failed download leaves the procedural canvas intact.
const sources = [
  ['facades', new URL('./surfaces/facades.webp', import.meta.url), 512, 96],
  ['footprint', new URL('./surfaces/footprint.png', import.meta.url), 14, 34],
  ['fittings', new URL('./surfaces/fittings.webp', import.meta.url), 512, 128],
  ['road', new URL('./surfaces/road.webp', import.meta.url), 1024, 256],
  ['barrier', new URL('./surfaces/barrier.webp', import.meta.url), 1024, 128],
  ['trees', new URL('./surfaces/trees.webp', import.meta.url), 1024, 96],
  ['contact', new URL('./surfaces/contact.png', import.meta.url), 64, 128],
];

async function decodeSurface(url, width, height, priority = 'auto') {
  const image = new Image();
  image.fetchPriority = priority;
  image.src = url.href;
  try {
    await image.decode();
    if (image.naturalWidth === width && image.naturalHeight === height) return image;
  } catch {
    // A missing or invalid bake must not block a drive.
  }
  return null;
}

// Keep this independent of the small road textures, even on a slow connection.
export async function loadHorizon(renderer) {
  // Avoid expanding the large atlas to RGBA on devices without block compression.
  if (renderer?.capabilities.maxTextureSize >= 3072 && [
    'WEBGL_compressed_texture_astc', 'EXT_texture_compression_bptc',
    'WEBGL_compressed_texture_etc', 'WEBGL_compressed_texture_s3tc',
  ].some(name => renderer.extensions.has(name))) {
    try {
      const { textureLoader } = await import('./gltfLoader.js');
      const map = await textureLoader().loadAsync(new URL('./surfaces/bogaz.ktx2', import.meta.url).href);
      if (map.isCompressedTexture && map.image.width === 3072 && map.image.height === 864 &&
          map.mipmaps.length === 12) return map;
      map.dispose();
    } catch {
      // Fall back to the smaller WebP if the file or Basis worker is unavailable.
    }
  }
  return decodeSurface(new URL('./surfaces/bogaz.webp', import.meta.url), 2048, 576, 'low');
}

export async function loadSurfaces() {
  const images = {};
  await Promise.all(sources.map(async ([id, url, width, height]) => {
    const image = await decodeSurface(url, width, height);
    if (image) images[id] = image;
  }));
  return images;
}

// The left gutter contains the bank, sail and rock samples. Replace only foliage.
// Clearing first keeps the old silhouettes out of transparent areas.
export function stampTrees(ctx, image, top) {
  ctx.clearRect(15, top, 1009, 96);
  ctx.drawImage(image, 15, 0, 1009, 96, 15, top, 1009, 96);
}

export function replacePixels(texture, image) {
  const canvas = texture.image;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);
  texture.needsUpdate = true;
}
