// Frees the GPU memory of everything under `root`: geometries, materials and every texture a
// material holds. Removing an object from the scene frees none of it.
// Resources shared with objects still in use (carbon, plates, cached cabin textures) are only
// released, not destroyed: three.js uploads them again the next time they are drawn.
// Render-target textures (the rear-view mirror) belong to their render target and are kept.
export function disposeObject3D(root) {
  root?.traverse((o) => {
    o.geometry?.dispose();
    [o.material].flat().forEach((m) => {
      if (!m) return;
      for (const v of Object.values(m)) {
        if (v?.isTexture && !v.isRenderTargetTexture) v.dispose();
      }
      m.dispose();
    });
  });
}
