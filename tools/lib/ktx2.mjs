// KTX2 (Basis Universal) texture compression for the car GLBs.
//
// WebP and PNG are decoded to raw RGBA in GPU memory (a 1024² map with mipmaps: ~5.6 MB). KTX2
// stays compressed on the GPU (ASTC on iPhone, BC on desktop, ETC2 on Android): 4-8x less.
// Colour maps (base colour, emissive) and the occlusion / metal-roughness maps use ETC1S, which
// also gives small files; normal maps use UASTC, since ETC1S blocks show as bumps in the lighting.
//
// Needs `toktx` from KTX-Software (https://github.com/KhronosGroup/KTX-Software/releases): on PATH,
// in $TOKTX, or unpacked under ~/.local/ktx-software-<version>/bin. Without it the textures stay
// as they are and a warning is printed.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import sharp from 'sharp';
import { EXTTextureWebP, KHRTextureBasisu } from '@gltf-transform/extensions';

function findToktx() {
  const candidates = [process.env.TOKTX];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) candidates.push(path.join(dir, 'toktx'));
  const local = path.join(os.homedir(), '.local');
  if (fs.existsSync(local)) {
    for (const d of fs.readdirSync(local).filter((n) => n.startsWith('ktx-software')).sort().reverse()) {
      candidates.push(path.join(local, d, 'bin', 'toktx'));
    }
  }
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

const COLOR_SLOTS = ['getBaseColorTexture', 'getEmissiveTexture'];
const NORMAL_SLOTS = ['getNormalTexture', 'getClearcoatNormalTexture'];

// 'color' (sRGB), 'normal' or 'linear', from the material slots the texture fills
function textureRole(tex) {
  const roles = new Set();
  for (const parent of tex.listParents()) {
    if (parent.propertyType !== 'Material') continue;
    if (COLOR_SLOTS.some((get) => parent[get]?.() === tex)) roles.add('color');
    else if (NORMAL_SLOTS.some((get) => parent[get]?.() === tex)) roles.add('normal');
    else roles.add('linear');
  }
  if (roles.has('color')) return 'color';
  if (roles.has('normal')) return 'normal';
  return 'linear';
}

const pow2 = (n) => Math.max(4, 2 ** Math.round(Math.log2(n)));

// `keep(texture)`: textures to leave as they are (e.g. an atlas the game draws onto a canvas,
// which a compressed texture cannot be). Returns false when toktx is missing.
export async function encodeKtx2(doc, { keep = () => false, label = '' } = {}) {
  const toktx = findToktx();
  if (!toktx) {
    console.warn(`  toktx bulunamadı: dokular KTX2'ye çevrilmedi${label ? ` (${label})` : ''}. KTX-Software kur veya $TOKTX ver.`);
    return false;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ktx2-'));
  const textures = doc.getRoot().listTextures();
  let converted = 0;
  try {
    for (const [i, tex] of textures.entries()) {
      const img = tex.getImage();
      if (!img || tex.getMimeType() === 'image/ktx2' || keep(tex)) continue;
      const role = textureRole(tex);
      const meta = await sharp(Buffer.from(img)).metadata();
      // Power-of-two sides: every GPU block format and mip chain is happy with them
      const w = pow2(meta.width);
      const h = pow2(meta.height);
      const src = path.join(tmp, `${i}.png`);
      const out = path.join(tmp, `${i}.ktx2`);
      await sharp(Buffer.from(img)).resize(w, h, { fit: 'fill' }).png().toFile(src);
      const args = ['--t2', '--genmipmap'];
      if (role === 'normal') {
        args.push('--encode', 'uastc', '--uastc_quality', '2', '--uastc_rdo_l', '1', '--zcmp', '18');
        args.push('--assign_oetf', 'linear', '--assign_primaries', 'none');
      } else {
        args.push('--encode', 'etc1s', '--clevel', '2', '--qlevel', role === 'color' ? '200' : '160');
        if (role === 'linear') args.push('--assign_oetf', 'linear', '--assign_primaries', 'none');
        else args.push('--assign_oetf', 'srgb');
      }
      execFileSync(toktx, [...args, out, src], { stdio: 'pipe' });
      tex.setImage(new Uint8Array(fs.readFileSync(out)));
      tex.setMimeType('image/ktx2');
      converted++;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const mimes = new Set(doc.getRoot().listTextures().map((t) => t.getMimeType()));
  if (mimes.has('image/ktx2')) doc.createExtension(KHRTextureBasisu).setRequired(true);
  // WebP images are only valid glTF under EXT_texture_webp
  if (mimes.has('image/webp')) doc.createExtension(EXTTextureWebP).setRequired(true);
  console.log(`  ${converted}/${textures.length} doku KTX2'ye çevrildi${label ? ` (${label})` : ''}`);
  return true;
}

// Base colour textures of the materials on the nodes named in `nodeNames` (and their children):
// the image src/cockpitDecals.js → applyAtlasPatch draws under a redrawn patch
export function texturesOfNodes(doc, nodeNames) {
  const found = new Set();
  if (!nodeNames?.length) return found;
  const visit = (node) => {
    for (const prim of node.getMesh()?.listPrimitives() || []) {
      const t = prim.getMaterial()?.getBaseColorTexture();
      if (t) found.add(t);
    }
    node.listChildren().forEach(visit);
  };
  for (const node of doc.getRoot().listNodes()) if (nodeNames.includes(node.getName())) visit(node);
  return found;
}
