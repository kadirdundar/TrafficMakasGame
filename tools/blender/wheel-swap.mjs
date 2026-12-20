// Puts a pivot-relative wheel GLB (from Blender) into the shipped cockpit as steering_wheel.
//   node swap-low.mjs <wheel-low.glb> <shipped.glb> <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, prune, dedup, reorder, meshopt, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const [lowPath, shippedPath, outPath] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const low = await io.read(lowPath);
const ship = await io.read(shippedPath); await ship.transform(dequantize());
const sw = ship.getRoot().listNodes().find((n) => n.getName() === 'steering_wheel');
const pivot = sw.getExtras().pivot;
const rename = { chrome: 'alloy', black_shiny: 'ventTrim' };
const mats = new Map(ship.getRoot().listMaterials().map((m) => [m.getName(), m]));
const buf = ship.getRoot().listBuffers()[0];
const mesh = ship.createMesh('MeshSteeringWheel');
const nodes = low.getRoot().listNodes().filter((n) => n.getMesh()).sort((a, b) => a.getName().localeCompare(b.getName()));
let tris = 0;
for (const n of nodes) {
  const Mw = n.getWorldMatrix();
  for (const p of n.getMesh().listPrimitives()) {
    const mname = p.getMaterial().getName(); const mat = mats.get(rename[mname] || mname);
    if (!mat) throw new Error('no material ' + mname);
    const prim = ship.createPrimitive().setMaterial(mat);
    prim.setIndices(ship.createAccessor().setType('SCALAR').setArray(new Uint32Array(p.getIndices().getArray())).setBuffer(buf));
    for (const s of p.listSemantics()) {
      if (!['POSITION', 'NORMAL', 'COLOR_0', 'TEXCOORD_0'].includes(s)) continue;
      const a = p.getAttribute(s), c = a.getCount(), el = a.getElementSize(), arr = new Float32Array(c*el), e = [];
      for (let i = 0; i < c; i++) {
        a.getElement(i, e);
        if (s === 'POSITION') { const [x,y,z]=e; e[0]=Mw[0]*x+Mw[4]*y+Mw[8]*z+Mw[12]; e[1]=Mw[1]*x+Mw[5]*y+Mw[9]*z+Mw[13]; e[2]=Mw[2]*x+Mw[6]*y+Mw[10]*z+Mw[14]; }
        arr.set(e.slice(0, el), i*el);
      }
      prim.setAttribute(s, ship.createAccessor().setType({1:'SCALAR',2:'VEC2',3:'VEC3',4:'VEC4'}[el]).setArray(arr).setBuffer(buf));
    }
    tris += p.getIndices().getCount()/3;
    mesh.addPrimitive(prim);
  }
}
const old = sw.getMesh();
const oldTris = old.listPrimitives().reduce((s,p)=>s+p.getIndices().getCount()/3,0);
sw.setMesh(mesh).setTranslation(pivot).setRotation([0,0,0,1]).setScale([1,1,1]);
old.listPrimitives().forEach((p) => p.dispose()); old.dispose();
await ship.transform(prune(), dedup(), reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(outPath, ship);
const all = ship.getRoot().listMeshes().flatMap(m=>m.listPrimitives()).reduce((s,p)=>s+(p.getIndices()?.getCount()??0)/3,0);
console.log(`wheel ${oldTris} -> ${tris} tris, ${mesh.listPrimitives().length} prims; cockpit total ${all}`);
