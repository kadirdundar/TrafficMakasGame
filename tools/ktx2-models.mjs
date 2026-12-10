// Re-encodes the textures of the finished car GLBs in public/models as KTX2 (tools/lib/ktx2.mjs),
// in place. For GLBs built before convert-car.mjs did this itself; a model rebuilt with
// `npm run car:convert` already comes out in KTX2.
//
//   npm run car:ktx2 [-- public/models/bmw-m4.glb ...]
//
// Textures the game draws onto a canvas stay as they are: `keepDrawable` (node names) in the
// car's src/cars/<id>/convert.mjs section that writes the file.
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { encodeKtx2, texturesOfNodes } from './lib/ktx2.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const modelsDir = path.join(root, 'public/models');

// out file → convert.mjs section (exterior / cockpit), for keepDrawable
const sections = new Map();
const carsDir = path.join(root, 'src/cars');
for (const id of fs.readdirSync(carsDir)) {
  const file = path.join(carsDir, id, 'convert.mjs');
  if (!fs.existsSync(file)) continue;
  const cfg = (await import(pathToFileURL(file).href)).default;
  for (const part of [cfg.exterior, cfg.cockpit]) {
    if (part?.out) sections.set(path.resolve(root, part.out), part);
  }
}

const files = process.argv.slice(2).length
  ? process.argv.slice(2).map((f) => path.resolve(f))
  : fs.readdirSync(modelsDir).filter((f) => f.endsWith('.glb')).map((f) => path.join(modelsDir, f));

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

for (const file of files) {
  const before = fs.statSync(file).size;
  const doc = await io.read(file);
  const keep = texturesOfNodes(doc, sections.get(file)?.keepDrawable);
  const ok = await encodeKtx2(doc, { keep: (t) => keep.has(t), label: path.basename(file) });
  if (!ok) process.exit(1);
  const buf = await io.writeBinary(doc);
  fs.writeFileSync(file, Buffer.from(buf));
  console.log(`  ${path.basename(file)}: ${(before / 1048576).toFixed(2)} → ${(buf.byteLength / 1048576).toFixed(2)} MB`);
}
