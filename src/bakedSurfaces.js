// Decode during garage startup. A failed download leaves the procedural canvas intact.
const sources = [
  ['road', new URL('./surfaces/road.webp', import.meta.url), 1024, 256],
  ['barrier', new URL('./surfaces/barrier.webp', import.meta.url), 1024, 128],
  ['trees', new URL('./surfaces/trees.webp', import.meta.url), 1024, 96],
  ['contact', new URL('./surfaces/contact.png', import.meta.url), 64, 128],
];

export async function loadSurfaces() {
  const images = {};
  await Promise.all(sources.map(async ([id, url, width, height]) => {
    const image = new Image();
    image.src = url.href;
    try {
      await image.decode();
      if (image.naturalWidth === width && image.naturalHeight === height) images[id] = image;
    } catch {
      // These are optional. Never block the garage or driving on a missing texture.
    }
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
