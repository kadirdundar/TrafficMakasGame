import * as THREE from 'three';
import { DEFAULT_CAR_ID, getCar } from './cars/index.js';
import { disposeObject3D } from './disposeObject.js';

// 3D cabins kept loaded (see trimCockpitCache)
const COCKPIT_CACHE_SIZE = 2;

export const AMBIENT_COLORS = {
  cyan: { hex: 0x00f0ff, css: '#00f0ff', name: 'Buz Mavisi' },
  purple: { hex: 0xb829ff, css: '#b829ff', name: 'Neon Mor' },
  red: { hex: 0xff1e42, css: '#ff1e42', name: 'Sport Kırmızı' },
  emerald: { hex: 0x00ff88, css: '#00ff88', name: 'Zümrüt Yeşili' },
  amber: { hex: 0xffaa00, css: '#ffaa00', name: 'Altın Kehribar' },
};

// Lettering between the dials per car.js → cockpit.cluster ('audi' draws rings, 'vw' a roundel)
const CLUSTER_LETTERING = {
  mercedes: { text: 'AMG', size: 0.1, italic: true },
  brabus: { text: 'BRABUS', size: 0.09, italic: true },
  porsche: { text: 'PORSCHE', size: 0.08, italic: true },
  toyota: { text: 'TOYOTA', size: 0.08 },
  ford: { text: 'Ford', size: 0.11, italic: true },
  ferrari: { text: 'FERRARI', size: 0.08, italic: true },
};

export class CarCockpit {
  constructor(renderer) {
    this.renderer = renderer;
    this.group = new THREE.Group();

    this.overlayCanvas = document.getElementById('cockpit-canvas');

    // Cabin ambient light: red unless the player picked another (kept between visits)
    let savedAmbient = null;
    try {
      savedAmbient = localStorage.getItem('otoban_ambient');
    } catch (_) {}
    this.ambientKey = AMBIENT_COLORS[savedAmbient] ? savedAmbient : 'red';
    this.speedoMaxKmh = 260; // end of the speedometer scale (faster cars get a longer one)
    this.makasFlashIntensity = 0;

    // Wipers state
    this.wipersEnabled = false;
    this.wiperPhase = 0;

    // Steering angle visual
    this.currentSteerVisual = 0;

    // The cabin mirrors sample the render target directly.
    this.mirrorW = 0;
    this.mirrorH = 0;
    this.mirrorRenderTarget = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      samples: 2,
    });
    this.mirrorFrame = 0;
    this.resizeMirror();

    this.mirrorCamera = new THREE.PerspectiveCamera(52, 2.0, 0.5, 150);
    this.group.add(this.mirrorCamera);
    this.mirrorCamera.position.set(0, 1.35, 1.8);
    this.mirrorCamera.rotation.set(0, Math.PI, 0);

    this.carType = DEFAULT_CAR_ID;
    this.cockpitCache = new Map();
    this.currentInteriorCar = null;
    this.lastEyeAnchor = null;
    this.interior3d = null;
    this.pendingInteriors = new Map(); // car id -> loading promise
  }

  get is3D() {
    return Boolean(this.interior3d);
  }

  // Sets or swaps the car interior (a car id from src/cars/). Cached in memory after first load.
  // One download per car even if the player switches cars while it is still loading; only the
  // car selected when a download finishes is shown.
  async setCarType(carType, eyeAnchor) {
    if (!carType) return;
    const key = getCar(carType).id;
    this.carType = key;
    if (eyeAnchor) this.lastEyeAnchor = eyeAnchor;

    if (this.currentInteriorCar === key && this.interior3d) {
      this.interior3d.group.visible = !this.exteriorView;
      return;
    }
    this.detachInterior();
    if (this.cockpitCache.has(key)) {
      const interior = this.cockpitCache.get(key);
      this.cockpitCache.delete(key); // most recently used goes last
      this.cockpitCache.set(key, interior);
      this.attachInterior(key, interior);
      return;
    }

    let pending = this.pendingInteriors.get(key);
    if (!pending) {
      pending = import('./cockpit3d.js')
        .then(({ loadCockpit3D }) =>
          loadCockpit3D({
            carType: key,
            eyeAnchor: this.lastEyeAnchor || eyeAnchor,
            mirrorTexture: this.mirrorRenderTarget.texture,
            paintScreen: this.paint3DScreen.bind(this),
          })
        )
        .then((interior) => {
          this.cockpitCache.set(key, interior);
          this.trimCockpitCache(key);
          return interior;
        })
        .finally(() => this.pendingInteriors.delete(key));
      this.pendingInteriors.set(key, pending);
    }
    try {
      const interior = await pending;
      if (this.carType === key) this.attachInterior(key, interior);
    } catch (err) {
      console.warn(`${key} 3D kokpit yüklenemedi:`, err);
    }
  }

  // A cabin's textures take 20-50 MB of GPU memory once decoded: only the last few cabins stay
  // loaded (going back to the previous car is still instant), the oldest are freed.
  trimCockpitCache(keepKey) {
    for (const [key, interior] of this.cockpitCache) {
      if (this.cockpitCache.size <= COCKPIT_CACHE_SIZE) break;
      if (key === keepKey || interior === this.interior3d) continue;
      this.cockpitCache.delete(key);
      disposeObject3D(interior.group);
    }
  }

  attachInterior(key, interior) {
    if (this.interior3d === interior) return;
    this.detachInterior();
    this.interior3d = interior;
    this.mirrorFrame = 0;
    this.group.add(interior.group);
    interior.group.visible = !this.exteriorView;
    this.currentInteriorCar = key;
  }

  detachInterior() {
    if (!this.interior3d) return;
    this.interior3d.group.visible = false;
    this.group.remove(this.interior3d.group);
    this.interior3d = null;
    this.currentInteriorCar = null;
  }

  paint3DScreen(name, ctx, w, h, s) {
    // A car can draw its own displays (car.js → cockpit.screenPainters: { <screen name>: fn })
    const own = getCar(this.carType)?.cockpit?.screenPainters?.[name];
    if (own) {
      const accent = AMBIENT_COLORS[this.ambientKey]?.css || '#00f0ff';
      own(ctx, w, h, { ...s, redline: this.redlineRpm ?? 6500, speedoMax: this.speedoMaxKmh, accent });
      return;
    }
    if (name !== 'cluster') return;
    const style = getCar(this.carType)?.cockpit?.cluster || 'mercedes';
    if (style === 'bmw') {
      this.drawBmwClusterScreen(ctx, w, h, s.speedKmh, s.rpm, s.gear, s.highBeam, s.odometerKm);
    } else {
      this.drawVirtualCockpitScreen(ctx, 0, 0, w, h, s.speedKmh, s.rpm, s.gear, s.highBeam, s.odometerKm, style);
    }
  }

  setExteriorView(on) {
    this.exteriorView = Boolean(on);
    if (this.interior3d) this.interior3d.group.visible = !this.exteriorView;
  }

  setSpeedoMax(kmh) {
    this.speedoMaxKmh = kmh;
  }

  setAmbientColor(key) {
    if (!AMBIENT_COLORS[key]) key = 'red';
    this.ambientKey = key;
    try {
      localStorage.setItem('otoban_ambient', key);
    } catch (_) {}
    return AMBIENT_COLORS[key];
  }

  cycleAmbientColor() {
    const keys = Object.keys(AMBIENT_COLORS);
    const idx = keys.indexOf(this.ambientKey);
    const nextKey = keys[(idx + 1) % keys.length];
    return this.setAmbientColor(nextKey);
  }

  triggerMakasCockpitPulse() {
    this.makasFlashIntensity = 1.0;
  }

  toggleWipers(forceState) {
    if (typeof forceState === 'boolean') {
      this.wipersEnabled = forceState;
    } else {
      this.wipersEnabled = !this.wipersEnabled;
    }
    return this.wipersEnabled;
  }

  // The rear-view mirror covers ~14% of the screen width; match that in device pixels
  resizeMirror() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.mirrorSaver ? 1.25 : 2);
    const w = Math.max(this.mirrorSaver ? 128 : 160, Math.min(512, Math.round((window.innerWidth * dpr * 0.15) / 16) * 16));
    if (w === this.mirrorW) return;
    this.mirrorW = w;
    this.mirrorH = w / 2;
    this.mirrorRenderTarget.setSize(this.mirrorW, this.mirrorH);
    this.mirrorFrame = 0; // a resized target is blank: redraw it on this frame
  }

  // Builds the mirror pass's shaders ahead of time, in the state renderRearMirror draws in: its
  // render target bound and the cabin hidden (the cabin light changes every shader's light count)
  compileRearMirror(object, scene = object, asyncCompile = false) {
    if (!this.renderer) return;
    const prevTarget = this.renderer.getRenderTarget();
    const cabin = this.interior3d?.group;
    const visible = cabin?.visible;
    try {
      if (cabin) cabin.visible = false;
      this.renderer.setRenderTarget(this.mirrorRenderTarget);
      return asyncCompile
        ? this.renderer.compileAsync(object, this.mirrorCamera, scene)
        : this.renderer.compile(object, this.mirrorCamera, scene);
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      if (cabin) cabin.visible = visible;
    }
  }

  compileRearMirrorAsync(object, scene = object) {
    return this.compileRearMirror(object, scene, true);
  }

  // Redrawn every other frame: a full second scene pass is the costliest part of a frame,
  // and a 30 Hz rear view is indistinguishable in a mirror this small.
  // mirrorDetail(on): called with true right before the mirror pass and false right after, so the
  // game can draw things in lighter detail in the mirror than in the main view (the traffic)
  renderRearMirror(scene, mirrorDetail = null, busy = true, timings) {
    if (!this.renderer || this.exteriorView || !this.interior3d) return;
    this.resizeMirror();
    const interval = busy ? 2 : this.mirrorSaver ? 3 : 4;
    if (this.mirrorFrame++ % interval !== 0) return;
    timings?.begin('mirror');
    const prevTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.mirrorRenderTarget);
    this.renderer.clear();

    const cabin = this.interior3d.group;
    const visible = cabin.visible;
    cabin.visible = false;
    try {
      mirrorDetail?.(true);
      this.renderer.render(scene, this.mirrorCamera);
    } finally {
      timings?.end();
      cabin.visible = visible;
      this.renderer.setRenderTarget(prevTarget);
      mirrorDetail?.(false);
    }
    return true;
  }

  update(dt, state) {
    this.redlineRpm = state.redline ?? 6500; // the rev counter turns red just under it
    const { speedKmh, steerInput } = state;

    // Realistic highway steering wheel angle:
    // On a real highway (90-260 km/h), lane changes & makas maneuvers use ~25° to 38° (0.45 - 0.66 rad),
    // not full parking-lot lock. Angle also tightens slightly as speed increases.
    const speedFactor = Math.min(1, Math.max(0, ((speedKmh || 90) - 60) / 200));
    const maxWheelRad = 0.85 - speedFactor * 0.25; // ~49° at low speed, ~34° at 260 km/h
    const targetWheelAngle = steerInput * maxWheelRad;
    this.currentSteerVisual = THREE.MathUtils.lerp(
      this.currentSteerVisual,
      targetWheelAngle,
      Math.min(1, dt * 16)
    );

    // Animate wipers
    if (this.wipersEnabled || this.wiperPhase > 0.01) {
      this.wiperPhase += dt * 4.2;
      if (!this.wipersEnabled && this.wiperPhase >= Math.PI) {
        this.wiperPhase = 0;
      } else {
        this.wiperPhase %= Math.PI;
      }
    }

    if (this.makasFlashIntensity > 0) {
      this.makasFlashIntensity = Math.max(0, this.makasFlashIntensity - dt * 2.5);
    }

    if (this.exteriorView || !this.interior3d) return;
    this.interior3d.update({
      screenState: state,
      speedoMax: this.speedoMaxKmh,
      steerAngle: this.currentSteerVisual,
      night: Number(state.cabinNight) || 0, // 0 day … 1 night
      aspect: (this.overlayCanvas.clientWidth || window.innerWidth) / (this.overlayCanvas.clientHeight || window.innerHeight),
      ambientHex: AMBIENT_COLORS[this.ambientKey]?.hex ?? 0x00f0ff,
      flash: this.makasFlashIntensity,
      wiperSweep: Math.sin(this.wiperPhase),
      wipersVisible: this.wipersEnabled || this.wiperPhase > 0.01,
      dt,
      raining: Boolean(state.rainOnGlass),
      speedKmh: speedKmh || 0,
    });
  }

  // Two-dial cluster: tachometer (left), speedometer (right), digital speed in the middle; the
  // badge between the dials follows the brand ('audi' rings, 'mercedes' AMG lettering).
  // Faces, ticks and numbers never change, so they are drawn once into a cached canvas; each
  // repaint only adds the arcs, needles and readouts. Sizes follow `fh`, the height capped by
  // the width, so squarer screens than the A8's (2.6:1) keep the dials apart.
  drawVirtualCockpitScreen(ctx, x, y, w, h, speedKmh, rpm, gear, highBeam, odometerKm, brand = 'audi') {
    const accent = AMBIENT_COLORS[this.ambientKey]?.css || '#00f0ff';
    const scale = Math.max(1, ctx.getTransform().a);
    const fh = Math.min(h, w * 0.385);
    const layout = {
      r: fh * 0.43,
      tach: { cx: x + w * 0.2, cy: y + h * 0.52 },
      speedo: { cx: x + w * 0.8, cy: y + h * 0.52 },
      centerX: x + w * 0.5,
    };

    ctx.save();
    ctx.drawImage(this.getClusterFace(w, h, scale, brand), x, y, w, h);

    const { r, tach, speedo, centerX } = layout;
    this.drawClusterNeedle(ctx, tach.cx, tach.cy, r, Math.min(1, rpm / 8000), rpm > this.redlineRpm - 250 ? '#ff3b4f' : accent);
    this.drawClusterNeedle(ctx, speedo.cx, speedo.cy, r, Math.min(1, speedKmh / this.speedoMaxKmh), accent);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Gear inside the tachometer (tiptronic D1..D8)
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${fh * 0.17}px system-ui, sans-serif`;
    ctx.fillText(`D${gear}`, tach.cx, tach.cy + r * 0.5);

    // Speed in the middle, between the dials
    ctx.font = `800 ${fh * 0.3}px system-ui, sans-serif`;
    ctx.fillText(String(Math.round(speedKmh)), centerX, y + h * 0.52);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${fh * 0.09}px system-ui, sans-serif`;
    ctx.fillText('km/h', centerX, y + h * 0.7);
    ctx.fillText(`${Math.floor(odometerKm)} km`, centerX, y + h * 0.88);

    if (highBeam) {
      ctx.fillStyle = '#3b82f6';
      ctx.font = `800 ${fh * 0.11}px system-ui, sans-serif`;
      ctx.fillText('≡D', centerX, y + h * 0.13);
    }
    ctx.restore();
  }

  // Dial geometry shared by the cached faces and the live needles: 270° sweep from bottom-left
  static DIAL_START = Math.PI * 0.75;
  static DIAL_SWEEP = Math.PI * 1.5;

  getClusterFace(w, h, scale, brand = 'audi') {
    const key = `${brand}|${this.speedoMaxKmh}|${w}x${h}@${scale.toFixed(2)}`;
    if (this._clusterFace?.key === key) return this._clusterFace.canvas;

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const c = canvas.getContext('2d');
    c.scale(scale, scale);

    // Rounded glass panel with a soft vignette
    c.beginPath();
    c.roundRect(0, 0, w, h, h * 0.18);
    c.clip();
    const bg = c.createRadialGradient(w / 2, h * 0.45, h * 0.1, w / 2, h * 0.5, w * 0.6);
    bg.addColorStop(0, '#111a2b');
    bg.addColorStop(1, '#05070c');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);

    const fh = Math.min(h, w * 0.385);
    const r = fh * 0.43;
    this.drawDialFace(c, w * 0.2, h * 0.52, r, { max: 8, major: 1, minor: 0.5, label: 1, redFrom: 6.5, unit: 'x1000/min' });
    this.drawDialFace(c, w * 0.8, h * 0.52, r, { max: this.speedoMaxKmh, major: 20, minor: 10, label: 40, unit: 'km/h' });

    const lettering = CLUSTER_LETTERING[brand];
    if (lettering) {
      // Brand lettering above the digital speed
      c.fillStyle = '#e2e8f0';
      c.font = `${lettering.italic ? 'italic ' : ''}800 ${fh * lettering.size}px system-ui, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(lettering.text, w / 2, h * 0.27);
    } else if (brand === 'vw') {
      // VW roundel above the digital speed
      const ringR = fh * 0.075;
      const cy = h * 0.27;
      c.strokeStyle = '#cbd5e1';
      c.lineWidth = fh * 0.012;
      c.beginPath();
      c.arc(w / 2, cy, ringR, 0, Math.PI * 2);
      c.stroke();
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(w / 2 - ringR * 0.55, cy - ringR * 0.6);
      c.lineTo(w / 2 - ringR * 0.25, cy + ringR * 0.05);
      c.lineTo(w / 2, cy - ringR * 0.35);
      c.lineTo(w / 2 + ringR * 0.25, cy + ringR * 0.05);
      c.lineTo(w / 2 + ringR * 0.55, cy - ringR * 0.6);
      c.moveTo(w / 2 - ringR * 0.45, cy + ringR * 0.05);
      c.lineTo(w / 2 - ringR * 0.25, cy + ringR * 0.75);
      c.lineTo(w / 2, cy + ringR * 0.2);
      c.lineTo(w / 2 + ringR * 0.25, cy + ringR * 0.75);
      c.lineTo(w / 2 + ringR * 0.45, cy + ringR * 0.05);
      c.stroke();
    } else {
      // Audi rings above the digital speed
      const ringR = fh * 0.045;
      c.strokeStyle = '#cbd5e1';
      c.lineWidth = fh * 0.012;
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(w / 2 + (i - 1.5) * ringR * 1.45, h * 0.27, ringR, 0, Math.PI * 2);
        c.stroke();
      }
    }

    this._clusterFace = { key, canvas };
    return canvas;
  }

  drawDialFace(c, cx, cy, r, { max, major, minor, label, redFrom = null, unit }) {
    const { DIAL_START, DIAL_SWEEP } = CarCockpit;
    const angleOf = (v) => DIAL_START + DIAL_SWEEP * (v / max);

    const face = c.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    face.addColorStop(0, '#0d1422');
    face.addColorStop(1, '#070a12');
    c.fillStyle = face;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();

    c.strokeStyle = '#334155';
    c.lineWidth = r * 0.03;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.stroke();

    if (redFrom !== null) {
      c.strokeStyle = 'rgba(255, 59, 79, 0.85)';
      c.lineWidth = r * 0.06;
      c.beginPath();
      c.arc(cx, cy, r * 0.9, angleOf(redFrom), angleOf(max));
      c.stroke();
    }

    c.lineCap = 'round';
    for (let v = 0; v <= max + 1e-6; v += minor) {
      const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const a = angleOf(v);
      const r0 = r * (isMajor ? 0.76 : 0.82);
      c.strokeStyle = redFrom !== null && v >= redFrom ? '#ff3b4f' : isMajor ? '#e2e8f0' : '#64748b';
      c.lineWidth = r * (isMajor ? 0.035 : 0.022);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * r * 0.88, cy + Math.sin(a) * r * 0.88);
      c.stroke();
    }

    c.fillStyle = '#cbd5e1';
    c.font = `600 ${r * 0.16}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let v = 0; v <= max + 1e-6; v += label) {
      const a = angleOf(v);
      c.fillText(String(v), cx + Math.cos(a) * r * 0.6, cy + Math.sin(a) * r * 0.6);
    }
    c.fillStyle = '#64748b';
    c.font = `500 ${r * 0.11}px system-ui, sans-serif`;
    c.fillText(unit, cx, cy + r * 0.78);
  }

  // Live part of a dial: a lit arc up to the value and a needle with a soft halo
  drawClusterNeedle(ctx, cx, cy, r, norm, color) {
    const { DIAL_START, DIAL_SWEEP } = CarCockpit;
    const a = DIAL_START + DIAL_SWEEP * Math.max(0.005, norm);

    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = color;
    ctx.lineWidth = r * 0.05;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.94, DIAL_START, a);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const x0 = cx + Math.cos(a) * r * 0.22;
    const y0 = cy + Math.sin(a) * r * 0.22;
    const x1 = cx + Math.cos(a) * r * 0.9;
    const y1 = cy + Math.sin(a) * r * 0.9;
    ctx.strokeStyle = 'rgba(255, 70, 50, 0.3)';
    ctx.lineWidth = r * 0.12;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = '#ff5a3c';
    ctx.lineWidth = r * 0.045;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // BMW Live Cockpit: two open hexagon frames (speed left, revs right) whose edges light up with
  // the value, the digital speed inside the left frame and the gear inside the right one
  static bmwFrame(cx, cy, r, side) {
    // Five corners of a hexagon with pointy sides, open towards the screen centre (side -1 = left
    // frame, +1 = right frame), traced from the bottom to the top
    return [60, 120, 180, 240, 300].map((deg) => {
      const a = (deg * Math.PI) / 180;
      return [cx - side * Math.cos(a) * r, cy + Math.sin(a) * r];
    });
  }

  static tracePolyline(c, pts, t) {
    const lens = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      lens.push(l);
      total += l;
    }
    let left = total * Math.min(1, Math.max(0, t));
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length && left > 0; i++) {
      const k = Math.min(1, left / lens[i - 1]);
      c.lineTo(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k);
      left -= lens[i - 1];
    }
  }

  static polylinePoint(pts, t) {
    const segs = pts.length - 1;
    const f = Math.min(segs - 1e-6, Math.max(0, t * segs));
    const i = Math.floor(f);
    const k = f - i;
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k];
  }

  getBmwClusterFace(w, h, scale) {
    const key = `bmw|${this.speedoMaxKmh}|${w}x${h}@${scale.toFixed(2)}`;
    if (this._bmwClusterFace?.key === key) return this._bmwClusterFace.canvas;

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const c = canvas.getContext('2d');
    c.scale(scale, scale);

    const bg = c.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#070a10');
    bg.addColorStop(1, '#020305');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);

    const r = h * 0.44;
    const frames = [
      { cx: w * 0.21, side: -1, max: this.speedoMaxKmh, major: 20, label: 40, redFrom: null },
      { cx: w * 0.79, side: 1, max: 8, major: 1, label: 1, redFrom: 6.5 },
    ];
    c.lineJoin = 'round';
    for (const f of frames) {
      const pts = CarCockpit.bmwFrame(f.cx, h * 0.5, r, f.side);
      c.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      c.lineWidth = h * 0.012;
      c.beginPath();
      CarCockpit.tracePolyline(c, pts, 1);
      c.stroke();

      const inner = CarCockpit.bmwFrame(f.cx, h * 0.5, r * 0.86, f.side);
      c.font = `600 ${h * 0.07}px system-ui, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let v = 0; v <= f.max + 1e-6; v += f.major) {
        const t = v / f.max;
        const [x0, y0] = CarCockpit.polylinePoint(pts, t);
        const [x1, y1] = CarCockpit.polylinePoint(inner, t);
        const red = f.redFrom !== null && v >= f.redFrom;
        c.strokeStyle = red ? '#ff3b4f' : '#94a3b8';
        c.lineWidth = h * 0.01;
        c.beginPath();
        c.moveTo(x0, y0);
        c.lineTo(x1, y1);
        c.stroke();
        if (Math.abs(v / f.label - Math.round(v / f.label)) < 1e-6) {
          const [lx, ly] = CarCockpit.polylinePoint(CarCockpit.bmwFrame(f.cx, h * 0.5, r * 0.7, f.side), t);
          c.fillStyle = red ? '#ff6b7a' : '#cbd5e1';
          c.fillText(String(v), lx, ly);
        }
      }
    }

    // M tricolour stripe above the centre panel
    const sw = w * 0.05;
    ['#5fb4e6', '#1f3a93', '#e4002b'].forEach((col, i) => {
      c.fillStyle = col;
      c.fillRect(w / 2 - sw * 1.5 + i * sw, h * 0.1, sw * 0.85, h * 0.03);
    });

    this._bmwClusterFace = { key, canvas };
    return canvas;
  }

  drawBmwClusterScreen(ctx, w, h, speedKmh, rpm, gear, highBeam, odometerKm) {
    const accent = AMBIENT_COLORS[this.ambientKey]?.css || '#00f0ff';
    const scale = Math.max(1, ctx.getTransform().a);
    ctx.save();
    ctx.drawImage(this.getBmwClusterFace(w, h, scale), 0, 0, w, h);

    const r = h * 0.44;
    const cy = h * 0.5;
    const speedPts = CarCockpit.bmwFrame(w * 0.21, cy, r, -1);
    const revPts = CarCockpit.bmwFrame(w * 0.79, cy, r, 1);
    const revNorm = Math.min(1, rpm / 8000);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [pts, t, color] of [
      [speedPts, Math.min(1, speedKmh / this.speedoMaxKmh), accent],
      [revPts, revNorm, rpm > this.redlineRpm - 250 ? '#ff3b4f' : '#f97316'],
    ]) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = h * 0.07;
      ctx.beginPath();
      CarCockpit.tracePolyline(ctx, pts, t);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = h * 0.025;
      ctx.beginPath();
      CarCockpit.tracePolyline(ctx, pts, t);
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${h * 0.26}px system-ui, sans-serif`;
    ctx.fillText(String(Math.round(speedKmh)), w * 0.235, cy);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${h * 0.075}px system-ui, sans-serif`;
    ctx.fillText('km/h', w * 0.235, cy + h * 0.16);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${h * 0.24}px system-ui, sans-serif`;
    ctx.fillText(`D${gear}`, w * 0.765, cy);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${h * 0.07}px system-ui, sans-serif`;
    ctx.fillText('x1000/min', w * 0.765, cy + h * 0.16);

    // Centre panel: mode, odometer and a lane bar in the ambient colour
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `700 ${h * 0.09}px system-ui, sans-serif`;
    ctx.fillText('M POWER', w / 2, h * 0.32);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${h * 0.075}px system-ui, sans-serif`;
    ctx.fillText(`${Math.floor(odometerKm)} km`, w / 2, h * 0.84);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = h * 0.015;
    ctx.beginPath();
    ctx.moveTo(w * 0.455, h * 0.72);
    ctx.lineTo(w * 0.475, h * 0.44);
    ctx.moveTo(w * 0.545, h * 0.72);
    ctx.lineTo(w * 0.525, h * 0.44);
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (highBeam) {
      ctx.fillStyle = '#3b82f6';
      ctx.font = `800 ${h * 0.1}px system-ui, sans-serif`;
      ctx.fillText('≡D', w / 2, h * 0.2);
    }
    ctx.restore();
  }
}
