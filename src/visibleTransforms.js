// Only for moving roadside and traffic hierarchies. Their visibility is final
// before the first render pass and shared by both views. Never install this on
// the cabin: it hides for the mirror, then reuses those matrices in the main pass.
function updateVisibleBranch() {
  if (!this.visible) return;
  this.updateWorldMatrix(false, false);
  this.matrixWorldNeedsUpdate = false;
  // The parent may have moved during a hidden interval. Refresh every visible
  // child on re-entry, even if its own local transform hasn't changed.
  for (let i = 0; i < this.children.length; i++) {
    const child = this.children[i];
    if (child.visible) child.updateMatrixWorld(true);
  }
}

export function skipHiddenTransforms(root) {
  root.traverse(node => {
    if (node.isGroup && node.children.length) node.updateMatrixWorld = updateVisibleBranch;
  });
}
