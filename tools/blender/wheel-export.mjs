// Writes the fresh conversion's steering_wheel as a plain (no meshopt, float) GLB, pivot-relative
// metres, one node per primitive named <index>_<material>, for Blender.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const [inPath, outPath] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const src = await io.read(inPath); await src.transform(dequantize());
const fw = src.getRoot().listNodes().find((n) => n.getName() === 'steering_wheel');
const pivot = fw.getExtras().pivot, M = fw.getWorldMatrix();
const out = new Document(); const buf = out.createBuffer(); const scene = out.createScene();
const mats = new Map();
fw.getMesh().listPrimitives().forEach((p, k) => {
  const name = p.getMaterial().getName();
  if (!mats.has(name)) mats.set(name, out.createMaterial(name).setBaseColorFactor(p.getMaterial().getBaseColorFactor()));
  const pos = p.getAttribute('POSITION'), nrm = p.getAttribute('NORMAL'), n = pos.getCount(), e = [];
  const P = new Float32Array(n*3), N = new Float32Array(n*3);
  for (let i = 0; i < n; i++) {
    pos.getElement(i, e); const [x,y,z] = e;
    P.set([M[0]*x+M[4]*y+M[8]*z+M[12]-pivot[0], M[1]*x+M[5]*y+M[9]*z+M[13]-pivot[1], M[2]*x+M[6]*y+M[10]*z+M[14]-pivot[2]], i*3);
    nrm.getElement(i, e); const v=[M[0]*e[0]+M[4]*e[1]+M[8]*e[2], M[1]*e[0]+M[5]*e[1]+M[9]*e[2], M[2]*e[0]+M[6]*e[1]+M[10]*e[2]]; const l=Math.hypot(...v)||1;
    N.set(v.map(a=>a/l), i*3);
  }
  const prim = out.createPrimitive().setMaterial(mats.get(name))
    .setIndices(out.createAccessor().setType('SCALAR').setArray(new Uint32Array(p.getIndices().getArray())).setBuffer(buf))
    .setAttribute('POSITION', out.createAccessor().setType('VEC3').setArray(P).setBuffer(buf))
    .setAttribute('NORMAL', out.createAccessor().setType('VEC3').setArray(N).setBuffer(buf));
  for (const s of ['COLOR_0', 'TEXCOORD_0']) { const a = p.getAttribute(s); if (!a) continue;
    const n2 = a.getCount(), el = a.getElementSize(), arr = new Float32Array(n2*el), t = [];
    for (let i = 0; i < n2; i++) { a.getElement(i, t); arr.set(t, i*el); }
    prim.setAttribute(s, out.createAccessor().setType(el===2?'VEC2':el===3?'VEC3':'VEC4').setArray(arr).setBuffer(buf)); }
  scene.addChild(out.createNode(`${String(k).padStart(2,'0')}_${name}`).setMesh(out.createMesh(`${String(k).padStart(2,'0')}_${name}`).addPrimitive(prim)));
});
await new NodeIO().write(outPath, out);
console.log('wrote', outPath, 'pivot', pivot);
