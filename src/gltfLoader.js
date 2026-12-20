import { WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { textureRenderer } from './textureRenderer.js';

// One GLTFLoader for the car models (exteriors and cockpits): meshopt geometry and KTX2 textures
// (tools/lib/ktx2.mjs), which stay compressed in GPU memory.
// The Basis transcoder is served from public/basis/: copied from
// node_modules/three/examples/jsm/libs/basis/ and must be copied again when three is updated.
// The GPU's formats come from the game's renderer (src/textureRenderer.js, set in main.js).
let ktx2 = null;
let loader = null;

export function textureLoader() {
  if (!ktx2) {
    ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`);
    if (textureRenderer) {
      ktx2.detectSupport(textureRenderer);
    } else {
      // A page without the game (tools/model-preview): ask a short-lived context what it supports
      const probe = new WebGLRenderer();
      ktx2.detectSupport(probe);
      probe.dispose();
      probe.forceContextLoss();
    }
  }
  return ktx2;
}

export function gltfLoader() {
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(textureLoader());
  return loader;
}
