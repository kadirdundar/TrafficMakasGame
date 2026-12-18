import * as THREE from 'three';
import { FrameCap } from './frameCap.js';
import { CAR_LIST, DEFAULT_CAR_ID, loadCarExterior } from './cars/index.js';
import { GarageHall, PARK_YAW, bayX } from './garageScene.js';

// Start-menu garage, seen in first person: the player stands in the aisle of a garage whose bays
// hold every car of the garage list (src/garageScene.js) and looks at the selected one; the cars
// either side show at the edges of the view, as they would. Picking another car walks there
// along the row: the head turns towards it first, the steps bob the view and the bay lights come
// on ahead. The selected car stands on its bay's turntable: dragging turns it (and up / down
// lowers or raises the eyes), the wheel or a pinch steps closer or back. It has its own small
// renderer on the menu canvas and only draws while the menu is open. The cars are the same
// optimized glTF the online friends drive.

const EYE_HEIGHT = 1.62;
const FOV = 46;
// Half extents around the car's centre that have to stay in the stage box. A little wider than
// the car itself, so the neighbours' corners show at the edges.
const FRAME_HALF_WIDTH = 3.3;
const FRAME_HALF_HEIGHT = 1.55;
const MIN_STAND = 4.2; // m from the car the player stands
const MAX_STAND = 12;
const STEP_LENGTH = 0.74; // m per step, for the head bob
const BOB_HEIGHT = 0.022;
const SPIN_PER_PX = 0.0085; // turntable turn per pixel dragged
const INTRO_BACK = 3.4; // the first view walks in from this far behind

// Turntable angles that show a side of the car, as an azimuth around it (its nose points to -Z)
const VIEWS = {
  front34: { azimuth: -2.3 },
  side: { azimuth: -Math.PI / 2 },
  rear34: { azimuth: 0.62 },
  rear: { azimuth: 0, zoom: 0.92 },
  front: { azimuth: Math.PI, zoom: 0.92 },
};

// Cars kept in memory (GPU included): the selected one, its two neighbours and whatever was
// looked at last. KTX2 textures keep a car at 4-18 MB of GPU memory; a phone keeps fewer.
const CAR_CACHE_SIZE = globalThis.matchMedia?.('(pointer: coarse)').matches ? 3 : 5;
// Colours the cars not bought yet stand in (a bought car wears the player's paint)
const FACTORY_PAINTS = [0xe6e6e3, 0x1f3354, 0x15171a, 0xa4a9b0, 0x5d1018, 0x3b4047, 0x24402f, 0xc5bdac, 0x0f2c3f, 0x707680, 0x2a2140];

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const wrapAngle = (a) => THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI;
const damp = (dt, rate) => 1 - Math.exp(-dt * rate);

export class A8Showroom {
  // canvas: where the garage is drawn; stage: the empty layout box the car is framed into
  // partsFor(id): the parts a car not selected wears (its own fitted ones); owns(id): whether
  // the player has bought it (it wears their paint then, else its factory colour)
  constructor(canvas, stage, { paintHex, accent = '#00f0ff', carType = DEFAULT_CAR_ID, onReady, partsFor, owns } = {}) {
    this.canvas = canvas;
    this.stage = stage;
    this.onReady = onReady;
    this.partsFor = partsFor ?? (() => ({}));
    this.owns = owns ?? (() => true);
    this.paintPreview = false; // a colour tried on the selected car before it is bought
    this.active = false;
    this.raf = 0;
    this.cache = new Map(); // car id -> promise of a car ready to draw (see prepare)
    this.placed = new Map(); // car id -> car standing in its bay
    this.paintHex = paintHex;
    this.parts = undefined;
    this.lightsOn = false;
    this.idleMotion = true;
    this.flashTimers = [];
    this.bays = CAR_LIST.map((car) => car.id);
    this.spins = new Float64Array(this.bays.length); // each car's turn on its turntable
    this.carType = null;
    this.selected = 0;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // The garage follows the game's performance setting (main.js → setPowerMode)
    this.frameCap = new FrameCap(60);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = 0.6;
    this.hall = new GarageHall(
      this.renderer,
      this.scene,
      CAR_LIST.map((car) => ({ make: car.make, model: car.model, length: car.exterior?.length }))
    );
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 80);

    // Where the player is: x along the aisle, how far back from the car, where the eyes look
    this.standX = 0;
    this.stand = 7; // distance that frames the selected car into the stage
    this.standTarget = 7;
    this.zoom = 1; // the player's own step closer / back
    this.viewZoom = 1;
    this.viewZoomTarget = 1;
    this.eyeOffset = 0; // crouch (-) or stretch up (+)
    this.look = new THREE.Vector3(0, 0.62, 0);
    this.walk = null;
    this.back = 0; // how far the walk has swung out into the aisle
    this.bobPhase = 0;
    this.bobWeight = 0;
    this.time = 0;
    this.lastPos = new THREE.Vector3();
    this.head = { yaw: 0, pitch: 0, yawTarget: 0, pitchTarget: 0 };
    this.spinVel = 0;
    this.spinTween = null;
    this.pointers = new Map();
    this.introDone = false;
    this.neighbourCall = 0; // a newer call to scheduleNeighbours drops the older one

    this.setAccent(accent);
    this.bindPointer();

    const resize = () => this.resize();
    window.addEventListener('resize', resize);
    new ResizeObserver(resize).observe(stage);
    this.focus(carType, { walk: false });
    this.resize();
    // The garage's own shaders in the background (the cars warm theirs as they load). The
    // lifting cover is hidden between lifts, so it is shown for the compile.
    this.hall.liftMesh.visible = true;
    this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    this.hall.liftMesh.visible = !!this.hall.lift;
  }

  bayOf(type) {
    return Math.max(0, this.bays.indexOf(type));
  }

  // --- Cars in memory -------------------------------------------------------------------------

  // A car ready to draw, from memory if it was shown or pointed at lately (CAR_CACHE_SIZE cars
  // are kept, the longest unused one is freed). Its shaders are compiled in the background
  // (KHR_parallel_shader_compile where the GPU has it) and its textures uploaded before it is
  // shown: left to the first frame, that froze the garage for 0.1–3 s on every new car. Once
  // ready it parks in its bay.
  // Plain glass, as on the road: refracting glass (M4, 911, Portofino) drew the whole garage a
  // second time every frame one of them was in view (4.1 ms a frame instead of 1.8), and every
  // car's shaders had to be built again for that pass while walking past them (0.1–0.2 s stops).
  prepare(type) {
    let entry = this.cache.get(type);
    if (entry) {
      this.cache.delete(type); // most recently used goes to the end
      this.cache.set(type, entry);
      return entry;
    }
    entry = loadCarExterior(type, { paintHex: this.paintHex, plainGlass: true }).then(async (car) => {
      await this.warm(car);
      return car;
    });
    this.cache.set(type, entry);
    entry.then(
      (car) => {
        if (this.cache.get(type) === entry) this.park(type, car);
      },
      () => {
        if (this.cache.get(type) === entry) this.cache.delete(type); // a later try downloads again
      }
    );
    this.evict();
    return entry;
  }

  // Starts a car's download ahead of the click (pointing at its card); not in the middle of a walk
  async preload(type) {
    if (await this.settle(this.carType, 0)) this.prepare(type).catch(() => {});
  }

  async warm(car) {
    const textures = new Set();
    car.group.traverse((o) => {
      [o.material].flat().forEach((m) => m && Object.values(m).forEach((v) => v?.isTexture && textures.add(v)));
    });
    let n = 0;
    for (const texture of textures) {
      this.renderer.initTexture(texture);
      // A breath every few uploads, so the menu keeps animating while a big car comes in
      if (++n % 4 === 0) await new Promise((resolve) => setTimeout(resolve));
    }
    try {
      await this.renderer.compileAsync(car.group, this.camera, this.scene);
    } catch (err) {
      console.warn('Garaj gölgelendiricileri önceden derlenemedi', err); // the first frame does it
    }
  }

  // Frees the longest unused cars beyond CAR_CACHE_SIZE; the selected car and its neighbours
  // stay while anything else can go
  evict() {
    const keep = new Set([-1, 0, 1].map((d) => this.bays[this.selected + d]));
    for (const pass of [false, true]) {
      for (const [type, entry] of this.cache) {
        if (this.cache.size <= CAR_CACHE_SIZE) return;
        if (type === this.carType || (!pass && keep.has(type))) continue;
        this.cache.delete(type);
        entry.then((car) => {
          this.unpark(type, car);
          car.dispose();
        }, () => {});
      }
    }
  }

  // A loaded car takes its place in its bay; its cover lifts off if the player can see it
  park(type, car) {
    const i = this.bayOf(type);
    if (!car.garageFrame) {
      const box = new THREE.Box3().setFromObject(car.group);
      const height = box.max.y - box.min.y;
      car.garageFrame = { lookY: Math.max(0.62, height * 0.44), halfHeight: Math.max(FRAME_HALF_HEIGHT, height * 0.9) };
    }
    const selected = type === this.carType;
    car.group.position.set(bayX(i), 0, 0);
    car.group.rotation.y = PARK_YAW + this.spins[i];
    car.bodyMat.color.setHex(this.paintOf(type));
    car.setParts(selected ? this.parts : this.partsFor(type));
    car.setLights({ night: selected && this.lightsOn });
    this.placed.set(type, car);
    this.scene.add(car.group);
    this.hall.setCovered(i, false, this.active && Math.abs(bayX(i) - this.standX) < 2.5 * bayX(1));
    if (selected) this.reframe();
  }

  unpark(type, car) {
    if (this.placed.get(type) !== car) return;
    this.placed.delete(type);
    this.scene.remove(car.group);
    this.hall.setCovered(this.bayOf(type), true);
  }

  // A bought car (or one the player is trying a colour on) wears the player's paint
  paintOf(type) {
    const mine = this.owns(type) || (this.paintPreview && type === this.carType);
    return mine ? this.paintHex : FACTORY_PAINTS[this.bayOf(type) % FACTORY_PAINTS.length];
  }

  get car() {
    return this.placed.get(this.carType) ?? null;
  }

  // --- Picking a car: walking to it -----------------------------------------------------------

  async focus(type, { walk = true } = {}) {
    const previous = this.carType;
    const from = this.selected;
    this.carType = type;
    this.selected = this.bayOf(type);
    if (type !== previous) this.paintPreview = false;
    this.neighbourCall++;

    const left = previous && previous !== type ? this.placed.get(previous) : null;
    if (left) {
      // The car left behind: its own parts again, lights off (its paint fades back in frame())
      left.setParts(this.partsFor(previous));
      left.setLights({ night: false });
    }
    const here = this.placed.get(type);
    if (here) {
      here.setParts(this.partsFor(type)); // the menu sets the parts it shows right after
      here.setLights({ night: this.lightsOn });
    }
    if (!walk) {
      this.standX = bayX(this.selected);
      this.look.set(this.standX, this.lookY ?? 0.62, 0);
    }
    this.spinTween = null;
    this.spinVel = 0;
    this.viewZoomTarget = 1;
    if (walk && this.selected !== from) this.startWalk();
    this.reframe();

    try {
      await this.prepare(type);
      if (this.carType !== type) return; // another car was picked meanwhile; this one stays cached
      this.onReady?.(true);
      this.scheduleNeighbours();
    } catch (err) {
      console.warn('Garaj modeli yüklenemedi', err);
      if (this.carType === type) this.onReady?.(false);
    }
  }

  // The cars either side of the selected one come in shortly after the player has arrived at it
  // (a car coming in mid-walk jolted the steps): at the start the road's own downloads (unlocked
  // when the first car is up) go first
  async scheduleNeighbours() {
    const call = ++this.neighbourCall;
    const type = this.carType;
    const pause = this.neighboursSeen ? 350 : 1500;
    this.neighboursSeen = true;
    if ((await this.settle(type, pause)) && call === this.neighbourCall) this.loadNeighbours(type);
  }

  // Milliseconds of the walk still to go
  walkLeft() {
    return this.walk ? Math.max(0, this.walk.start + this.walk.duration - performance.now()) : 0;
  }

  // Resolves once the player has stood `pause` ms in front of `type` (false if another car was
  // picked meanwhile): loading waits for it, so it never lands in the middle of a walk
  async settle(type, pause) {
    do {
      await new Promise((resolve) => setTimeout(resolve, this.walkLeft() + pause));
    } while (this.carType === type && this.walkLeft() > 0);
    return this.carType === type;
  }

  // The cars either side of the selected one, one after the other, so they are in view
  async loadNeighbours(type) {
    for (const d of [1, -1]) {
      const neighbour = this.bays[this.selected + d];
      if (!neighbour || this.carType !== type || !this.active) continue;
      await this.prepare(neighbour).catch(() => {});
    }
  }

  async switchCar(carType) {
    if (this.carType === carType && this.car) return;
    await this.focus(carType);
  }

  // Kept for callers of the turntable garage
  loadCar(type = this.carType || DEFAULT_CAR_ID) {
    return this.focus(type);
  }

  // Walk from where the player is to the selected bay. The eyes lead: they turn to the new car
  // while the first steps are taken. Longer walks go faster and swing out into the aisle.
  startWalk({ fromX = this.standX, fromBack = this.back, duration } = {}) {
    const bays = Math.abs(bayX(this.selected) - fromX) / bayX(1);
    this.walk = {
      start: performance.now(),
      duration: duration ?? Math.min(2.8, 1.15 + 0.45 * bays) * 1000,
      fromX,
      toX: bayX(this.selected),
      fromBack,
      arc: Math.min(2.4, 0.25 + 0.35 * bays),
      fromLook: this.look.clone(),
    };
    this.eyeOffset = 0;
  }

  // --- Framing ---------------------------------------------------------------------------------

  // How far back the player stands so the selected car fits the stage box
  reframe() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const canvasRect = this.canvas.getBoundingClientRect();
    const stageRect = this.stage.getBoundingClientRect();
    const free = stageRect.width > 40 && stageRect.height > 40 ? stageRect : canvasRect;
    const frame = this.car?.garageFrame ?? { lookY: 0.62, halfHeight: FRAME_HALF_HEIGHT };
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const fitV = frame.halfHeight / (tanHalf * (free.height / h));
    const fitH = FRAME_HALF_WIDTH / (tanHalf * (w / h) * (free.width / w));
    const fit = Math.max(fitV, fitH);
    const rise = EYE_HEIGHT - frame.lookY;
    this.standTarget = THREE.MathUtils.clamp(Math.sqrt(Math.max(fit * fit - rise * rise, 1)), MIN_STAND, MAX_STAND);
    this.lookY = frame.lookY;
    if (!this.framed) {
      this.stand = this.standTarget;
      this.framed = true;
    }
  }

  // Frame the car into the stage box (the part of the screen the menu panels leave free)
  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const canvasRect = this.canvas.getBoundingClientRect();
    const stageRect = this.stage.getBoundingClientRect();
    const free = stageRect.width > 40 && stageRect.height > 40 ? stageRect : canvasRect;
    const cx = free.left - canvasRect.left + free.width / 2;
    const cy = free.top - canvasRect.top + free.height / 2;
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
    this.camera.updateProjectionMatrix();
    this.reframe();
    if (this.active) this.frame(0);
  }

  // --- Looking around: turntable, eyes, stepping closer ---------------------------------------

  bindPointer() {
    const canvas = this.canvas;
    canvas.style.touchAction = 'none';
    let last = 0;
    const pinchDistance = () => {
      const [a, b] = [...this.pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.spinTween = null;
      this.spinVel = 0;
      last = e.timeStamp;
      if (this.pointers.size === 2) this.pinch = pinchDistance();
      canvas.classList.add('dragging');
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) {
        // A mouse over the garage: the eyes follow it a little
        if (e.pointerType !== 'mouse') return;
        const rect = canvas.getBoundingClientRect();
        this.head.yawTarget = -((e.clientX - rect.left) / rect.width - 0.5) * 0.09;
        this.head.pitchTarget = -((e.clientY - rect.top) / rect.height - 0.5) * 0.05;
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 2) {
        const d = pinchDistance();
        if (this.pinch > 0) this.setZoom(this.zoom * (this.pinch / d));
        this.pinch = d;
        return;
      }
      const turn = dx * SPIN_PER_PX;
      this.spins[this.selected] += turn;
      const dt = Math.max(1, e.timeStamp - last) / 1000;
      last = e.timeStamp;
      this.spinVel = THREE.MathUtils.lerp(this.spinVel, turn / dt, 0.5);
      this.eyeOffset = THREE.MathUtils.clamp(this.eyeOffset + dy * 0.004, -0.62, 0.3);
    });
    const release = (e) => {
      if (!this.pointers.delete(e.pointerId)) return;
      this.pinch = 0;
      if (e.timeStamp - last > 80) this.spinVel = 0; // held still before letting go
      if (!this.pointers.size) canvas.classList.remove('dragging');
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.pointers.size) this.head.yawTarget = this.head.pitchTarget = 0;
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.setZoom(this.zoom * Math.exp(e.deltaY * 0.001));
      },
      { passive: false }
    );
  }

  setZoom(zoom) {
    this.zoom = THREE.MathUtils.clamp(zoom, 0.62, 1.3);
  }

  // Turns the selected car on its turntable so one side faces the player (a part tried on)
  goToView(key, duration = 1.1) {
    const view = VIEWS[key];
    if (!view) return;
    const i = this.selected;
    const from = this.spins[i];
    const to = from + wrapAngle(-view.azimuth - PARK_YAW - from);
    this.spinTween = { start: performance.now(), duration: duration * 1000, from, to };
    this.spinVel = 0;
    this.viewZoomTarget = view.zoom ?? 1;
  }

  setActive(active) {
    if (active === this.active) return;
    this.active = active;
    cancelAnimationFrame(this.raf);
    if (!active) return;
    if (!this.introDone) {
      this.introDone = true;
      // The first look: a few steps in towards the car
      if (this.idleMotion) this.startWalk({ fromX: bayX(this.selected) - 1.4, fromBack: INTRO_BACK, duration: 2300 });
    }
    if (this.car) this.scheduleNeighbours();
    this.lastMotion = this.lastFrame = performance.now();
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now();
      const moving = this.walk || Math.abs(this.standTarget - this.stand) > 0.005 || this.spinTween || this.pointers.size || this.hall.lift ||
        Math.abs(this.spinVel) > 0.01 || Math.abs(this.head.yawTarget - this.head.yaw) > 0.001 ||
        Math.abs(this.head.pitchTarget - this.head.pitch) > 0.001 || Math.abs(this.viewZoomTarget - this.viewZoom) > 0.001;
      if (moving) this.lastMotion = now;
      // Allow the lights, paint and camera to settle before throttling idle breathing.
      const idle = now - this.lastMotion > 2200;
      if (this.frameCap.ready(now) && (!idle || now - this.lastFrame >= 49)) this.frame();
    };
    loop();
  }

  frame(forcedDt) {
    const now = performance.now();
    const dt = forcedDt ?? Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.updateTurntables(now, dt);

    // Where the player stands and where the eyes point
    const lookX = bayX(this.selected);
    const lookY = this.lookY ?? 0.62;
    this.stand += (this.standTarget - this.stand) * damp(dt, 3);
    this.viewZoom += (this.viewZoomTarget - this.viewZoom) * damp(dt, 3);
    this.back = 0;
    if (this.walk) {
      const w = this.walk;
      const t = clamp01((now - w.start) / w.duration);
      const body = easeInOutSine(clamp01((t - 0.08) / 0.92));
      const eyes = easeInOutCubic(clamp01(t / 0.72));
      this.standX = THREE.MathUtils.lerp(w.fromX, w.toX, body);
      this.back = w.fromBack * (1 - body) + w.arc * Math.sin(Math.PI * body);
      this.look.set(
        THREE.MathUtils.lerp(w.fromLook.x, lookX, eyes),
        THREE.MathUtils.lerp(w.fromLook.y, lookY, eyes),
        THREE.MathUtils.lerp(w.fromLook.z, 0, eyes)
      );
      if (t >= 1) this.walk = null;
    } else {
      this.standX = lookX;
      const k = damp(dt, 5);
      this.look.x += (lookX - this.look.x) * k;
      this.look.y += (lookY - this.look.y) * k;
      this.look.z += -this.look.z * k;
    }

    const cam = this.camera;
    cam.position.set(this.standX, EYE_HEIGHT + this.eyeOffset, this.stand * this.zoom * this.viewZoom + this.back);

    // Steps: the head bobs once a step and sways once a stride, only while walking
    let moved = forcedDt === 0 ? 0 : Math.hypot(cam.position.x - this.lastPos.x, cam.position.z - this.lastPos.z);
    if (moved > 0.6) moved = 0; // a jump (first frame, the stage resized), not steps
    this.lastPos.copy(cam.position);
    const speed = dt > 0 ? moved / dt : 0;
    this.bobWeight += (THREE.MathUtils.smoothstep(speed, 0.3, 1.4) - this.bobWeight) * damp(dt, 8);
    if (this.idleMotion) {
      this.bobPhase += moved / STEP_LENGTH;
      cam.position.y += (Math.cos(this.bobPhase * Math.PI * 2) - 1) * 0.5 * BOB_HEIGHT * this.bobWeight;
      cam.position.y += Math.sin(this.time * 1.4) * 0.005; // breathing
    }
    cam.lookAt(this.look);

    const head = this.head;
    head.yaw += (head.yawTarget - head.yaw) * damp(dt, 4);
    head.pitch += (head.pitchTarget - head.pitch) * damp(dt, 4);
    if (this.idleMotion) {
      cam.rotateY(head.yaw + Math.sin(this.time * 0.31) * 0.006);
      cam.rotateX(head.pitch + Math.sin(this.time * 0.23 + 1) * 0.003);
      cam.rotateZ(Math.sin(this.bobPhase * Math.PI) * 0.006 * this.bobWeight);
    }

    this.fadePaints(dt);
    this.hall.update(dt, this.standX, this.selected);
    this.renderer.render(this.scene, cam);
  }

  // The selected car turns under the drag (and coasts after it), or to a part's view; the others
  // turn back to their parking angle
  updateTurntables(now, dt) {
    const i = this.selected;
    if (this.spinTween) {
      const tw = this.spinTween;
      const t = clamp01((now - tw.start) / tw.duration);
      this.spins[i] = THREE.MathUtils.lerp(tw.from, tw.to, easeInOutCubic(t));
      if (t >= 1) this.spinTween = null;
    } else if (!this.pointers.size && Math.abs(this.spinVel) > 0.01) {
      this.spins[i] += this.spinVel * dt;
      this.spinVel *= Math.exp(-dt * 3.5);
    }
    for (let b = 0; b < this.spins.length; b++) {
      if (b !== i && this.spins[b] !== 0) {
        const s = wrapAngle(this.spins[b]);
        this.spins[b] = Math.abs(s) < 0.002 ? 0 : s * (1 - damp(dt, 2.4));
      }
      const yaw = PARK_YAW + this.spins[b];
      this.hall.setYaw(b, yaw);
      const car = this.placed.get(this.bays[b]);
      if (car) car.group.rotation.y = yaw;
    }
  }

  // A car just bought takes the player's paint; a tried colour goes when the player walks on
  fadePaints(dt) {
    const k = damp(dt, 2.2);
    for (const [type, car] of this.placed) {
      const target = _target.setHex(this.paintOf(type));
      const c = car.bodyMat.color;
      if (Math.abs(c.r - target.r) + Math.abs(c.g - target.g) + Math.abs(c.b - target.b) < 0.002) continue;
      c.lerp(target, k);
    }
  }

  // Frame-rate cap and highest resolution (main.js → setPowerMode)
  setPowerMode(fps, pixelRatio) {
    this.frameCap.set(fps);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatio));
    this.resize();
  }

  // The player's paint, on the selected car straight away (tried on if it is not bought yet)
  // and on every bought car
  setPaint(hex) {
    if (hex === this.paintHex) return;
    this.paintHex = hex;
    if (this.carType && !this.owns(this.carType)) this.paintPreview = true;
    this.car?.bodyMat.color.setHex(hex);
  }

  // Parts fitted in the garage ({ spoiler, rim }) on the selected car; kept for when it loads
  setParts(parts) {
    this.parts = parts;
    this.car?.setParts(parts);
  }

  setAccent(cssColor) {
    this.hall.setAccent(new THREE.Color(cssColor));
  }

  setLights(on) {
    this.lightsOn = on;
    this.car?.setLights({ night: on });
  }

  // Two quick high-beam flashes, like the selektör on the otoban
  flashHighBeam() {
    const car = this.car;
    if (!car) return;
    this.flashTimers.forEach(clearTimeout);
    const set = (highBeam) => car.setLights({ night: this.lightsOn, highBeam });
    set(true);
    this.flashTimers = [
      setTimeout(() => set(false), 150),
      setTimeout(() => set(true), 280),
      setTimeout(() => set(false), 430),
    ];
  }

  // Off for reduced motion: no head bob, breathing or eyes following the mouse
  setAutoRotate(on) {
    this.idleMotion = on;
    if (!on) this.head.yaw = this.head.pitch = this.head.yawTarget = this.head.pitchTarget = 0;
  }
}

const _target = new THREE.Color();
