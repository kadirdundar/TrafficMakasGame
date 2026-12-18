import * as THREE from 'three';
import { channelPair } from './packedTexture.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { followSceneEnvironment } from './sceneEnvironment.js';

// The garage the menu car stands in (src/showroom.js walks the player along it). Every car of
// the garage list has its own bay, in list order along +X, with a turntable plate in the floor;
// a car that is not in memory waits under a cover. Built for few draw calls: everything that
// repeats is one instanced or merged mesh, and the lighting is faked with unlit strips except
// two spot lights that follow whichever bays the player stands at (motion-sensor lights).

export const BAY_WIDTH = 5.6;
// Cars stand angled in their bays, nose to the player's left: from the aisle each one is seen
// at the garage's front three-quarter angle (showroom.js → VIEWS.front34)
export const PARK_YAW = 2.3;
export const FOG_COLOR = 0x0a0c10;
export const bayX = (i) => i * BAY_WIDTH;

const CEILING_Y = 3.6;
const WALL_Z = -4.7;
const FRONT_Z = 17; // the aisle runs on behind the player
const END_MARGIN = 4.4; // first / last bay centre to the end wall
const TURNTABLE_R = 2.66; // the longest car (4.87 m) turns inside it
const COVER_LENGTH = 4.8; // the cover mesh is built this long and stretched to each car
const AISLE_LINE_Z = 3.05;
const UP = new THREE.Vector3(0, 1, 0);
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const DIM_FIXTURE = 0.42; // a bay's ceiling strips while nobody stands there
const LIT_FIXTURE = 2.6;
const SPOT_CANDELA = 17;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

function pose(x, y, z, yaw, sx = 1, sy = 1, sz = 1) {
  _p.set(x, y, z);
  _q.setFromAxisAngle(UP, yaw);
  _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s);
}

function canvasTexture(width, height, draw, srgb = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Signs, contact shadows and ring marks are black or white with varying
// coverage. Keep both values so mipmapped edges retain their original look.
function maskMaterial(texture, options = {}) {
  const map = channelPair(texture.image.getContext('2d'), 0, 3);
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, ...options });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      'vec2 mask = texture2D(map, vMapUv).rg; diffuseColor *= vec4(mask.rrr, mask.g);'
    );
  };
  return material;
}

function seededRandom(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

// Polished concrete: soft stains and fine grain, drawn wrapped so the tile repeats seamlessly
function concreteTexture() {
  const tex = canvasTexture(512, 512, (g, s) => {
    const rand = seededRandom(11);
    g.fillStyle = '#a4a4a4';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) {
      const x = rand() * s;
      const y = rand() * s;
      const r = 24 + rand() * 110;
      const tone = rand() > 0.5 ? '255,255,255' : '0,0,0';
      const a = 0.025 + rand() * 0.05;
      for (const ox of [-s, 0, s]) {
        for (const oy of [-s, 0, s]) {
          const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          grad.addColorStop(0, `rgba(${tone},${a})`);
          grad.addColorStop(1, `rgba(${tone},0)`);
          g.fillStyle = grad;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        }
      }
    }
    const img = g.getImageData(0, 0, s, s);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (rand() - 0.5) * 18;
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    // Recessed joints with a narrow polished edge.
    for (const [offset, color] of [[0, '#50545a'], [2, '#c3c7ce']]) {
      g.fillStyle = color;
      g.fillRect(offset, 0, 2, s);
      g.fillRect(0, offset, s, 2);
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Ribbed wall panels, one tile per bay: slats, light from the cove at the top, a dark skirting
function wallTexture() {
  const tex = canvasTexture(512, 256, (g, w, h) => {
    // Bake the light falloff and recessed panel edges once per garage.
    const wash = g.createLinearGradient(0, 0, 0, h);
    wash.addColorStop(0, '#0b0e14');
    wash.addColorStop(0.15, '#212730');
    wash.addColorStop(0.17, '#596574');
    wash.addColorStop(0.46, '#303844');
    wash.addColorStop(1, '#0a0c11');
    g.fillStyle = wash;
    g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) {
      g.fillStyle = '#06091288';
      g.fillRect(x, 0, 3, h);
      g.fillStyle = '#bdcde522';
      g.fillRect(x + 3, 0, 1, h);
    }
    g.fillStyle = '#10131a';
    g.fillRect(0, 36, w, 7);
    g.fillRect(0, 207, w, 49);
    for (let x = 0; x < w; x += 64) {
      g.fillStyle = '#292f38';
      g.fillRect(x + 1, 210, 62, 28);
      g.fillStyle = '#56606d';
      g.fillRect(x + 1, 210, 62, 1);
    }
    for (const x of [78, w - 78]) {
      const spill = g.createLinearGradient(x - 75, 0, x + 75, 0);
      spill.addColorStop(0, '#b8dfff00');
      spill.addColorStop(0.5, '#b8dfff66');
      spill.addColorStop(1, '#b8dfff00');
      g.fillStyle = spill;
      g.fillRect(x - 75, 43, 150, 164);
      g.fillStyle = '#101620';
      g.fillRect(x - 12, 42, 24, 166);
      g.shadowColor = '#a1d8ff';
      g.shadowBlur = 14;
      g.fillStyle = '#d7e8f7';
      g.fillRect(x - 4, 53, 8, 137);
      g.shadowBlur = 0;
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

// Bay plates on the back wall: number, make and model, one row per car of an atlas
function signAtlas(labels) {
  const cell = 128;
  return canvasTexture(512, cell * labels.length, (g, w) => {
    labels.forEach(({ make, model }, i) => {
      const top = i * cell;
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.font = `italic 900 98px ${FONT}`;
      g.textBaseline = 'middle';
      g.fillText(String(i + 1).padStart(2, '0'), 4, top + cell / 2 + 4);
      g.fillStyle = 'rgba(255,255,255,0.28)';
      g.fillRect(150, top + 26, 3, cell - 52);
      g.fillStyle = 'rgba(255,255,255,0.78)';
      g.font = `700 26px ${FONT}`;
      g.fillText(make.toUpperCase(), 176, top + 44, w - 190);
      g.fillStyle = 'rgba(255,255,255,0.92)';
      g.font = `800 39px ${FONT}`;
      g.fillText(model.toUpperCase(), 176, top + 82, w - 190);
    });
  });
}
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function contactShadow() {
  return canvasTexture(256, 256, (g) => {
    const patch = (x, y, width, height) => {
      g.save();
      g.translate(x, y);
      g.scale(width, height);
      const fade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      fade.addColorStop(0, '#000e');
      fade.addColorStop(0.48, '#0008');
      fade.addColorStop(1, '#0000');
      g.fillStyle = fade;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    };
    patch(128, 128, 128, 128);
    for (const y of [63, 193]) {
      patch(128, y, 124, 62);
      for (const x of [51, 205]) patch(x, y, 44, 24);
    }
  });
}

// A fitted car cover: a rounded box pulled into a car's profile (low bonnet and boot, the
// cabin in the middle), hanging to just above the floor, with a few soft folds
function coverGeometry() {
  const geo = new THREE.SphereGeometry(1, 48, 24);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const boxy = (a, e) => Math.sign(a) * Math.abs(a) ** e;
  const halfLength = COVER_LENGTH / 2;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const x = boxy(v.x, 0.42);
    const up = (boxy(v.y, 0.55) + 1) / 2; // 0 at the hem, 1 on the roof
    const z = boxy(v.z, 0.3); // -1 at the nose
    const cabin = Math.exp(-(((z - 0.12) / 0.42) ** 4));
    const top = (0.82 + 0.6 * cabin) * (1 - 0.18 * Math.abs(z) ** 6);
    const fold = Math.sin(z * 9.1 + up * 5) * 0.018 * (1 - up);
    const halfWidth = 0.97 * (1 - 0.24 * up ** 3 * cabin);
    pos.setXYZ(i, x * halfWidth + Math.sign(x) * fold, 0.16 + up * (top - 0.16), z * halfLength);
  }
  geo.computeVertexNormals();
  return geo;
}

// Reflections the car paint picks up: rows of ceiling strips, the lit back wall and the accent
// LED line along the floor, blurred into a PMREM cube once (again when the accent changes)
class GarageReflections {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.target = null;
    const room = new THREE.Mesh(
      new THREE.BoxGeometry(40, 10, 40),
      new THREE.MeshBasicMaterial({ color: 0x1a1d23, side: THREE.BackSide })
    );
    room.position.y = 4;
    this.scene.add(room);
    const strips = [];
    for (let k = -3; k <= 3; k++) {
      const g = new THREE.PlaneGeometry(0.92, 34);
      g.rotateX(Math.PI / 2);
      g.translate(k * 4.2, 8.9, 0);
      strips.push(g);
    }
    const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xf2f5ff).multiplyScalar(3.5), side: THREE.DoubleSide });
    this.scene.add(new THREE.Mesh(mergeGeometries(strips), stripMat));
    const panel = (w, h, intensity, position, rotationY) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdfe6f5).multiplyScalar(intensity), side: THREE.DoubleSide })
      );
      mesh.position.set(...position);
      mesh.rotation.y = rotationY;
      this.scene.add(mesh);
    };
    panel(30, 1.8, 0.85, [0, 3, -19.8], 0);
    panel(30, 1.25, 0.65, [0, 2.4, 19.8], Math.PI);
    this.accentMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 0.3, 48, 1, true), this.accentMat);
    band.position.y = -0.6;
    this.scene.add(band);
  }

  update(accent) {
    this.accentMat.color.copy(accent).multiplyScalar(0.16);
    // The render target owns both the reflection texture and depth buffer.
    // Free the generator's temporary half-float target after each bake.
    const generator = new THREE.PMREMGenerator(this.renderer);
    const previous = this.target;
    try {
      this.target = generator.fromScene(this.scene, 0.04);
    } finally {
      generator.dispose();
    }
    previous?.dispose();
    return this.target.texture;
  }
}

export class GarageHall {
  // labels: one { make, model, length } per bay, in garage-list order
  constructor(renderer, scene, labels) {
    this.scene = scene;
    this.count = labels.length;
    this.lengths = labels.map((l) => l.length ?? 4.7);
    this.level = new Float64Array(this.count); // bay lights, 0 off … 1 on
    this.ring = new Float64Array(this.count); // turntable accent ring of the selected car
    this.yaw = new Float64Array(this.count).fill(PARK_YAW);
    this.covered = labels.map(() => true);
    this.lift = null; // { bay, t }: the cover coming off a car that just arrived
    this.accent = new THREE.Color(0xff2a4b);
    this.reflections = new GarageReflections(renderer);
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    scene.background = new THREE.Color(FOG_COLOR);
    scene.fog = new THREE.Fog(FOG_COLOR, 15, 50);
    this.minX = bayX(0) - END_MARGIN;
    this.maxX = bayX(this.count - 1) + END_MARGIN;
    this.midX = (this.minX + this.maxX) / 2;
    this.length = this.maxX - this.minX;

    this.buildLights();
    this.buildShell();
    this.buildBays(labels);
    for (let i = 0; i < this.count; i++) this.writeBay(i);
  }

  buildLights() {
    const hemi = new THREE.HemisphereLight(0xdde5f2, 0x17191d, 0.95);
    const key = new THREE.DirectionalLight(0xfff3e6, 1.0);
    key.position.set(-3, 9, 7);
    const rim = new THREE.DirectionalLight(0xc9dcff, 0.5);
    rim.position.set(6, 6, -4);
    this.scene.add(hemi, key, rim);
    // Two spot lights for the bays the player is at; while walking one fades out behind and the
    // other comes on ahead. The count never changes, so no shader is rebuilt.
    this.spots = [0, 1].map(() => {
      const spot = new THREE.SpotLight(0xfff4e8, 0, 0, 0.72, 0.85, 1.5);
      spot.userData.bay = -1;
      this.scene.add(spot, spot.target);
      return spot;
    });
  }

  buildShell() {
    const { minX, maxX, midX, length } = this;
    const depth = FRONT_Z - WALL_Z;
    const midZ = (FRONT_Z + WALL_Z) / 2;

    const floorTex = concreteTexture();
    floorTex.repeat.set((length + 30) / 4.5, (depth + 4) / 4.5);
    floorTex.anisotropy = this.anisotropy;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(length + 30, depth + 4),
      followSceneEnvironment(new THREE.MeshStandardMaterial({
        map: floorTex,
        color: 0x555c68,
        roughness: 0.38,
        metalness: 0,
        envMapIntensity: 0.55,
      }))
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(midX, 0, midZ);
    this.addStatic(floor);

    const wallTex = wallTexture();
    wallTex.repeat.set(length / BAY_WIDTH, 1);
    wallTex.offset.x = (minX - bayX(0) + BAY_WIDTH / 2) / BAY_WIDTH;
    wallTex.anisotropy = this.anisotropy;
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(length, CEILING_Y),
      new THREE.MeshBasicMaterial({ map: wallTex, toneMapped: false })
    );
    wall.position.set(midX, CEILING_Y / 2, WALL_Z);
    this.addStatic(wall);

    // Concrete: ceiling, beams across it at every bay line, pillars at the wall, end walls.
    // One mesh, its parts told apart by vertex colour.
    const parts = [];
    const part = (geometry, hex, x, y, z, rotX = 0, rotY = 0) => {
      geometry.rotateX(rotX);
      geometry.rotateY(rotY);
      geometry.translate(x, y, z);
      const color = new THREE.Color(hex);
      const colors = new Float32Array(geometry.attributes.position.count * 3);
      for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      parts.push(geometry);
    };
    part(new THREE.PlaneGeometry(length + 30, depth + 4), 0x1d2026, midX, CEILING_Y, midZ, Math.PI / 2);
    for (let i = -1; i < this.count; i++) {
      const x = bayX(i) + BAY_WIDTH / 2;
      part(new THREE.BoxGeometry(0.36, 0.42, depth), 0x2c2f35, x, CEILING_Y - 0.21, midZ);
      part(new THREE.BoxGeometry(0.52, CEILING_Y, 0.5), 0x4d5159, x, CEILING_Y / 2, WALL_Z + 0.25);
    }
    part(new THREE.PlaneGeometry(depth, CEILING_Y), 0x2a2d33, minX, CEILING_Y / 2, midZ, 0, Math.PI / 2);
    part(new THREE.PlaneGeometry(depth, CEILING_Y), 0x2a2d33, maxX, CEILING_Y / 2, midZ, 0, -Math.PI / 2);
    this.addStatic(new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ vertexColors: true })));

    // Accent LEDs (the menu's accent colour): a line along the top of the wall, one along its
    // foot and one up the face of every pillar
    const leds = [];
    const led = (w, h, x, y, z) => leds.push(new THREE.PlaneGeometry(w, h).translate(x, y, z));
    led(length, 0.035, midX, CEILING_Y - 0.5, WALL_Z + 0.01);
    led(length, 0.03, midX, 0.1, WALL_Z + 0.01);
    for (let i = -1; i < this.count; i++) led(0.035, CEILING_Y - 0.9, bayX(i) + BAY_WIDTH / 2, CEILING_Y / 2 - 0.15, WALL_Z + 0.505);
    this.ledMat = new THREE.MeshBasicMaterial();
    this.addStatic(new THREE.Mesh(mergeGeometries(leds), this.ledMat));

    // Painted line along the front of the bays
    const lineMat = new THREE.MeshStandardMaterial({
      color: 0x50545b,
      roughness: 0.75,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(length - 2, 0.09), lineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(midX, 0.002, AISLE_LINE_Z);
    this.addStatic(line);
  }

  buildBays(labels) {
    const n = this.count;
    const instanced = (geometry, material, count = n) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.frustumCulled = false; // spans the whole row; its parts off screen cost a few vertices
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      return mesh;
    };

    // Turntable plates: brushed metal with a dark seam round the edge
    const disc = new THREE.CircleGeometry(TURNTABLE_R - 0.03, 72);
    const seam = new THREE.RingGeometry(TURNTABLE_R - 0.03, TURNTABLE_R + 0.02, 72);
    const paint = (geometry, hex) => {
      const c = new THREE.Color(hex);
      const colors = new Float32Array(geometry.attributes.position.count * 3);
      for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return geometry;
    };
    const plateGeo = mergeGeometries([paint(disc, 0xffffff), paint(seam, 0x111215)]).rotateX(-Math.PI / 2);
    this.plates = instanced(
      plateGeo,
      followSceneEnvironment(new THREE.MeshStandardMaterial({
        color: 0x555d69,
        vertexColors: true,
        roughness: 0.32,
        metalness: 0.6,
        envMapIntensity: 0.6,
      }))
    );
    for (let i = 0; i < n; i++) this.plates.setMatrixAt(i, pose(bayX(i), 0.001, 0, 0));

    // Soft contact shadow under every car or cover
    this.shadows = instanced(
      new THREE.PlaneGeometry(2.78, 5.5).rotateX(-Math.PI / 2),
      maskMaterial(contactShadow())
    );
    this.shadows.renderOrder = 1;

    // Accent ring round the selected car's turntable and its glow, in one texture
    const ringTex = canvasTexture(512, 512, (g, s) => {
      const c = s / 2;
      const ring = (TURNTABLE_R / (TURNTABLE_R * 1.22)) * c;
      const glow = g.createRadialGradient(c, c, ring * 0.72, c, c, c);
      glow.addColorStop(0, 'rgba(255,255,255,0)');
      glow.addColorStop(0.56, 'rgba(255,255,255,0.17)');
      glow.addColorStop(0.68, 'rgba(255,255,255,0.05)');
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = glow;
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(255,255,255,0.95)';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(c, c, ring, 0, Math.PI * 2);
      g.stroke();
      // Machined inner lip and segmented markers share the accent texture.
      g.translate(c, c);
      g.strokeStyle = '#ffffff38';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(0, 0, ring - 24, 0, Math.PI * 2);
      g.stroke();
      for (let i = 0; i < 96; i++) {
        g.rotate(Math.PI / 48);
        g.fillStyle = i % 8 === 0 ? '#ffffff88' : '#ffffff30';
        g.fillRect(ring - 19, -1, i % 8 === 0 ? 13 : 6, 2);
      }
    });
    this.rings = instanced(
      new THREE.PlaneGeometry(TURNTABLE_R * 2.44, TURNTABLE_R * 2.44).rotateX(-Math.PI / 2),
      maskMaterial(ringTex, { blending: THREE.AdditiveBlending })
    );
    this.rings.renderOrder = 2;

    const coverMat = new THREE.MeshStandardMaterial({ color: 0x4a505b, roughness: 0.93, metalness: 0, envMapIntensity: 0.12 });
    this.coverMesh = instanced(coverGeometry(), followSceneEnvironment(coverMat));
    // The cover coming off: a copy of one cover that rises a little and fades out, so the car
    // shows through it. Visible only while it lifts (showroom.js compiles it up front).
    const liftMat = followSceneEnvironment(coverMat.clone());
    liftMat.transparent = true;
    liftMat.depthWrite = false;
    this.liftMesh = new THREE.Mesh(this.coverMesh.geometry, liftMat);
    this.liftMesh.matrixAutoUpdate = false;
    this.liftMesh.renderOrder = 3;
    this.scene.add(this.liftMesh);

    // Ceiling strips: two over every bay (bright while the player is there) and one long one
    // over the aisle
    this.fixtures = instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), n * 2 + 1);
    for (let i = 0; i < n; i++) {
      for (const side of [0, 1]) {
        this.fixtures.setMatrixAt(i * 2 + side, pose(bayX(i), CEILING_Y - 0.03, side ? 0.9 : -1.3, 0, 3.4, 0.05, 0.16));
      }
    }
    this.fixtures.setMatrixAt(n * 2, pose(this.midX, CEILING_Y - 0.03, AISLE_LINE_Z + 1.6, 0, this.length - 1, 0.05, 0.16));
    this.fixtures.setColorAt(n * 2, _c.setScalar(1.5));

    // Bay plates on the wall
    const signs = labels.map((_, i) => {
      const g = new THREE.PlaneGeometry(3.35, 0.84);
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setY(k, (n - 1 - i + uv.getY(k)) / n);
      return g.translate(bayX(i), 2.37, WALL_Z + 0.03);
    });
    const signGeometry = mergeGeometries(signs);
    this.signColors = new THREE.BufferAttribute(new Float32Array(n * 4 * 4), 4);
    for (let k = 0; k < n * 4; k++) this.signColors.setXYZW(k, 0.75, 0.75, 0.75, 0.08);
    signGeometry.setAttribute('color', this.signColors);
    this.addStatic(new THREE.Mesh(signGeometry, maskMaterial(signAtlas(labels), { vertexColors: true })));
  }

  addStatic(mesh) {
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.scene.add(mesh);
    return mesh;
  }

  // Instance data of one bay: its car's turn on the plate, the cover (lifting off when its car
  // arrives), the lights and the accent ring
  writeBay(i) {
    const x = bayX(i);
    const yaw = this.yaw[i];
    const stretch = this.lengths[i] / COVER_LENGTH;
    this.shadows.setMatrixAt(i, pose(x, 0.004, 0, yaw, 1, 1, this.lengths[i] / 4.85));
    this.coverMesh.setMatrixAt(i, this.covered[i] ? pose(x, 0, 0, yaw, 1, 1, stretch) : HIDDEN);
    if (this.lift?.bay === i) {
      const t = this.lift.t;
      this.liftMesh.matrix.copy(pose(x, 0.45 * t * t, 0, yaw, 1 + 0.04 * t, 1 + 0.08 * t, stretch * (1 + 0.03 * t)));
      this.liftMesh.material.opacity = 1 - easeInOut(t);
    }
    const fixture = DIM_FIXTURE + (LIT_FIXTURE - DIM_FIXTURE) * this.level[i];
    this.fixtures.setColorAt(i * 2, _c.setScalar(fixture));
    this.fixtures.setColorAt(i * 2 + 1, _c.setScalar(fixture));
    const ring = this.ring[i];
    this.rings.setMatrixAt(i, ring > 0.001 ? pose(x, 0.006, 0, 0) : HIDDEN);
    this.rings.setColorAt(i, _c.copy(this.accent).multiplyScalar(ring));
    this.dirty = true;
  }

  setYaw(i, yaw) {
    if (this.yaw[i] === yaw) return;
    this.yaw[i] = yaw;
    this.writeBay(i);
  }

  // A car stands in the bay (its cover lifts off when `animate`) or has gone (covered again)
  setCovered(i, covered, animate = false) {
    if (covered === this.covered[i]) return;
    this.covered[i] = covered;
    if (this.lift?.bay === i || (animate && !covered)) this.endLift();
    if (animate && !covered) {
      this.lift = { bay: i, t: 0 };
      this.liftMesh.visible = true;
    }
    this.writeBay(i);
  }

  endLift() {
    this.lift = null;
    this.liftMesh.visible = false;
  }

  // Each frame: bay lights come on where the player stands (fast) and go off behind (slower),
  // the selected car's ring fades in once the player has arrived, and a cover comes off
  update(dt, standX, selected) {
    for (let i = 0; i < this.count; i++) {
      const near = Math.abs(standX - bayX(i)) < BAY_WIDTH * 0.55 ? 1 : 0;
      const arrived = i === selected && Math.abs(standX - bayX(i)) < 0.9 ? 1 : 0;
      const level = approach(this.level[i], near, dt * 3.2, dt * 1.1);
      const ring = approach(this.ring[i], arrived, dt * 2.2, dt * 3);
      const lifting = this.lift?.bay === i;
      if (lifting) this.lift.t = Math.min(1, this.lift.t + dt / 0.7);
      if (level !== this.level[i]) {
        // Only the four vertices of a sign whose bay light is changing.
        const opacity = 0.08 + 0.92 * level;
        for (let k = 0; k < 4; k++) this.signColors.setW(i * 4 + k, opacity);
        this.signColors.needsUpdate = true;
      }
      if (level !== this.level[i] || ring !== this.ring[i] || lifting) {
        this.level[i] = level;
        this.ring[i] = ring;
        this.writeBay(i);
      }
    }
    if (this.lift?.t >= 1) this.endLift();
    if (this.dirty) {
      this.dirty = false;
      for (const mesh of [this.shadows, this.coverMesh, this.rings, this.fixtures]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      this.placeSpots();
    }
  }

  // The two spot lights go to the two brightest bays
  placeSpots() {
    let a = -1;
    let b = -1;
    for (let i = 0; i < this.count; i++) {
      if (this.level[i] <= 0) continue;
      if (a < 0 || this.level[i] > this.level[a]) {
        b = a;
        a = i;
      } else if (b < 0 || this.level[i] > this.level[b]) b = i;
    }
    const want = [a, b];
    // A spot keeps its bay if that bay still needs one, so a lit bay never swaps lights
    const free = this.spots.filter((spot) => spot.userData.bay < 0 || !want.includes(spot.userData.bay));
    for (const bay of want) {
      if (bay < 0 || this.spots.some((spot) => spot.userData.bay === bay)) continue;
      const spot = free.shift();
      spot.userData.bay = bay;
      spot.position.set(bayX(bay) + 0.2, CEILING_Y - 0.08, 0.9);
      spot.target.position.set(bayX(bay), 0, -0.2);
      spot.target.updateMatrixWorld();
    }
    for (const spot of free) spot.userData.bay = -1;
    for (const spot of this.spots) {
      spot.intensity = spot.userData.bay < 0 ? 0 : SPOT_CANDELA * easeInOut(this.level[spot.userData.bay]);
    }
  }

  // Menu accent colour: the LEDs, the selected turntable's ring and the reflections
  setAccent(color) {
    if (this.reflections.target && this.accent.equals(color)) return;
    this.accent.copy(color);
    this.ledMat.color.copy(color).multiplyScalar(1.3);
    for (let i = 0; i < this.count; i++) this.writeBay(i);
    this.scene.environment = this.reflections.update(color);
  }
}

function approach(value, target, up, down) {
  if (value < target) return Math.min(target, value + up);
  if (value > target) return Math.max(target, value - down);
  return value;
}

const easeInOut = (t) => t * t * (3 - 2 * t);
