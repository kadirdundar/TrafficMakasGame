import { Group } from 'three';

// Non-owning lists for renderer.compile(object, camera, targetScene).
// Keep the real parents and lighting. Include hidden lamps and scenery that
// may become visible later, but not the source meshes replaced by batches.
export function roadWarmup(scene, camera, mirrorCamera, cabin) {
  const main = [], mirror = [], materials = new Set();
  const seen = new Map();
  function visit(object, inCabin) {
    inCabin ||= object === cabin;
    const material = object.material;
    if (material && (object.isMesh || object.isLine || object.isPoints || object.isSprite)) {
      let views = (object.layers.test(camera.layers) ? 1 : 0) |
        (!inCabin && object.layers.test(mirrorCamera.layers) ? 2 : 0);
      // Only share identical ordinary mesh variants. Keep instancing, skinning
      // and per-batch colour/finish textures distinct.
      if (views && object.isMesh && !object.isInstancedMesh && !object.isBatchedMesh &&
          !object.isSkinnedMesh && !Array.isArray(material)) {
        let geometry = seen.get(material);
        if (!geometry) seen.set(material, geometry = new Map());
        const previous = geometry.get(object.geometry) || 0;
        geometry.set(object.geometry, previous | views);
        views &= ~previous;
      }
      if (views) {
        if (views & 1) main.push(object);
        if (views & 2) mirror.push(object);
        if (Array.isArray(material)) for (const m of material) materials.add(m);
        else materials.add(material);
      }
    }
    for (const child of object.children) visit(child, inCabin);
  }
  visit(scene, false);
  return { main, mirror, materials };
}

export function compileGroup(objects, start = 0, count = objects.length) {
  const group = new Group();
  // Group.add() would reparent the live meshes.
  group.children = objects.slice(start, start + count);
  return group;
}
