import * as THREE from 'three';

// A burning engine bay: flames licking up from the bonnet.
// Rendered as one THREE.Points draw call with per-particle colour, alpha and size attributes
// (matching src/tyreSmoke.js) and no light source, so shader recompilation never stalls a frame.

const FLAME_COUNT = 20;

// A soft core for the flame tongues
let texture = null;
function getTexture() {
  if (texture) return texture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const FLAME_HOT = new THREE.Color(0xffa63d);
const FLAME_MID = new THREE.Color(0xf05a12);
const FLAME_COOL = new THREE.Color(0x8a1606);
const _tmpColor = new THREE.Color();

export class CarFire {
  // `width` is roughly the bonnet width the flames spread over
  constructor({ width = 1.2, scale = 1 } = {}) {
    this.group = new THREE.Group();
    this.width = width;
    this.scale = scale;
    this.active = false;
    this.intensity = 0; // 0..1, ramps up when lit and down when put out

    this.pos = new Float32Array(FLAME_COUNT * 3);
    this.col = new Float32Array(FLAME_COUNT * 3);
    this.alpha = new Float32Array(FLAME_COUNT);
    this.size = new Float32Array(FLAME_COUNT);
    this.particles = Array.from({ length: FLAME_COUNT }, () => ({
      age: 0,
      life: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 0,
    }));

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uHalfHeight: { value: 400 },
        uMap: { value: getTexture() },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aAlpha;
        attribute float aSize;
        uniform float uHalfHeight;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4( position, 1.0 );
          vColor = aColor;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha > 0.0 ? aSize * 1.5 * projectionMatrix[ 1 ][ 1 ] * uHalfHeight / max( 0.1, - mv.z ) : 0.0;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 uv = vec2( ( gl_PointCoord.x - 0.5 ) * 1.5 + 0.5, gl_PointCoord.y );
          if ( uv.x < 0.0 || uv.x > 1.0 ) discard;
          vec4 tex = texture2D( uMap, uv );
          float a = tex.a * vAlpha;
          if ( a < 0.004 ) discard;
          gl_FragColor = vec4( vColor * tex.rgb, a );
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });

    this.points = new THREE.Points(geo, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.points.onBeforeRender = (renderer) => {
      const target = renderer.getRenderTarget();
      material.uniforms.uHalfHeight.value = (target ? target.height : renderer.domElement.height) / 2;
    };
    this.group.add(this.points);
    this.group.visible = false;
  }

  ignite() {
    this.active = true;
    this.group.visible = true;
    for (let i = 0; i < FLAME_COUNT; i++) {
      // Stagger the first particles so the fire builds up instead of popping in as one puff
      this.respawn(i);
      this.particles[i].age = -Math.random() * 0.5;
      this.alpha[i] = 0;
    }
    this.points.geometry.attributes.aAlpha.needsUpdate = true;
  }

  extinguish() {
    this.active = false;
  }

  reset() {
    this.active = false;
    this.intensity = 0;
    this.group.visible = false;
    this.alpha.fill(0);
    this.points.geometry.attributes.aAlpha.needsUpdate = true;
  }

  respawn(i) {
    const s = this.scale;
    const p = this.particles[i];
    p.age = 0;
    this.pos[i * 3] = (Math.random() - 0.5) * this.width * s;
    this.pos[i * 3 + 1] = Math.random() * 0.1 * s;
    this.pos[i * 3 + 2] = (Math.random() - 0.5) * 0.7 * s;
    p.life = 0.45 + Math.random() * 0.45;
    p.vy = (1.6 + Math.random() * 1.4) * s;
    p.size = (0.4 + Math.random() * 0.35) * s;
    p.vx = (Math.random() - 0.5) * 0.5 * s;
    p.vz = (0.2 + Math.random() * 0.5) * s; // drift back over the windscreen
  }

  update(dt) {
    if (!this.group.visible) return;
    this.intensity = THREE.MathUtils.clamp(this.intensity + (this.active ? dt * 2.5 : -dt * 0.8), 0, 1);
    if (!this.active && this.intensity <= 0) {
      this.reset();
      return;
    }

    for (let i = 0; i < FLAME_COUNT; i++) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age < 0) {
        this.alpha[i] = 0;
        continue;
      }
      if (p.age >= p.life) {
        if (!this.active) {
          this.alpha[i] = 0;
          continue;
        }
        this.respawn(i);
      }
      const t = p.age / p.life;
      this.pos[i * 3] += p.vx * dt;
      this.pos[i * 3 + 1] += p.vy * dt;
      this.pos[i * 3 + 2] += p.vz * dt;

      // Hot yellow at the base, orange, then dark red as the tongue thins out at the top
      if (t < 0.4) _tmpColor.copy(FLAME_HOT).lerp(FLAME_MID, t / 0.4);
      else _tmpColor.copy(FLAME_MID).lerp(FLAME_COOL, (t - 0.4) / 0.6);
      this.col[i * 3] = _tmpColor.r;
      this.col[i * 3 + 1] = _tmpColor.g;
      this.col[i * 3 + 2] = _tmpColor.b;

      this.size[i] = p.size * (1 - t * 0.65) * (0.85 + Math.sin(p.age * 40) * 0.15);
      this.alpha[i] = (t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85) * 0.75 * this.intensity;
    }

    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = true;
    attrs.aColor.needsUpdate = true;
    attrs.aAlpha.needsUpdate = true;
    attrs.aSize.needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.group.removeFromParent();
  }
}
