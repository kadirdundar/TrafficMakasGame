import * as THREE from 'three';

// Light that lies on the road surface: the pools under the street lamps.
//
// All of it is drawn additively on flat quads just above the asphalt. Additive light must not be
// tinted by the fog like a lit surface (that would add the fog colour and make far patches
// glow); it fades out into the fog instead (fadeInFog).

// An additive material that fades to nothing in the fog instead of turning fog-coloured
export function fadeInFog(material) {
  material.fog = true;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        #ifdef FOG_EXP2
          float fogFade = exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
        #else
          float fogFade = 1.0 - smoothstep( fogNear, fogFar, vFogDepth );
        #endif
        gl_FragColor.rgb *= fogFade;
      #endif`
    );
  };
  material.customProgramCacheKey = () => 'fadeInFog';
  return material;
}

// A pool of lamp light: a broad, even glow under the lamp (no hot spot), fading softly to nothing
// at the edge
export function createLampPoolTexture() {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}


// Flat quads on the road, one per x in `xs`, `width` wide, from z = 0 to z = 1 (the mesh is
// scaled to the streak's length and turned towards the viewer). `vNear` / `vFar` are the
// texture's v at z = 0 and z = 1. All vertices carry `hex` × `k` as their colour.
export function roadQuads({ xs, width, hex = 0xffffff, k = 1, vNear = 0, vFar = 1, y = 0.03 }) {
  const c = new THREE.Color(hex).multiplyScalar(k);
  const position = [];
  const normal = [];
  const uv = [];
  const color = [];
  const index = [];
  xs.forEach((x, q) => {
    const x0 = x - width / 2;
    const x1 = x + width / 2;
    position.push(x0, y, 0, x1, y, 0, x1, y, 1, x0, y, 1);
    uv.push(0, vNear, 1, vNear, 1, vFar, 0, vFar);
    for (let i = 0; i < 4; i++) {
      normal.push(0, 1, 0);
      color.push(c.r, c.g, c.b);
    }
    const a = q * 4;
    // Wound to face up
    index.push(a, a + 2, a + 1, a, a + 3, a + 2);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setIndex(index);
  return geo;
}
