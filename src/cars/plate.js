import * as THREE from 'three';
import { followSceneEnvironment } from '../sceneEnvironment.js';
import { makePlateTexture } from '../vehicleModels.js';

// Number plates for any car's exterior model (garage, online friends, drone replay). The models
// come without plates, so they are built in code: each plate sits at a height from car.js →
// exterior.plate and is pushed out to the outermost point of the bumper there, measured on the
// model the first time a plate is shown. The text is the player's (src/progression/plate.js).

const PLATE_W = 0.52; // m, Turkish plate 520 × 110 mm
const PLATE_H = 0.11;
const GAP = 0.006; // m in front of the bumper
// Plate heights (m above the ground) for a car whose car.js gives none
const DEFAULT_HEIGHTS = { front: 0.36, rear: 0.55 };

// Bumper depths measured per model file and height: the showroom, friends and the replay share them
const depthCache = new Map();
// One sharp texture per plate text, shared by every car that wears it
const textures = new Map();

function plateTexture(text) {
  if (!textures.has(text)) textures.set(text, makePlateTexture(text, 2));
  return textures.get(text);
}

let frameMat = null;
function frame() {
  frameMat ??= new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.6 });
  return frameMat;
}

// Outermost point of the car across the plate's area at height `y`, in the group's own space:
// the smallest z at the front, the largest at the back, sampled on a 3 × 3 grid over the plate.
// Points that look through a grille gap into the car simply lose to the ones on the bumper.
// What a ray along z would find, in one pass over the triangles instead of nine raycasts each
// testing every triangle of the model: that took ~60 ms a car on a desktop, several times that
// on a phone, as a hitch the moment the car appeared. Triangles outside the plate's area are
// dropped on their first vertex test, so only the bumper's few are solved.
const SAMPLE_X = [-PLATE_W * 0.45, 0, PLATE_W * 0.45];
const SAMPLE_DY = [-PLATE_H * 0.4, 0, PLATE_H * 0.4];
function measureDepth(group, model, y, front, halfLength) {
  group.updateWorldMatrix(true, true);
  const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const xMin = SAMPLE_X[0], xMax = SAMPLE_X[2];
  const yMin = y + SAMPLE_DY[0], yMax = y + SAMPLE_DY[2];
  let outer = null;
  model.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.position) return;
    m.multiplyMatrices(toGroup, o.matrixWorld);
    const pos = o.geometry.attributes.position;
    // The mesh's vertices in the group's space, once
    const p = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      p[i * 3] = v.x;
      p[i * 3 + 1] = v.y;
      p[i * 3 + 2] = v.z;
    }
    const index = o.geometry.index;
    const count = index ? index.count : pos.count;
    for (let t = 0; t + 2 < count; t += 3) {
      const a = (index ? index.getX(t) : t) * 3;
      const b = (index ? index.getX(t + 1) : t + 1) * 3;
      const c = (index ? index.getX(t + 2) : t + 2) * 3;
      const ax = p[a], ay = p[a + 1], bx = p[b], by = p[b + 1], cx = p[c], cy = p[c + 1];
      if (
        (ax < xMin && bx < xMin && cx < xMin) || (ax > xMax && bx > xMax && cx > xMax) ||
        (ay < yMin && by < yMin && cy < yMin) || (ay > yMax && by > yMax && cy > yMax)
      ) continue;
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(det) < 1e-12) continue; // edge-on to the ray
      for (const sx of SAMPLE_X) {
        for (const dy of SAMPLE_DY) {
          const sy = y + dy;
          const l1 = ((by - cy) * (sx - cx) + (cx - bx) * (sy - cy)) / det;
          const l2 = ((cy - ay) * (sx - cx) + (ax - cx) * (sy - cy)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < 0 || l2 < 0 || l3 < 0) continue;
          const z = l1 * p[a + 2] + l2 * p[b + 2] + l3 * p[c + 2];
          outer = outer === null ? z : front ? Math.min(outer, z) : Math.max(outer, z);
        }
      }
    }
  });
  return outer ?? (front ? -halfLength : halfLength);
}

// The model's own plates (meshes of material `name`): hidden, and where each one sat — centre
// and lean, from a straight line z = a + b·y through its points — so ours takes its place
function replaceModelPlates(group, model, name) {
  group.updateWorldMatrix(true, true);
  const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const sums = { front: [0, 0, 0, 0, 0, 0], rear: [0, 0, 0, 0, 0, 0] }; // n, Σx, Σy, Σz, Σy², Σyz
  const v = new THREE.Vector3();
  model.traverse((o) => {
    if (!o.isMesh || o.material?.name !== name) return;
    o.visible = false;
    const m = new THREE.Matrix4().multiplyMatrices(toGroup, o.matrixWorld);
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      const s = sums[v.z < 0 ? 'front' : 'rear'];
      s[0] += 1;
      s[1] += v.x;
      s[2] += v.y;
      s[3] += v.z;
      s[4] += v.y * v.y;
      s[5] += v.y * v.z;
    }
  });
  const spots = {};
  for (const [side, [n, sx, sy, sz, syy, syz]] of Object.entries(sums)) {
    if (!n) continue;
    const varY = syy / n - (sy / n) ** 2;
    const slope = varY > 1e-6 ? (syz / n - (sy / n) * (sz / n)) / varY : 0;
    spots[side] = { x: sx / n, y: sy / n, z: sz / n, lean: Math.atan(slope) };
  }
  return spots;
}

// Fits plates onto one loaded exterior. `cfg` is car.js → exterior.plate:
// { front: { y }, rear: { y } } in metres above the ground, `front: false` for a car without a
// front plate, or { replace: '<material>' } for a model that has plates of its own. `cacheKey`
// (the model's url) shares the measurement between copies.
export function createPlateMount(group, model, halfLength, cfg, cacheKey) {
  let meshes = null; // { front, rear } plate meshes, built the first time a plate is set
  let current = null;

  // Where a side's plate goes: { x, y, z, lean } in the group's own space, or null
  function spot(side, modelPlates) {
    if (cfg?.[side] === false) return null;
    if (modelPlates) return modelPlates[side] ?? null;
    const isFront = side === 'front';
    const y = cfg?.[side]?.y ?? DEFAULT_HEIGHTS[side];
    const key = `${cacheKey}|${side}|${y}`;
    if (!depthCache.has(key)) depthCache.set(key, measureDepth(group, model, y, isFront, halfLength));
    return { x: 0, y, z: depthCache.get(key), lean: 0 };
  }

  function build() {
    meshes = {};
    const modelPlates = cfg?.replace ? replaceModelPlates(group, model, cfg.replace) : null;
    for (const side of ['front', 'rear']) {
      const at = spot(side, modelPlates);
      if (!at) continue;
      const isFront = side === 'front';
      const holder = new THREE.Group();
      holder.position.set(at.x, at.y, at.z + (isFront ? -GAP : GAP));
      if (isFront) holder.rotation.y = Math.PI; // planes face +Z (backwards): turn the front one round
      holder.rotation.x = at.lean;
      const backing = new THREE.Mesh(new THREE.PlaneGeometry(PLATE_W + 0.016, PLATE_H + 0.016), frame());
      backing.position.z = -0.002;
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(PLATE_W, PLATE_H),
        followSceneEnvironment(new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0, envMapIntensity: 0.35 }))
      );
      holder.add(backing, plate);
      group.add(holder);
      meshes[side] = plate;
    }
  }

  return {
    set(text) {
      if (!text || text === current) return;
      current = text;
      if (!meshes) build();
      const map = plateTexture(text);
      for (const mesh of Object.values(meshes)) {
        mesh.material.map = map;
        mesh.material.needsUpdate = true;
      }
    },
  };
}
