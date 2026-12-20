import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { bakedRims, fittingUV, metalUV } from '../src/fittings.js';
import { wheelSpinAttribute } from '../src/vehicleModels.js';

test('Blender strips fit the facade, bank gutter and opaque hardware cells', async () => {
  for (const [file, w, h] of [['facades.webp', 512, 96], ['footprint.png', 14, 34], ['fittings.webp', 512, 128]]) {
    const image = sharp('src/surfaces/' + file);
    const { width, height, hasAlpha } = await image.metadata();
    assert.deepEqual([width, height, hasAlpha], [w, h, false]);
    if (file === 'fittings.webp') {
      const sample = await image.extract({ left: 7, top: 7, width: 2, height: 2 }).raw().toBuffer();
      assert.ok(sample.every(x => x >= 248));
    }
  }
});

test('fan caps sample the grille and barrel samples the metal finish', () => {
  const fan = fittingUV(new THREE.CylinderGeometry(.42, .42, 3.4, 12), 0);
  const { uv, normal } = fan.attributes;
  for (let n = 0; n < uv.count; n++) {
    assert.equal(Math.floor(uv.getX(n) * 4), Math.abs(normal.getY(n)) > .9 ? 0 : 3);
  }
});

test('traffic wheel replacements preserve the axles, chrome and batch layout with fewer triangles', async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const dir = 'public/models/traffic/';
  for (const file of readdirSync(dir).filter(f => f.endsWith('.glb'))) {
    const buffer = readFileSync(dir + file);
    const { scene } = await loader.parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '');
    const { wheels } = scene.userData;
    const mesh = scene.getObjectByName('rim');
    mesh.updateWorldMatrix(true, false);
    const geo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const attr = mesh.geometry.attributes[name];
      const copy = new THREE.BufferAttribute(new Float32Array(attr.count * 3), 3);
      for (let i = 0; i < attr.count; i++) copy.setXYZ(i, attr.getX(i), attr.getY(i), attr.getZ(i));
      geo.setAttribute(name, copy);
    }
    geo.setIndex(mesh.geometry.index);
    geo.applyMatrix4(mesh.matrixWorld);
    wheelSpinAttribute(geo, (x, y, z) => {
      const wh = wheels.find(w => x >= w.x0 && x <= w.x1 && Math.hypot(y - w.y, z - w.z) < w.r);
      return wh ? [wh.y, wh.z] : null;
    });
    const result = bakedRims(geo, wheels);
    assert.ok(result.index.count < geo.index.count, file);
    const { position, uv, spin } = result.attributes;
    assert.equal(position.count, uv.count);
    assert.equal(metalUV(result), result);
    const hubs = new Set();
    for (let n = 0; n < position.count; n++) {
      const rotating = spin.getZ(n) !== 0;
      assert.equal(Math.floor(uv.getX(n) * 4), rotating ? 1 : 0);
      if (rotating) hubs.add([Math.sign(position.getX(n)), spin.getY(n), spin.getZ(n)].join());
    }
    assert.equal(hubs.size, 4, file);
    assert.ok(result.index.array.every(i => i < position.count));
  }
});

test('cabin fill reuses the untinted Three.js colour sample only on mapped trim', async () => {
  const { patchCabinMaterial } = await import('../src/cabinFinish.js');
  const material = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
  patchCabinMaterial(material, { litByMap: true });
  const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader);
  assert.match(THREE.ShaderChunk.map_fragment, /vec4 sampledDiffuseColor/);
  assert.match(shader.fragmentShader, /#include <map_fragment>[\s\S]*totalEmissiveRadiance \*= sampledDiffuseColor.rgb/);
  assert.doesNotMatch(shader.fragmentShader, /#include <emissivemap_fragment>/);
  const plain = new THREE.MeshStandardMaterial();
  patchCabinMaterial(plain);
  assert.notEqual(material.customProgramCacheKey(), plain.customProgramCacheKey());
});
