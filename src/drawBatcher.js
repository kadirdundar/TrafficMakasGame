import * as THREE from 'three';
import { followSceneEnvironment, followsSceneEnvironment } from './sceneEnvironment.js';

// Draws many small meshes that share a material in one draw call.
//
// The traffic and the roadside are built from hundreds of small meshes (a car is a body, glass,
// trim, rims, lamps, a plate ...; a stretch of road is posts, reflectors, lamp heads ...), and
// each one that is on screen costs a draw call of its own. Here every such mesh stays where it
// is in the scene, so all the code that moves, hides and re-lights it keeps working, but it is no
// longer drawn itself: a THREE.BatchedMesh per material draws all of them at once, with the same
// geometry, the same material and each mesh's own place, so the picture is the same.
//
// What is batched: plain meshes with one built-in material under the roots handed to `watch`.
// A mesh is left to draw itself when it would gain nothing (the only one with its material),
// when it is mirrored, or once its material or geometry is swapped for one the batch does not
// know (userData.batchGeometries lists the ones a mesh switches between).
// Meshes with userData.batchTint differ from each other only in colour and finish (the cars'
// paint): they share a batch, each instance with its own colour, metalness and roughness. A car
// that is repainted only gets new values there; nothing is rebuilt.

const REFRESH_FRAMES = 120; // how often the roots are searched for new and removed meshes

const attributeSignature = (geometry) =>
  Object.keys(geometry.attributes).sort().join(',') + (geometry.index ? '|i' : '');

const tintSignature = (m) => ['tint', m.type, m.clearcoat, m.clearcoatRoughness, m.envMapIntensity].join('/');
// The per-frame check of the same fields, without building a string
const sameTintKind = (m, p) =>
  m.type === p.tintType && m.clearcoat === p.tintClearcoat && m.clearcoatRoughness === p.tintClearcoatRoughness && m.envMapIntensity === p.tintEnv;
const rememberTintKind = (m, p) => {
  p.tintType = m.type;
  p.tintClearcoat = m.clearcoat;
  p.tintClearcoatRoughness = m.clearcoatRoughness;
  p.tintEnv = m.envMapIntensity;
};

// Makes a standard material take its metalness and roughness per batched instance from
// `finish` (one RGBA float texel per instance: r = metalness, g = roughness)
function perInstanceFinish(material, finish) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.batchFinishTexture = { value: finish };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler2D batchFinishTexture;\nvarying vec2 vBatchFinish;')
      .replace(
        '#include <color_vertex>',
        '#include <color_vertex>\nvBatchFinish = texelFetch( batchFinishTexture, ivec2( int( getIndirectIndex( gl_DrawID ) ), 0 ), 0 ).rg;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBatchFinish;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vBatchFinish.g;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vBatchFinish.r;');
  };
  material.customProgramCacheKey = () => 'batchFinish';
}

function batchable(mesh) {
  if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh) return false;
  if (mesh.userData.noBatch || Array.isArray(mesh.material)) return false;
  const m = mesh.material;
  if (!(m.isMeshBasicMaterial || m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) {
    return false;
  }
  const g = mesh.geometry;
  return Boolean(g?.attributes?.position) && Object.keys(g.morphAttributes).length === 0;
}

export class DrawBatcher {
  constructor(scene) {
    this.scene = scene;
    this.roots = [];
    this.generation = 0;
    this.proxies = new Map(); // mesh -> proxy
    this.excluded = new WeakSet(); // meshes that swapped material/geometry: they draw themselves
    this.batches = [];
    this.enabled = true;
    this.dirty = false;
    this.pending = true;
    this.frames = 0;
    this._color = new THREE.Color();

    // Runs right before each view is drawn, when every matrixWorld is up to date; the mirror,
    // the main view and the replay camera then draw the same batches
    const previous = scene.onBeforeRender;
    scene.onBeforeRender = (...args) => {
      previous?.apply(scene, args);
      if (this.pending) this.update();
    };
  }

  // `roots()` returns the objects whose meshes are to be batched (called again on every refresh,
  // so it may return different objects over time)
  watch(roots) {
    this.roots.push(roots);
    this.frames = 0;
  }

  // Call once per frame, before anything is drawn
  frame() {
    this.pending = true;
  }

  // Look for new and removed meshes now instead of at the next periodic refresh
  refresh() {
    this.frames = 0;
  }

  // Off: every mesh draws itself again, as if this class did not exist
  setEnabled(enabled) {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.clearBatches();
      for (const p of this.proxies.values()) p.mesh.layers.mask = p.layerMask;
      this.proxies.clear();
    }
    this.frames = 0;
  }

  getStats() {
    let instancedBatches = 0;
    let batchedMeshes = 0;
    let visibleBatches = 0;
    for (const batch of this.batches) {
      if (batch.instanced) instancedBatches++;
      else batchedMeshes++;
      if (batch.mesh.visible) visibleBatches++;
    }
    return {
      totalBatches: this.batches.length,
      instancedBatches,
      batchedMeshes,
      visibleBatches,
      proxies: this.proxies.size,
    };
  }

  update() {
    this.pending = false;
    if (!this.enabled) return;
    if (this.frames-- <= 0) {
      this.frames = REFRESH_FRAMES;
      this.collect();
    }
    if (this.dirty) this.build();

    for (const batch of this.batches) batch.visibleCount = 0;

    for (const p of this.proxies.values()) {
      const batch = p.batch;
      if (!batch) continue;
      const mesh = p.mesh;
      if (mesh.material !== p.material) {
        this.exclude(p);
        continue;
      }
      // Skip the tint, geometry and matrix work for hidden scenery and
      // inactive LODs. Reconcile all three when a part becomes visible again.
      let visible = true;
      for (let o = mesh; o !== this.scene; o = o.parent) {
        if (!o || !o.visible) {
          visible = false;
          break;
        }
      }
      if (batch.instanced) {
        if (!visible) continue;
        if (mesh.geometry !== p.geometry) {
          this.exclude(p);
          continue;
        }
        batch.mesh.setMatrixAt(batch.visibleCount++, mesh.matrixWorld);
        continue;
      }
      if (visible !== p.visible) {
        p.visible = visible;
        batch.mesh.setVisibleAt(p.id, visible);
      }
      if (!visible) continue;
      if (mesh.geometry !== p.geometry) {
        const id = batch.geometryIds.get(mesh.geometry);
        if (id === undefined) {
          this.exclude(p);
          continue;
        }
        p.geometry = mesh.geometry;
        batch.mesh.setGeometryIdAt(p.id, id);
      }
      if (p.tint) {
        const m = mesh.material;
        if (!sameTintKind(m, p)) {
          this.dirty = true; // another kind of paint: it belongs in another batch
        } else {
          if (!p.color.equals(m.color)) {
            p.color.copy(m.color);
            batch.mesh.setColorAt(p.id, p.color);
          }
          if (batch.finish && (m.metalness !== p.metalness || m.roughness !== p.roughness)) this.setFinish(p);
        }
      }
      batch.mesh.setMatrixAt(p.id, mesh.matrixWorld);
      batch.visibleCount++;
    }

    for (const batch of this.batches) {
      batch.mesh.visible = batch.visibleCount > 0;
      if (batch.instanced) {
        batch.mesh.count = batch.visibleCount;
        if (batch.visibleCount > 0) batch.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  // Puts the batches back in line with the meshes' geometry after it was swapped between two views
  // of the same frame (the mirror draws the traffic from lighter models, see main.js). Matrices
  // and visibility are already up to date; a geometry the batch does not know is left for
  // update() to deal with.
  syncGeometries() {
    if (!this.enabled) return;
    for (const p of this.proxies.values()) {
      if (!p.visible || !p.batch || p.batch.instanced || p.mesh.geometry === p.geometry) continue;
      const id = p.batch.geometryIds.get(p.mesh.geometry);
      if (id === undefined) continue;
      p.geometry = p.mesh.geometry;
      p.batch.mesh.setGeometryIdAt(p.id, id);
    }
  }

  setFinish(p) {
    const finish = p.batch.finish;
    p.metalness = p.mesh.material.metalness;
    p.roughness = p.mesh.material.roughness;
    finish.image.data[p.id * 4] = p.metalness;
    finish.image.data[p.id * 4 + 1] = p.roughness;
    finish.needsUpdate = true;
  }

  // Brings the set of proxies in line with the meshes under the roots
  collect() {
    const generation = ++this.generation;
    const visit = (obj) => {
      if (this.excluded.has(obj)) return;
      const known = this.proxies.get(obj);
      if (known) {
        known.generation = generation;
      } else if (batchable(obj)) {
        this.proxies.set(obj, { generation, mesh: obj, layerMask: obj.layers.mask, batch: null });
        this.dirty = true;
      }
    };
    for (const roots of this.roots) for (const root of roots()) root?.traverse(visit);
    for (const p of this.proxies.values()) {
      if (p.generation === generation) continue;
      const mesh = p.mesh;
      mesh.layers.mask = p.layerMask;
      this.proxies.delete(mesh);
      this.dirty = true;
    }
  }

  // The mesh draws itself from now on
  exclude(p) {
    p.mesh.layers.mask = p.layerMask;
    if (p.batch && !p.batch.instanced) p.batch.mesh.setVisibleAt(p.id, false);
    this.proxies.delete(p.mesh);
    this.excluded.add(p.mesh);
  }

  clearBatches() {
    for (const batch of this.batches) {
      this.scene.remove(batch.mesh);
      batch.mesh.dispose();
      if (batch.ownMaterial) batch.mesh.material.dispose();
      batch.finish?.dispose();
    }
    this.batches = [];
  }

  build() {
    this.dirty = false;
    this.clearBatches();

    // Meshes that can share a draw call: same material (or same paint finish), same layers and
    // draw order, and geometries with the same attributes
    const groups = new Map();
    for (const p of this.proxies.values()) {
      const mesh = p.mesh;
      mesh.layers.mask = p.layerMask;
      p.batch = null;
      p.material = mesh.material;
      p.geometry = mesh.geometry;
      p.tint = Boolean(mesh.userData.batchTint);
      p.signature = p.tint ? tintSignature(mesh.material) : mesh.material.uuid;
      if (p.tint) rememberTintKind(mesh.material, p);
      if (mesh.matrixWorld.determinant() < 0) continue; // mirrored: its faces wind the other way
      const key = [p.signature, p.layerMask, mesh.renderOrder, attributeSignature(mesh.geometry)].join('|');
      let group = groups.get(key);
      if (!group) groups.set(key, (group = []));
      group.push(p);
    }

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const first = group[0];
      const signature = attributeSignature(first.geometry);
      const geometries = new Set();
      for (const p of group) {
        geometries.add(p.geometry);
        for (const g of p.mesh.userData.batchGeometries || []) {
          if (g && attributeSignature(g) === signature) geometries.add(g);
        }
      }
      let vertices = 0;
      let indices = 0;
      for (const g of geometries) {
        vertices += g.attributes.position.count;
        indices += g.index ? g.index.count : 0;
      }

      let material = first.material;
      let finish = null;
      if (first.tint) {
        material = first.material.clone();
        if (followsSceneEnvironment(first.material)) followSceneEnvironment(material); // hooks are not cloned
        material.color.set(0xffffff); // each instance brings its own colour
        if (material.isMeshStandardMaterial) {
          finish = new THREE.DataTexture(new Float32Array(group.length * 4), group.length, 1, THREE.RGBAFormat, THREE.FloatType);
          perInstanceFinish(material, finish);
        }
      }

      if (geometries.size === 1 && !first.tint && (!material.transparent || material.blending === THREE.AdditiveBlending)) {
        const onlyGeo = geometries.values().next().value;
        const mesh = new THREE.InstancedMesh(onlyGeo, material, group.length);
        mesh.layers.mask = first.layerMask;
        mesh.renderOrder = first.mesh.renderOrder;
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.count = 0;
        mesh.visible = false;
        const batch = { mesh, instanced: true, visibleCount: 0, ownMaterial: false, finish: null };
        for (let idx = 0; idx < group.length; idx++) {
          const p = group[idx];
          p.id = idx;
          p.batch = batch;
          p.visible = true;
          p.mesh.layers.mask = 0;
        }
        this.scene.add(mesh);
        this.batches.push(batch);
        continue;
      }

      const mesh = new THREE.BatchedMesh(group.length, vertices, indices, material);
      mesh.layers.mask = first.layerMask;
      mesh.renderOrder = first.mesh.renderOrder;
      mesh.frustumCulled = false; // its instances are all over the road; they are culled one by one
      mesh.perObjectFrustumCulled = true;
      mesh.sortObjects = Boolean(material.transparent);
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;

      const batch = { mesh, instanced: false, visibleCount: 0, geometryIds: new Map(), ownMaterial: first.tint, finish };
      for (const g of geometries) batch.geometryIds.set(g, mesh.addGeometry(g));
      for (const p of group) {
        p.id = mesh.addInstance(batch.geometryIds.get(p.geometry));
        p.batch = batch;
        p.visible = true;
        p.mesh.layers.mask = 0; // drawn by the batch from here on
        if (p.tint) {
          p.color = p.mesh.material.color.clone();
          mesh.setColorAt(p.id, p.color);
          if (finish) this.setFinish(p);
        }
      }
      this.scene.add(mesh);
      this.batches.push(batch);
    }
  }
}
