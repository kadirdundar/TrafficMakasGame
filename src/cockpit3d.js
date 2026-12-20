import { updateScreens } from './cockpitScreens.js';
import * as THREE from 'three';
import { cacheVehicleParts } from './vehicleTransforms.js';
import { gltfLoader } from './gltfLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyFinish, finishBakedTrim, patchCabinMaterial, resolveFinish } from './cabinFinish.js';
import { applyAtlasPatch, applyPieceMaterial } from './cockpitDecals.js';
import { getCar } from './cars/index.js';
import { createWindscreenRain } from './windscreenRain.js';

// 3D cockpit: interactive steering wheel, live instrument cluster screens, rear-view mirrors and
// ambient cabin lighting, driven by a car's `cockpit` config (src/cars/<id>/car.js, fields in
// src/cars/README.md). Lightweight enough for 60 FPS on phones.

// Optional cockpit fields (src/cars/README.md) fall back to these
const COCKPIT_DEFAULTS = {
  scale: 1,
  steerSign: -1,
  softMaterials: new Set(),
  screens: {},
  ledPaths: [],
  glassOut: new THREE.Vector3(0, 0.82, -0.57).normalize(),
  glassUp: new THREE.Vector3(0, 0.57, 0.82).normalize(),
  wiperPivots: [],
  wiperLen: 0.6,
  floor: null,
};

const CABIN_NIGHT_GLOW = 0.22;

const WIPER_REST = THREE.MathUtils.degToRad(22);
const WIPER_SWEEP = THREE.MathUtils.degToRad(79);

const PORTRAIT_SEAT_BACK = 0.17;
const PORTRAIT_SEAT_UP = 0.05;

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _spin = new THREE.Quaternion();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _m = new THREE.Matrix4();

function createScreen(def) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = def.px;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const n = new THREE.Vector3().fromArray(def.n).normalize();
  const corner = (c) => new THREE.Vector3().fromArray(c).addScaledVector(n, 0.002);
  const geo = new THREE.BufferGeometry().setFromPoints([corner(def.bl), corner(def.br), corner(def.tr), corner(def.tl)]);
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  return { mesh, canvas, ctx: canvas.getContext('2d'), texture, logical: def.logical };
}

// What the diffuser over an ambient light strip mixes into its colour
const LED_DIFFUSE = new THREE.Color(0xffffff);

function createLedStrips(paths) {
  const core = [];
  const glow = [];
  for (const path of paths) {
    const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3().fromArray(p)));
    const segs = Math.max(4, path.length * 6);
    // A thin light guide, and a narrow halo where it lights the trim beside it
    core.push(new THREE.TubeGeometry(curve, segs, 0.0018, 5, false));
    glow.push(new THREE.TubeGeometry(curve, segs, 0.0055, 6, false));
  }
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, toneMapped: false });
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    transparent: true,
    opacity: 0.35,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const merged = (geos) => (geos.length ? mergeGeometries(geos) : new THREE.BufferGeometry());
  const coreMesh = new THREE.Mesh(merged(core), coreMat);
  const glowMesh = new THREE.Mesh(merged(glow), glowMat);
  glowMesh.renderOrder = 2;
  return { coreMesh, glowMesh, coreMat, glowMat };
}

function createWiper(pivotPos, glassOut, wiperLen, mat) {
  const arm = new THREE.BoxGeometry(wiperLen, 0.012, 0.008).translate(wiperLen / 2, 0, 0);
  const blade = new THREE.BoxGeometry(wiperLen * 0.72, 0.02, 0.012).translate(wiperLen * 0.62, -0.006, 0.006);
  const mesh = new THREE.Mesh(mergeGeometries([arm, blade]), mat);
  arm.dispose();
  blade.dispose();
  mesh.position.fromArray(pivotPos).addScaledVector(glassOut, 0.015);
  mesh.visible = false;
  return mesh;
}

function applyMirror(obj, mat, u0, u1) {
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const pos = g.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    const w = bb.max.x - bb.min.x || 1;
    const h = bb.max.y - bb.min.y || 1;
    for (let i = 0; i < pos.count; i++) {
      uv[i * 2] = u0 + (u1 - u0) * ((bb.max.x - pos.getX(i)) / w);
      uv[i * 2 + 1] = (pos.getY(i) - bb.min.y) / h;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    m.material = mat;
  });
}

// Collapses static sub-meshes that share a material, renderOrder, and attribute layout into
// one draw call per group, skipping dynamic subtrees (steering wheel, wipers, screens, rain, LEDs).
// Meshopt-compressed models keep positions and normals as normalized integers (-1..1, with the
// scale on the node). Moved into the root's space as they are, every vertex outside -1..1 would
// be clamped to the edge: long slivers across the cabin. Float copies take the move unclipped.
function dequantize(geo) {
  for (const name of ['position', 'normal']) {
    const a = geo.attributes[name];
    if (!a || a.array instanceof Float32Array) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
}

function mergeStaticMeshes(root, skipSet = new Set()) {
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const groups = new Map();
  const keptGeos = new Set();

  const visit = (obj) => {
    if (skipSet.has(obj) || !obj.visible) return;
    if (obj.isMesh) {
      const mat = obj.material;
      const geo = obj.geometry;
      if (Array.isArray(mat) || !geo?.attributes?.position) {
        if (geo) keptGeos.add(geo);
        return;
      }
      const rel = rootInv.clone().multiply(obj.matrixWorld);
      if (rel.determinant() < 0) {
        keptGeos.add(geo);
        return;
      }
      const attrSig = Object.keys(geo.attributes)
        .sort()
        .map((k) => {
          const a = geo.attributes[k];
          return `${k}:${a.array.constructor.name}:${a.normalized ? 1 : 0}`;
        })
        .join(',');
      const key = `${mat.uuid}|${obj.renderOrder}|${attrSig}`;
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push({ mesh: obj, rel });
      return;
    }
    for (const child of [...obj.children]) visit(child);
  };
  for (const child of [...root.children]) visit(child);

  const replacedGeos = new Set();
  for (const list of groups.values()) {
    if (list.length < 2) {
      keptGeos.add(list[0].mesh.geometry);
      continue;
    }
    const mixedIndex = new Set(list.map((item) => Boolean(item.mesh.geometry.index))).size > 1;
    const geos = [];
    for (const { mesh, rel } of list) {
      const src = mesh.geometry;
      replacedGeos.add(src);
      const g = mixedIndex && src.index ? src.toNonIndexed() : src.clone();
      dequantize(g);
      g.applyMatrix4(rel);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) {
      for (const item of list) keptGeos.add(item.mesh.geometry);
      continue;
    }
    merged.computeBoundingSphere();
    const first = list[0].mesh;
    const combined = new THREE.Mesh(merged, first.material);
    combined.renderOrder = first.renderOrder;
    root.add(combined);
    for (const { mesh } of list) mesh.removeFromParent();
  }
  for (const g of replacedGeos) {
    if (!keptGeos.has(g)) g.dispose();
  }
}

// Model-provided LED strips keep the brightness falloff painted in the atlas (its blue channel)
// but take the ambient colour from the shared LED material.
function createAtlasLedMaterial(coreMat, map) {
  const mat = coreMat.clone();
  mat.map = map;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      'diffuseColor.rgb *= smoothstep(0.08, 0.45, texture2D(map, vMapUv).b);'
    );
  };
  return mat;
}

export async function loadCockpit3D({ carType, eyeAnchor, mirrorTexture, paintScreen }) {
  const car = getCar(carType);
  const key = car.id;
  if (!car.cockpit) throw new Error(`${key}: car.js içinde cockpit ayarı yok`);
  const cfg = { ...COCKPIT_DEFAULTS, ...car.cockpit };

  const gltf = await gltfLoader().loadAsync(cfg.modelUrl);
  const model = gltf.scene;

  // Put the model's driver eye point exactly on the camera's preset position
  const eye = new THREE.Vector3().fromArray(model.userData.eye || cfg.defaultEye);
  model.scale.setScalar(cfg.scale);
  model.position.copy(eyeAnchor).addScaledVector(eye, -cfg.scale);
  model.updateMatrixWorld(true);
  const basePosition = model.position.clone();

  // Steering wheel: re-parent under a pivot on the column axis
  const wheel = model.getObjectByName('steering_wheel');
  const pivot = new THREE.Group();
  const baseQuat = new THREE.Quaternion();
  if (wheel) {
    const { pivot: p = [0, 0, 0], axis = [0, 0, 1] } = wheel.userData;
    pivot.position.fromArray(p);
    baseQuat.setFromUnitVectors(Z_AXIS, new THREE.Vector3().fromArray(axis).normalize());
    pivot.quaternion.copy(baseQuat);
    model.add(pivot);
    model.updateMatrixWorld(true);
    pivot.attach(wheel);
  }

  for (const patch of cfg.atlasPatches || []) applyAtlasPatch(model, patch);
  const satin = new THREE.MeshStandardMaterial({ color: 0xb4bac2, metalness: 1, roughness: 0.3 });
  for (const [name, point] of cfg.satinPieces || []) applyPieceMaterial(model, name, point, satin);
  // Single meshes recoloured on their own (car.js → cockpit.meshColors: { <mesh name>: { color,
  // roughness, metalness } }), for a part whose material it shares with others came out wrong
  for (const [name, look] of Object.entries(cfg.meshColors || {})) {
    model.getObjectByName(name)?.traverse((m) => {
      if (!m.isMesh) return;
      m.material = m.material.clone();
      m.material.name = `${m.material.name}#${name}`;
      m.material.map = null;
      if (look.color !== undefined) m.material.color.setHex(look.color);
      if (look.roughness !== undefined) m.material.roughness = look.roughness;
      if (look.metalness !== undefined) m.material.metalness = look.metalness;
    });
  }

  // Live mirrors (shared material across center, left, right)
  const mirrorMat = new THREE.MeshBasicMaterial({ map: mirrorTexture, color: 0xd5dbe2, side: THREE.DoubleSide });
  const mirror = (name, u0, u1) => {
    const obj = model.getObjectByName(name);
    if (obj) applyMirror(obj, mirrorMat, u0, u1);
  };
  mirror('mirror_center', 0, 1);
  mirror('mirror_left', 0.55, 1);
  mirror('mirror_right', 0, 0.45);

  // Optional footwell floor plane for models without floor
  if (cfg.floor) {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.floor.w, cfg.floor.h).rotateX(-Math.PI / 2).translate(0, cfg.floor.y, cfg.floor.z),
      new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 1, metalness: 0, side: THREE.DoubleSide })
    );
    model.add(floor);
  }

  // Live virtual cockpit instrument cluster screens
  const screens = Object.entries(cfg.screens).map(([name, def]) => {
    const screen = createScreen(def);
    screen.name = name;
    const standard = name === 'cluster' && !cfg.screenPainters?.cluster;
    screen.refresh = standard ? 'cluster' : def.refresh;
    model.add(screen.mesh);
    return screen;
  });
  screens.sort((a, b) => Number(b.name === 'cluster') - Number(a.name === 'cluster'));

  // Ambient LED contour strips
  const leds = createLedStrips(cfg.ledPaths);
  model.add(leds.coreMesh, leds.glowMesh);
  // Strips that come with the model (split out of its atlas offline) share the LED colour
  const atlasLedMats = [];
  model.getObjectByName('ambient_led')?.traverse((m) => {
    if (!m.isMesh) return;
    m.material = m.material.map ? createAtlasLedMaterial(leds.coreMat, m.material.map) : leds.coreMat;
    if (m.material !== leds.coreMat) atlasLedMats.push(m.material);
  });
  const ledColor = new THREE.Color();
  let lastLedKey = '';

  // Windshield wipers
  const restDir = new THREE.Vector3(-1, 0, 0).addScaledVector(cfg.glassOut, cfg.glassOut.x).normalize();
  const upDir = cfg.glassUp.clone().addScaledVector(restDir, -cfg.glassUp.dot(restDir)).normalize();
  const wiperMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.55, metalness: 0.3 });
  const wipers = cfg.wiperPivots.map((p) => createWiper(p, cfg.glassOut, cfg.wiperLen, wiperMat));
  model.add(...wipers);
  // Rain on the glass, cleared by the wipers
  const rain = createWindscreenRain(cfg, eye);
  if (rain) model.add(rain.mesh);

  // Cabin interior fill light for day & night clarity
  const cabinLight = new THREE.PointLight(0xfff5ea, 1.3, 2.5, 0.8);
  cabinLight.position.set(-0.35, 1.15, -0.15);
  model.add(cabinLight);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: 0x16191e,
    metalness: 0.85,
    roughness: 0.28,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  });
  const occlusion = cfg.occlusion && {
    cabinInverse: { value: new THREE.Matrix4() },
    cabinOcclusion: { value: new THREE.Vector3(cfg.occlusion.y0, cfg.occlusion.y1, cfg.occlusion.min) },
  };
  // Body panels low in the cabin (sills, the shell behind the pedals) are in its shade too,
  // however much sky the paint would reflect
  patchCabinMaterial(paintMat, { occlusion });
  // The baked wheel and console face the driver. They need no oblique filtering.
  const trim = cfg.bakedTrim;
  const cabinMats = new Set();
  const finished = new Map(); // material → its grain uniforms (or null)
  model.traverse((o) => {
    if (!o.isMesh || o.material.isMeshBasicMaterial) return;
    o.material.side = THREE.DoubleSide;
    if (cfg.paintMaterials?.has(o.material.name)) {
      if (o.geometry.attributes.color) paintMat.vertexColors = true; // baked AO (convert.mjs → cockpit.ao)
      o.material = paintMat;
      return;
    }
    if (o.material.map) {
      // The cabin is seen up close and rarely edge-on: 8x keeps the dash top sharp at half the
      // sampling cost of 16x. KTX2 maps bring their own mip levels; only images need them built.
      const map = o.material.map;
      map.anisotropy = 8;
      map.minFilter = THREE.LinearMipmapLinearFilter;
      map.magFilter = THREE.LinearFilter;
      if (!map.isCompressedTexture) map.generateMipmaps = true;
    }
    if (cfg.softMaterials.has(o.material.name)) {
      o.material.metalness = 0.05;
      o.material.roughness = 0.78;
      const tint = cfg.tints?.[o.material.name];
      if (tint !== undefined) o.material.color.setScalar(tint);
    }
    // What the surface is made of: its gloss and, for leather, plastic and cloth, a fine grain
    // (cabinFinish.js). A material shared by several meshes is set up once.
    if (!finished.has(o.material)) {
      const surface = cfg.finishes?.[o.material.name];
      const finish = trim && (surface === 'leather' || surface === 'plastic')
        ? { roughness: 0.7, metalness: 0.01 }
        : resolveFinish(surface);
      finished.set(o.material, finish ? applyFinish(o.material, finish) : null);
      patchCabinMaterial(o.material, { occlusion, grain: finished.get(o.material), litByMap: !!o.material.map });
    }
    if (o.geometry.attributes.color) finishBakedTrim(o.material);
    if (trim) applyBakedTrim(o.material, key);
    if (o.material.map) {
      o.material.emissive.set(0xffffff);
      o.material.emissiveMap = null; // patchCabinMaterial reuses the diffuse sample
      o.material.emissiveIntensity = 0.05;
      cabinMats.add(o.material);
    }
  });

  // Merge static cabin meshes and static steering-wheel meshes sharing materials
  const dynamicSubtrees = new Set(
    [pivot, ...wipers, ...screens.map((s) => s.mesh), rain?.mesh, leds.coreMesh, leds.glowMesh].filter(Boolean)
  );
  mergeStaticMeshes(model, dynamicSubtrees);
  if (wheel) mergeStaticMeshes(pivot);
  // Write the dashboard and pillars into depth before shading the road
  // behind them. Keep glass, rain, LEDs and screens in their existing order.
  model.traverse(mesh => {
    if (mesh.isMesh && !mesh.renderOrder && mesh.material.isMeshStandardMaterial &&
        !mesh.material.transparent && mesh.material.depthWrite && !mesh.material.alphaTest) {
      mesh.renderOrder = -1;
    }
  });
  cacheVehicleParts(model, dynamicSubtrees);

  let lastNight = null;
  let lastAngle = NaN;
  let lastAspect = NaN;
  return {
    group: model,
    carType: key,
    update({
      steerAngle = 0,
      night = false,
      aspect = 16 / 9,
      ambientHex = 0x00f0ff,
      flash = 0,
      wiperSweep = 0,
      wipersVisible = false,
      dt = 0,
      raining = false,
      speedKmh = 0,
      screenState,
      speedoMax,
    }) {
      if (aspect !== lastAspect) {
        lastAspect = aspect;
        const t = THREE.MathUtils.clamp((1 - aspect) / 0.55, 0, 1);
        model.position.set(basePosition.x, basePosition.y - PORTRAIT_SEAT_UP * t, basePosition.z - PORTRAIT_SEAT_BACK * t);
      }

      updateScreens(screens, paintScreen, screenState, speedoMax, ambientHex, performance.now());

      // Ambient light as in a real car: a light guide behind a diffuser, so the line is a soft,
      // slightly paler tint of the colour (not a saturated neon tube), barely there by day and
      // glowing gently at night; the halo only shows in the dark
      const dark = Math.round(Number(night) * 20) / 20;
      const ledKey = `${ambientHex}|${flash.toFixed(2)}|${dark}`;
      if (ledKey !== lastLedKey) {
        lastLedKey = ledKey;
        ledColor.setHex(ambientHex).lerp(LED_DIFFUSE, 0.22);
        leds.coreMat.color.copy(ledColor).multiplyScalar((0.38 + 0.47 * dark) * (1 + flash * 0.8));
        leds.glowMat.color.setHex(ambientHex);
        atlasLedMats.forEach((m) => m.color.copy(leds.coreMat.color));
        leds.glowMat.opacity = 0.04 + 0.2 * dark + flash * 0.3;
      }

      const angle = WIPER_REST + wiperSweep * WIPER_SWEEP;
      for (const w of wipers) {
        w.visible = wipersVisible;
        if (!wipersVisible) continue;
        _x.copy(restDir).multiplyScalar(Math.cos(angle)).addScaledVector(upDir, Math.sin(angle));
        _y.crossVectors(cfg.glassOut, _x);
        w.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, cfg.glassOut));
      }
      rain?.update({ dt, raining, speedKmh, wiperAngle: wipersVisible ? angle : null, night: night >= 0.5 });

      if (occlusion) occlusion.cabinInverse.value.copy(model.matrixWorld).invert();

      if (steerAngle !== lastAngle) {
        lastAngle = steerAngle;
        pivot.quaternion.copy(baseQuat).multiply(_spin.setFromAxisAngle(Z_AXIS, cfg.steerSign * steerAngle));
      }
      // 0 day … 1 night, part way while the light fades at dusk and dawn
      const level = Math.round(Number(night) * 50) / 50;
      if (level !== lastNight) {
        lastNight = level;
        cabinLight.intensity = 1.3 + (0.15 - 1.3) * level;
        const glow = cfg.cabinNightGlow ?? CABIN_NIGHT_GLOW;
        cabinMats.forEach((m) => {
          if (trim && m.name === 'RadioTrim') m.emissiveIntensity = 0.14 + 0.14 * level;
          else if (trim && m.name === 'Handwheel') m.emissiveIntensity = 0.04 + 0.045 * level;
          else m.emissiveIntensity = 0.05 + (glow - 0.05) * level;
        });
      }
    },
  };
}

function applyBakedTrim(m, key) {
  const name = m.name;
  if (name === 'Handwheel') {
    m.roughness = 0.63;
    m.metalness = 0.015;
    m.envMapIntensity = 0.58;
    m.map.anisotropy = 1;
  } else if (name === 'RadioTrim') {
    m.map.anisotropy = 1;
    m.side = THREE.FrontSide;
    m.roughness = 0.8;
    m.metalness = 0;
    m.envMapIntensity = 0.08;
    m.color.setScalar(0.52);
  } else if (name === 'chrome') {
    m.roughness = 0.38;
    m.metalness = 0.57;
  } else if (key === 'passat-b8' && name === 'interior') {
    m.color.setRGB(0.036, 0.034, 0.033);
  } else if (key === 'passat-b8' && name === 'negru') {
    m.color.setRGB(0.011, 0.013, 0.017);
  } else if (key === 'focus' && (name === 'interior.001' || name === 'interior')) {
    m.color.setScalar(0.37);
    m.metalness = 0.27;
    m.roughness = 0.48;
  } else if (/Salon|interior[.][457]|BlackPlastic/.test(name)) {
    m.roughness = 0.67;
    m.envMapIntensity = 0.58;
  }
}
