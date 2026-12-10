// The renderer whose GPU decides which compressed format KTX2 textures are transcoded to
// (src/gltfLoader.js). Kept apart so registering it does not pull the loaders into the main chunk.
export let textureRenderer = null;

export function useRendererForTextures(renderer) {
  textureRenderer ??= renderer;
}
