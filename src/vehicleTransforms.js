import { Matrix4, Object3D } from 'three';

const identity = new Matrix4();

// Traffic vertices already include their offsets. A rigid leaf at the origin
// follows its suspension (or the road-level group) without a matrix multiply.
function followParent(force) {
  if (!this.parent || this.children.length || this.matrixAutoUpdate || !this.matrixWorldAutoUpdate) {
    return Object3D.prototype.updateMatrixWorld.call(this, force);
  }
  if (force || this.matrixWorldNeedsUpdate) {
    this.matrixWorld.copy(this.parent.matrixWorld);
    this.matrixWorldNeedsUpdate = false;
  }
}

// Only cache local transforms. Ancestors still steer, roll and move normally.
export function cacheVehicleParts(root, dynamic = null, traffic = false) {
  root.traverse(mesh => {
    if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.children.length || !mesh.matrixAutoUpdate ||
        dynamic?.has(mesh)) return;
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    if (traffic && mesh.matrix.equals(identity)) mesh.updateMatrixWorld = followParent;
  });
}

// The mirror already updated the entire scene, even the hidden cabin.
// Only visibility and geometry change between views. The main camera is
// updated independently by the renderer.
export function renderMainView(renderer, scene, camera, mirrorDrawn) {
  if (!mirrorDrawn || !scene.matrixWorldAutoUpdate) return renderer.render(scene, camera);
  scene.matrixWorldAutoUpdate = false;
  try {
    renderer.render(scene, camera);
  } finally {
    scene.matrixWorldAutoUpdate = true;
  }
}
