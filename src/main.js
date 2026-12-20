import * as THREE from 'three';
import { roadWarmup, compileGroup } from './roadWarmup.js';
import { renderMainView } from './vehicleTransforms.js';
import { SoundEngine } from './audio.js';
import { CarCockpit, AMBIENT_COLORS } from './cockpit.js';
import { loadHorizon, loadSurfaces, replacePixels } from './bakedSurfaces.js';
import { CarShadows } from './carShadows.js';
import { DrawBatcher } from './drawBatcher.js';
import { LUXURY_SPEC } from './vehicleModels.js';
import { BRIDGE_START, TUNNEL_START } from './coastalRoute.js';
import { HighwayWorld, MIRROR_SKIP_LAYER, ROAD_MODES } from './world.js';
import { TrafficManager } from './traffic.js';
import { RoadClosures } from './roadClosures.js';
import { DayCycle } from './dayCycle.js';
import { MultiplayerManager, SLOT_START_X, normPaintSlot, paintHexOf } from './multiplayer.js';
import { DriveResolution } from './driveResolution.js';
import { FrameCap } from './frameCap.js';
import { CarFire } from './carFire.js';
import { A8Showroom } from './showroom.js';
import { RadioPlayer } from './radio.js';
import { CAR_LIST, CARS, getCar } from './cars/index.js';
import { DroneReplayManager } from './replay.js';
import { CLASSIC_PHYSICS } from './progression/performance.js';
import { resetTrackCar, createTrackCar } from './trackDynamics.js';
import { resolveChassis, resolveDrivetrain } from './progression/drivetrain.js';
import { PlayerProfile } from './progression/profile.js';
import { isNewVersionEnabled } from './progression/flag.js';
import { GarageProgressUI } from './progression/garageUI.js';
import { DailyGoals } from './progression/daily.js';
import { DailyGoalsUI } from './progression/dailyUI.js';
import { useRendererForTextures } from './textureRenderer.js';
import { FirstDriveCoach, coachDone } from './tutorial.js';
import { MenuMusicPlayer } from './menuMusic.js';
import { PerfProbe } from './perfProbe.js';
import {
  CAMERA_PRESETS,
  GARAGE_FIRST_MS,
  POWER_MODES,
  POWER_MODE_KEY,
  STEER_MODES,
  STEER_MODE_KEY,
  TRACK_START_X,
  TWO_WAY_START_X,
} from './game/constants.js';
import { HudController } from './game/hud.js';
import { InputController } from './game/input.js';
import { ScoringSystem } from './game/scoring.js';
import { MenuUIController } from './game/menuUI.js';
import { updatePhysics, updateShadowSun } from './game/physics.js';

// Resolution the road is drawn at in a power mode: the screen's own, up to the mode's cap (a
// lower one on touch devices, see POWER_MODES)
function drawPixelRatio(mode) {
  const { pixelRatio, touchPixelRatio } = POWER_MODES[mode];
  const touch = globalThis.matchMedia?.('(pointer: coarse)').matches;
  return Math.min(window.devicePixelRatio || 1, touch ? touchPixelRatio : pixelRatio);
}

class OtobanMakasGame {
  constructor() {
    this.container = document.getElementById('canvas-container');
    this.sound = new SoundEngine();
    this.menuMusic = new MenuMusicPlayer({
      volume: this.sound.volumes.music,
      masterVolume: this.sound.volumes.master,
      muted: this.sound.muted,
    });

    this.hud = new HudController(this);
    this.input = new InputController(this);
    this.scoring = new ScoringSystem(this);
    this.menuUI = new MenuUIController(this);

    // Three.js Core Setup
    this.scene = new THREE.Scene();
    // Fixed render scale: the device pixel ratio up to the power mode's ceiling. It never changes
    // during a drive (each change resized the drawing buffer, a hitch of its own on a phone).
    let savedPower = null;
    try {
      savedPower = localStorage.getItem(POWER_MODE_KEY);
    } catch (_) {}
    this.powerMode = POWER_MODES[savedPower] ? savedPower : 'normal';
    // Multisampling on every screen. Phones draw at most 2x on a 3x display (scaled up by the
    // browser), and without MSAA the lane lines, kerbs and mirrors stair-stepped and shimmered
    // in motion; Apple's tile GPUs resolve MSAA in tile memory, so it costs them little.
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.frameCap = new FrameCap(POWER_MODES[this.powerMode].fps);
    this.maxPixelRatio = drawPixelRatio(this.powerMode);
    this.pixelRatio = this.startPixelRatio();
    this.renderer.setPixelRatio(this.pixelRatio);
    useRendererForTextures(this.renderer); // formats for the car models' KTX2 textures (src/gltfLoader.js)
    this.renderer.info.autoReset = false; // count draw calls of both passes (mirror + main)
    // CSS keeps the canvas full-screen (style.css); only its drawing buffer follows the size
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.35;
    this.container.appendChild(this.renderer.domElement);

    this.cameraPresetIndex = 0;
    this.camera = new THREE.PerspectiveCamera(
      CAMERA_PRESETS[0].baseFov,
      window.innerWidth / window.innerHeight,
      0.05,
      360
    );
    this.camera.layers.enable(MIRROR_SKIP_LAYER);
    // Yaw first, then pitch and roll around the turned head: looking into a bend with the nose
    // dipped keeps the horizon level (the default XYZ order tilts it)
    this.camera.rotation.order = 'YXZ';

    // Subsystems
    const graphics = new URLSearchParams(location.search);
    this.compareGraphics = graphics.has('ab');
    this.enhanced = !graphics.has('classic');
    this.resolution = new DriveResolution(graphics.has('adaptive'));
    const surfaces = loadSurfaces();
    const horizon = this.enhanced ? loadHorizon(this.renderer) : null;
    this.world = new HighwayWorld(this.scene, this.enhanced);
    this.cockpit = new CarCockpit(this.renderer);
    this.scene.add(this.cockpit.group);
    // Flames on our own bonnet after a crash, in front of the windscreen
    this.carFire = new CarFire({ width: 1.5 });
    this.carFire.group.position.set(0, 0.8, -3.0);
    this.cockpit.group.add(this.carFire.group);
    this.burning = null; // { t } seconds since the crash while the car burns
    this.damage = 0; // hits taken, MAX_HITS sets the car on fire
    this.graceSec = 0; // time left in which another knock costs nothing
    this.repairKm = 0; // clean driving since the last hit or repair
    this.headTurn = 0; // yaw the driver's head has turned into the bend ahead
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The menu's turntable car is the first thing on screen, so it downloads on its own: the
    // traffic models and the 3D cockpit (~2 MB together) wait until it is shown, a drive
    // starts, or GARAGE_FIRST_MS have passed, whichever comes first.
    let openGarageGate;
    this.garageFirst = new Promise((resolve) => (openGarageGate = resolve));
    this.openGarageGate = () => openGarageGate();
    setTimeout(this.openGarageGate, GARAGE_FIRST_MS);
    this.traffic = new TrafficManager(this.scene, {
      modelsAfter: this.garageFirst,
      quality: localStorage.getItem('otoban_traffic_quality'),
    });
    // Road works or a broken-down car shutting lanes now and then on the motorway
    this.dayCycle = new DayCycle(this.world);
    this.chosenWeather = this.world.weatherKey;
    this.roadClosures = new RoadClosures(this.scene);
    this.roadClosures.setWorld(this.world);
    this.traffic.closures = this.roadClosures;
    this.radio = new RadioPlayer({
      volume: this.sound.volumes.radio,
      masterVolume: this.sound.volumes.master,
      onTrackChange: (track) => {
        this.hud.showMakasNotification(`📻 HÜZÜN RADYOSU: ${track.title}`, 0, 'gold');
        this.menuUI.syncRadioUI();
      },
      onStateChange: (isPlaying) => {
        this.menuUI.syncRadioUI();
        if (!isPlaying) {
          this.hud.showMakasNotification('📻 RADYO KAPATILDI', 0, 'normal');
        }
      },
    });
    this.multiplayer = new MultiplayerManager(this.scene, this.traffic, {
      warmModel: (object) => this.warmModel(object),
      onStatusChange: (status) => this.menuUI.syncMultiplayerUI(status),
      onMatchReady: ({ remoteName, slot }) => {
        // Automatically launch everyone onto the highway side-by-side, one lane per slot
        this.playerX = this.startX(slot);
        this.speedKmh = 0; // everyone starts from a standstill
        this.lateralVel = 0;
        this.headingAngle = 0;
        resetTrackCar(this.trackCar);
        this.sound.init();
        this.sound.setRainAmbience(this.world.weatherKey === 'rain');
        this.beginDrive();
        this.hud.showMakasNotification(
          `🏁 ${remoteName} BAĞLANDI! BERABER SÜRÜŞ BAŞLADI!`,
          0,
          'gold'
        );
      },
      onPlayerJoined: ({ name }) => {
        this.hud.showMakasNotification(`🏁 ${name} ODAYA KATILDI!`, 0, 'gold');
      },
      onPlayerLeft: ({ name }) => {
        this.hud.showMakasNotification(`👋 ${name} ODADAN AYRILDI`, 0, 'normal');
      },
      onHostChanged: ({ name, isMe }) => {
        this.hud.showMakasNotification(
          isMe ? '👑 ODA KURUCUSU ARTIK SENSİN' : `👑 YENİ ODA KURUCUSU: ${name}`,
          0,
          'gold'
        );
      },
      onRoundStart: (info) => this.startRound(info),
      onRoundEnd: (info) => this.hud.showRoundResult(info),
      onPeerHorn: ({ name }) => {
        this.hud.showMakasNotification(`📯 ${name} KORNA ÇALDI!`, 50, 'normal');
      },
      onRoadModeSync: (mode) => this.setRoadMode(mode, { fromHost: true }),
      onWeatherSync: (weatherKey) => {
        if (weatherKey && weatherKey !== this.world.weatherKey) {
          const preset = this.world.applyWeather(weatherKey);
          this.menuUI.syncWeatherUI(preset);
        }
      },
    });
    this.lastTandemTime = 0;
    // One of the four preset colours (0-3) or the player's own (CUSTOM_PAINT + hex)
    this.selectedPaintSlot = normPaintSlot(localStorage.getItem('otoban_selected_paint') ?? 0);

    // Zero-overhead 10-second Drone Replay & Video Exporter
    this.replay = new DroneReplayManager(
      this.scene,
      this.renderer,
      this.world,
      this.traffic,
      this.multiplayer,
      this.sound,
      {
        warmModel: (object) => this.warmModel(object),
        onClipAvailable: () => this.hud.syncDroneReplayButton(),
        onFrameUpdate: (info) => this.hud.updateDroneReplayHUD(info),
        onVideoStatus: (status) => this.hud.syncDroneVideoStatus(status),
      }
    );

    // Shadows under every car on the road: the traffic, friends in the room and, in the drone
    // replay, the driven car and the recorded friends
    this.carShadows = new CarShadows(this.scene, (visit) => {
      for (const car of this.traffic.vehicles) if (car.active) visit(car.mesh, car.spec);
      for (const peer of this.multiplayer.players.values()) visit(peer.car.group, LUXURY_SPEC);
      visit(this.replay.playerCarGroup, LUXURY_SPEC);
      for (const peer of this.replay.replayPeers) visit(peer.group, LUXURY_SPEC);
    });
    this.shadowSunKey = '';

    // The traffic cars and the roadside segments are made of many small meshes: they are drawn
    // in a few batches instead of one draw call each (same picture, see drawBatcher.js)
    this.drawBatcher = new DrawBatcher(this.scene);
    this.drawBatcher.watch(() => this.traffic.vehicles.map((car) => car.mesh));
    this.drawBatcher.watch(() => this.world.sceneryItems);
    // Without WEBGL_multi_draw (some older iPhones/iPads) three draws a batch one instance at a
    // time: as many draw calls as before, plus the batch upkeep. The meshes then draw themselves.
    const multiDraw = this.renderer.extensions.has('WEBGL_multi_draw');
    if (!multiDraw || new URLSearchParams(location.search).has('nobatch')) this.drawBatcher.setEnabled(false);
    this.traffic.onModelsReady = () => {
      this.drawBatcher.refresh(); // the cars were swapped for the real models
      this.warmCoveredRoad();
    };
    // The mirror pass draws the traffic from the cars' light copies; the main view then gets the
    // full ones back (the batches follow the swap without waiting for the next frame)
    this.mirrorDetail = (on) => {
      this.traffic.setMirrorDetail(on);
      if (!on) this.drawBatcher.syncGeometries();
    };

    // Start-menu garage with the rotatable car. Optional: the game runs without it if a second
    // WebGL context is not available.
    this.selectedCar = getCar(localStorage.getItem('otoban_selected_car')).id;

    // New version (per-car performance, coins from driving, cars and upgrades to buy) behind a
    // temporary switch in the garage. Off, every car drives with CLASSIC_PHYSICS as before.
    this.newVersion = isNewVersionEnabled();
    this.profile = new PlayerProfile();
    // A car not owned (a save from before the economy reset, a car only looked at) opens as the free one
    if (!this.profile.owns(CARS[this.selectedCar])) this.selectedCar = getCar(null).id;
    // Daily login reward and missions (src/progression/daily.js): the drive reports km, makas, …
    this.daily = new DailyGoals(this.profile, { onDone: (mission, bonus) => this.scoring.onMissionDone(mission, bonus) });
    this.dailyUI = new DailyGoalsUI(this.daily);
    this.carPhysics = CLASSIC_PHYSICS;
    this.roadPhysics = { ...CLASSIC_PHYSICS }; // carPhysics on today's road (see updatePhysics)
    this.drivetrain = resolveDrivetrain(null);
    this.chassis = resolveChassis(null);
    this.coinScoreMark = 0; // score already paid out (see earnCoins)
    this.coinCarry = 0; // fraction of a coin not paid out yet
    this.runCoins = 0; // coins earned in the current drive
    this.garageUI = new GarageProgressUI({
      profile: this.profile,
      enabled: this.newVersion,
      onToggle: (on) => this.menuUI.setNewVersion(on),
      onPurchase: (purchase) => this.menuUI.onGaragePurchase(purchase),
      onPreview: (parts, kind) => this.menuUI.previewParts(parts, kind),
    });

    try {
      this.showroom = new A8Showroom(
        document.getElementById('garage-canvas'),
        document.getElementById('garage-stage'),
        {
          paintHex: paintHexOf(this.selectedPaintSlot),
          accent: AMBIENT_COLORS[this.cockpit.ambientKey]?.css,
          carType: this.selectedCar,
          // The cars in the other bays wear their own fitted parts; bought ones the player's paint
          partsFor: (carId) => (this.newVersion ? this.profile.parts(carId) : {}),
          owns: (carId) => !this.newVersion || this.profile.owns(CARS[carId]),
          onReady: (ok) => {
            document.getElementById('garage-loader')?.classList.add(ok ? 'done' : 'failed');
            this.openGarageGate();
          },
        }
      );
    } catch (err) {
      console.warn('Garaj başlatılamadı', err);
      this.showroom = null;
      this.openGarageGate();
      document.getElementById('garage-loader')?.classList.add('failed');
    }
    this.syncedPaintSlot = null;
    // The road under the menu or the pause card is drawn only when this asks for it (see animate)
    this.coveredRenderDue = false;
    // Once the turntable car is up, and again when the traffic models have arrived, the road
    // behind the menu is drawn once: its shaders compiled and its textures uploaded there, so
    // the first frame of a drive does not stall on them
    this.garageFirst.then(() => this.warmCoveredRoad());
    horizon?.then(image => {
      if (!image) return;
      this.pendingHorizon = image;
      if (this.paused && !this.replay.active) this.applyPendingSurfaces();
    });
    surfaces.then(images => {
      // A slow network must not cause a texture upload in the middle of a run.
      this.pendingSurfaces = images;
      if (this.paused && !this.replay.active) this.applyPendingSurfaces();
    });

    // Add camera to cockpit group so it moves laterally with the car
    this.cockpit.group.add(this.camera);
    // The view chosen last time (a seat position in the cabin or the chase camera)
    const savedCamera = Number(localStorage.getItem('otoban_camera'));
    this.applyCameraPreset(savedCamera > 0 && savedCamera < CAMERA_PRESETS.length ? savedCamera : 0);

    // Game & Vehicle Physics State
    this.paused = true;
    // What the screen shows: 'menu' (home / garage / online), 'pause' (the pause card over the
    // frozen road), 'countdown' (3-2-1 back into the drive) or 'drive'. Physics run only in 'drive'.
    this.uiState = 'menu';
    this.menuScreen = 'home';
    this.runActive = false; // a drive the pause card or the home screen can resume
    this.countdownTimers = [];
    this.settingsOpen = false;
    this.coach = new FirstDriveCoach();
    this.score = 0;
    this.bestScore = Number(localStorage.getItem('otoban_makas_best') || 0);
    // Best score per road, on the home screen's mode cards (the track's record is its best lap)
    this.modeBest = {};
    for (const mode of ['highway', 'twoway']) {
      this.modeBest[mode] = Number(localStorage.getItem(`otoban_best_${mode}`) || 0);
    }
    this.combo = 1.0;
    this.comboTimer = 0; // 0.0 to 1.0
    this.odometerKm = 1428.4;
    this.tripDistanceKm = 0;
    this.playTimeSec = 0;
    this.startTimeStr = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

    this.playerX = -1.8; // Start in left-center fast lane (two-way road: see setRoadMode below)
    this.overtakeRun = null; // two-way road: an excursion into the oncoming lane (see updateOvertakeRun)
    this.lateralVel = 0;
    this.yawRate = 0; // rad/s chassis yaw angular velocity
    this.headingAngle = 0; // rad chassis slip/heading angle relative to highway
    this.trackCar = createTrackCar(); // the car on İstanbul Park (src/trackDynamics.js)
    this.trackSetup = { layout: 'awd', cgHeight: 0.38 };
    this.tyreHowl = 0; // how hard the tyres are sliding, as the lateral g the squeal is driven with
    this.tyreStrain = 0; // road: how fast the sideways speed changes, smoothed (m/s², see TYRE_STRAIN_*)
    this.chaseYaw = 0; // rad: the direction the chase camera stands behind the car in
    this.driftPoints = 0; // points of the drift in progress
    this.driftIdleSec = 0;
    this.bodyRoll = 0; // rad suspension roll angle (spring-damper)
    this.rollVel = 0;
    this.bodyPitch = 0; // rad suspension pitch angle (spring-damper)
    this.pitchVel = 0;
    this.bodyHeave = 0; // m the body rides above/below its rest height (spring-damper)
    this.heaveVel = 0;
    this.speedKmh = 0; // the car waits at a standstill until the gas is pressed
    this.rpm = 2200;
    this.gear = 3;
    this.lastShiftAt = 0;
    this.shiftCutSec = 0; // s the engine's drive is still cut for an upshift (see updatePhysics)
    this.shiftCutKeep = 1; // share of the drive left during that cut
    this.shiftKick = 0; // how hard the drive comes back when the cut ends
    this.revBlip = 0; // 1 right after a downshift's throttle blip, dies away (see updatePhysics)
    this.knockVel = 0; // m/s sideways, from a knock by another car; dies away on its own
    this.steerLossSec = 0; // the wheel is jolted out of the driver's hands for this long
    this.roadJoint = -1; // last expansion joint / seam driven over
    this.roadZone = null;
    this.rearAxleIn = 0; // s until the rear axle crosses the joint the front one just hit
    this.rearAxleBump = 0;
    this.lateralG = 0;
    this.longitudinalG = 0;
    this.accelFeel = 0; // felt acceleration that pushes the driver into the seat (see updatePhysics)
    this.shakeIntensity = 0;

    // Track Lap & Timing State (İstanbul Park)
    this.currentLap = 1;
    this.lapStartTime = performance.now();
    this.lastLapTime = 0;
    this.bestLapTime = Number(localStorage.getItem('otoban_track_best_lap') || 0);
    this.lastAnnouncedTurn = '';
    this.lastApexTurn = '';

    // Input State
    this.keys = {
      gas: false,
      brake: false,
      left: false,
      right: false,
      highBeam: false,
      horn: false,
    };
    this.touchSteerValue = 0; // -1 to +1 from steering wheel drag or tilt
    this.touchThrottle = 0; // 0 to 1 from the analog drive pedal (pushing up)
    this.touchBrake = 0; // 0 to 1 from the analog drive pedal (pulling down)
    // 'wheel' | 'buttons' | 'tilt', remembered once the player has picked one (see startFromHome)
    let savedSteer = null;
    try {
      savedSteer = localStorage.getItem(STEER_MODE_KEY);
    } catch (_) {}
    this.steerModeChosen = STEER_MODES.some((mode) => mode.id === savedSteer);
    this.steerMode = this.steerModeChosen ? savedSteer : 'wheel';
    this.tiltBaseline = null;
    this.steerInput = 0;

    this.lastTime = performance.now();
    this.perf = { frames: 0, elapsed: 0, calls: 0 };
    // 60-second measurement for real phones: 5 taps on the home logo, or ?perf in the URL
    this.perfProbe = new PerfProbe({
      renderer: this.renderer,
      describe: () => ({
        car: this.selectedCar,
        road: this.traffic.roadMode,
        weather: this.world.weatherKey,
        density: this.traffic.densityMode,
        trafficQuality: this.traffic.quality,
        camera: CAMERA_PRESETS[this.cameraPresetIndex].name,
        cockpit: this.cockpit.is3D ? '3D' : 'Yok',
        power: this.powerMode,
        graphics: this.enhanced ? 'coast' : 'classic',
        adaptive: this.resolution.enabled,
        compareGraphics: this.compareGraphics,
        steer: this.steerMode,
        online: this.multiplayer.connected,
      }),
      onDone: () => this.menuUI.openPause(),
    });
    this.lastZone = undefined;
    // Road layout chosen last time (motorway by default)
    let savedRoad = null;
    try {
      savedRoad = localStorage.getItem('otoban_makas_road');
    } catch (_) {}
    if (ROAD_MODES.includes(savedRoad)) this.setRoadMode(savedRoad);

    // Traffic density chosen last time
    let savedDensity = null;
    try {
      savedDensity = localStorage.getItem('otoban_traffic_density');
    } catch (_) {}
    if (savedDensity && ['normal', 'heavy', 'extreme'].includes(savedDensity)) {
      this.traffic.setDensity(savedDensity);
      document.querySelectorAll('#traffic-density-group [data-density]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-density') === savedDensity);
      });
    }

    const params = new URLSearchParams(window.location.search);
    if (params.has('fps')) this.hud.toggleFpsMeter();
    if (params.has('perf')) this.perfProbe.arm();
    this.perfProbe.bindSecretTap(document.querySelector('.garage-logo'));
    this.routePreview = params.has('kopru') ? 'bridge' : params.has('tunel') ? 'tunnel' : null;

    this.menuUI.bindEvents();
    this.input.setupAppMode();
    this.hud.updateHUD();
    this.menuUI.openMenu('home');
    this.menuMusic.play();
    this.menuUI.setupAudioUnlock();
    this.renderer.setAnimationLoop(() => this.animate());
  }

  applyCameraPreset(index) {
    this.cameraPresetIndex = index % CAMERA_PRESETS.length;
    const preset = CAMERA_PRESETS[this.cameraPresetIndex];
    this.camera.position.copy(preset.offset);
    this.camera.fov = preset.baseFov;
    this.updateCameraProjection();
    // Outside view: no cabin and no mirrors, the car's own model and a speed readout instead
    const chase = Boolean(preset.chase);
    this.chaseView = chase;
    this.cockpit.setExteriorView(chase);
    document.body.dataset.view = chase ? 'chase' : 'cockpit';
    if (this.replay && !this.replay.active) this.replay.playerCarGroup.visible = false; // shown again each frame in chase view
    this.chaseX = this.playerX;
    localStorage.setItem('otoban_camera', String(this.cameraPresetIndex));

    const label = document.getElementById('camera-label');
    if (label) label.textContent = preset.name;
    document.querySelectorAll('#camera-select-group [data-camera]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.camera) === this.cameraPresetIndex);
    });
  }

  // Size of the full-screen game view. Read from the laid-out container rather than
  // window.innerWidth/innerHeight, which mobile browsers can still report from the old
  // orientation when the resize event of a rotation fires.
  viewportSize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    return { w, h };
  }

  updateCameraProjection() {
    const { w, h } = this.viewportSize();
    const preset = CAMERA_PRESETS[this.cameraPresetIndex];
    this.camera.aspect = w / h;
    // Shift optical center upward so the 3D highway horizon sits inside the Audi A8 windshield
    this.camera.setViewOffset(w, h, 0, Math.round(h * preset.horizonShiftY), w, h);
    this.camera.updateProjectionMatrix();
  }

  // Where the cabin is placed around the driver's eye: the current cockpit view's camera spot.
  // The chase view's camera is far behind the car, so a cabin loaded while it is on (the game
  // remembers the view) is placed for the first cockpit view instead.
  cabinEyeAnchor() {
    const preset = CAMERA_PRESETS[this.cameraPresetIndex || 0];
    return (preset.chase ? CAMERA_PRESETS[0] : preset).offset;
  }

  // Preload the selected interior while the garage is on screen.
  async loadCockpit3D(attempt = 1) {
    const car = this.selectedCar;
    await this.cockpit.setCarType(car, this.cabinEyeAnchor());
    if (car !== this.selectedCar) return;
    if (this.cockpit.is3D) {
      if (this.paused) this.warmCoveredRoad();
    } else if (attempt < 3) {
      setTimeout(() => {
        if (car === this.selectedCar && !this.cockpit.is3D) this.loadCockpit3D(attempt + 1);
      }, attempt * 2000);
    }
  }

  // Parts on the selected car ({ spoiler, rim, plate }); none in the classic game
  fittedParts() {
    return this.newVersion ? this.profile.parts(this.selectedCar) : {};
  }

  // In the new version only cars bought (or the starter car) can be driven
  canDriveSelectedCar() {
    return !this.newVersion || this.profile.owns(CARS[this.selectedCar]);
  }

  // Performance setting (Ayarlar → Performans): frame-rate cap and highest resolution of the
  // road and of the garage turntable
  setPowerMode(mode) {
    if (!POWER_MODES[mode]) mode = 'normal';
    const { fps, pixelRatio } = POWER_MODES[mode];
    const changed = mode !== this.powerMode;
    this.powerMode = mode;
    try {
      localStorage.setItem(POWER_MODE_KEY, mode);
    } catch (_) {}
    this.cockpit.mirrorSaver = mode === 'saver';
    this.frameCap.set(fps);
    this.resolution.reset();
    this.maxPixelRatio = drawPixelRatio(mode);
    if (changed || this.pixelRatio !== this.maxPixelRatio) {
      this.pixelRatio = this.startPixelRatio();
      this.renderer.setPixelRatio(this.pixelRatio);
      Object.assign(this.perf, { frames: 0, elapsed: 0, calls: 0 });
    }
    this.resolution.apply(this.renderer);
    this.showroom?.setPowerMode(fps, pixelRatio);
    document.querySelectorAll('#power-mode-group [data-power]').forEach((btn) => {
      const on = btn.dataset.power === mode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  }

  // Leaves every overlay and drives: a new drive, a resume, or an online match starting
  beginDrive() {
    this.cancelDriveStart();
    this.applyPendingSurfaces();
    if (this.replay?.active) this.menuUI.closeDroneReplay({ reopenMenu: false });
    if (!this.canDriveSelectedCar()) {
      // An online match starting while a car not bought yet is selected: drive the first one that is
      this.setCar((CAR_LIST.find((car) => this.profile.owns(car)) ?? CAR_LIST[0]).id);
    }
    // Resuming with a different vehicle and joining a match can bypass the home cards.
    if (!this.cabinReady()) return this.waitForDrive(() => this.beginDrive());
    this.openGarageGate();
    this.menuUI.cancelCountdown();
    this.menuUI.closeSettings();
    this.menuUI.closeControlPicker();
    document.getElementById('menu-overlay')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    this.showroom?.setActive(false);
    this.menuMusic?.fadeOut(0.4);
    this.sound.init();
    this.sound.setRainAmbience(this.world.weatherKey === 'rain');
    const warmStart = performance.now();
    const prepared = this.roadPrepared();
    if (!prepared) this.warmShaders();
    if (this.perfProbe.state === 'armed') {
      this.perfProbe.startup = { prepared, syncWarmMs: Math.round(performance.now() - warmStart) };
    }
    this.runActive = true;
    this.hasStartedDriving = true;
    this.daily.refresh();
    this.menuUI.setUiState('drive');
    if (!coachDone()) {
      this.coach.start({ touch: this.input.isTouch(), steerMode: this.steerMode, roadMode: this.traffic.roadMode });
    }
  }

  // Prepares the road behind the menu in the background, a piece per turntable frame: its
  // textures uploaded a few at a time, its shaders compiled object group by object group (in
  // parallel where the browser can) for the screen and for the mirror, then drawn once. Calls
  // queue up, so the one after the traffic models arrive only does what they added. Not while
  // driving: that draws anyway.
  warmCoveredRoad() {
    this.preparedRoad = null;
    const revision = this.warmRevision = (this.warmRevision || 0) + 1;
    this.warmQueue = (this.warmQueue ?? Promise.resolve())
      .then(() => this.warmCoveredRoadNow(revision))
      .catch(err => console.warn('Yol ön hazırlığı tamamlanamadı', err));
    return this.warmQueue;
  }

  // A car model that arrives while driving (a friend's, a replay's): its textures are uploaded
  // and its shaders built in the background, for the screen and the mirror, before it is shown.
  // Otherwise its first frame stalls while they compile.
  async warmModel(object) {
    const textures = new Set();
    object.traverse((o) => {
      [o.material].flat().forEach((m) => m && Object.values(m).forEach((v) => v?.isTexture && textures.add(v)));
    });
    let n = 0;
    for (const texture of textures) {
      if (texture.isRenderTargetTexture) continue;
      this.renderer.initTexture(texture);
      if (++n % 4 === 0) await new Promise((resolve) => setTimeout(resolve));
    }
    try {
      await this.renderer.compileAsync(object, this.camera, this.scene);
      await this.cockpit.compileRearMirrorAsync(object, this.scene);
    } catch (err) {
      console.warn('Araç gölgelendiricileri önceden derlenemedi', err); // the first frame does it
    }
  }

  applyPendingSurfaces() {
    if (!this.pendingSurfaces && !this.pendingHorizon) return;
    if (this.pendingHorizon) {
      this.world.installHorizon(this.pendingHorizon);
      this.pendingHorizon = null;
    }
    if (this.pendingSurfaces) {
      this.world.installSurfaces(this.pendingSurfaces);
      const { contact } = this.pendingSurfaces;
      if (contact) replacePixels(this.carShadows.contact.material.map, contact);
      this.pendingSurfaces = null;
    }
    if (this.roadPrepared()) this.coveredRenderDue = true;
  }

  async warmCoveredRoadNow(revision) {
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const road = this.world.roadMode;
    const weather = this.world.weatherKey;
    const cabin = this.cockpit.interior3d;
    const current = () => this.paused && this.warmRevision === revision &&
      road === this.world.roadMode && weather === this.world.weatherKey && cabin === this.cockpit.interior3d;
    if (!current()) return;
    this.applyPendingSurfaces();
    this.drawBatcher.update();
    const { main, mirror, materials } = this.roadPrograms();
    const textures = new Set();
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value?.isTexture && !value.isRenderTargetTexture) textures.add(value);
      }
    }
    let n = 0;
    for (const texture of textures) {
      if (!current()) return;
      this.renderer.initTexture(texture);
      if (++n % 4 === 0) await nextFrame();
    }
    // Each compile scans the whole scene for lights. Submit a bounded group
    // per view and yield between groups, including on browsers without KHR.
    const size = 24;
    for (let i = 0; i < Math.max(main.length, mirror.length); i += size) {
      if (!current()) return;
      const jobs = [];
      if (i < main.length) jobs.push(this.renderer.compileAsync(compileGroup(main, i, size), this.camera, this.scene));
      if (i < mirror.length) jobs.push(this.cockpit.compileRearMirrorAsync(compileGroup(mirror, i, size), this.scene));
      await Promise.all(jobs);
      await nextFrame();
    }
    if (!current()) return;
    this.warmTunnel();
    this.preparedRoad = road;
    this.preparedCabin = cabin;
    this.preparedWeather = weather;
    this.coveredRenderDue = true;
  }

  warmTunnel() {
    if (this.tunnelReady) return;
    const environment = this.scene.environment;
    try {
      this.scene.environment = this.world.environments.tunnel;
      // One reflective mesh triggers the shared PMREM preparation.
      this.renderer.compile(this.world.roadMesh, this.camera, this.scene);
      this.tunnelReady = true;
    } finally {
      this.scene.environment = environment;
    }
  }

  // Compiles every shader a drive can need before the car moves, for the screen and for the
  // rear-view mirror (a render target gets its own linear-output variant of each material).
  // Without it the first traffic car to enter the mirror stalls a frame for up to ~200 ms while
  // its paint and plate shaders compile. compile() also covers hidden objects (blinkers, night
  // glows, tunnel and track scenery); shaders already built are only looked up.
  roadPrograms() {
    return roadWarmup(this.scene, this.camera, this.cockpit.mirrorCamera, this.cockpit.interior3d?.group);
  }

  warmShaders() {
    this.drawBatcher.update();
    this.warmTunnel();
    const { main, mirror } = this.roadPrograms();
    this.cockpit.compileRearMirror(compileGroup(mirror), this.scene);
    this.renderer.compile(compileGroup(main), this.camera, this.scene);
  }

  // Home: a mode card. A new drive on that road (one in progress ends); touch screens first
  // pick how to steer, once.
  startFromHome(road) {
    if (this.startingDrive) return;
    if (!this.canDriveSelectedCar()) {
      this.setScreen('garage');
      this.garageUI.flashLocked();
      return;
    }
    if (this.input.isTouch() && !this.steerModeChosen) {
      this.menuUI.showControlPicker(road);
      return;
    }
    this.input.enterAppFullscreen();
    this.input.requestTiltPermission();
    const nameInput = document.getElementById('mp-player-name');
    if (nameInput?.value) this.multiplayer.setPlayerName(nameInput.value);
    this.setRoadMode(road, { remember: true });
    this.startFreshDrive();
  }

  roadPrepared() {
    return this.preparedRoad === this.world.roadMode &&
      this.preparedCabin === this.cockpit.interior3d && this.preparedWeather === this.world.weatherKey;
  }

  cabinReady() {
    return this.cockpit.is3D && this.cockpit.currentInteriorCar === this.selectedCar;
  }

  cancelDriveStart() {
    if (!this.startingDrive) return;
    cancelAnimationFrame(this.startingDrive.frame);
    this.startingDrive = null;
    document.getElementById('drive-loading').classList.add('hidden');
    this.showroom?.setActive(this.uiState === 'menu' && !this.portraitPhone?.matches);
  }

  startFreshDrive() {
    if (this.startingDrive) return;
    const launch = () => {
      this.resetRun();
      this.beginDrive();
    };
    if (this.multiplayer.connected) return launch();
    if (this.world.weatherKey !== this.chosenWeather || this.world.lightTarget) {
      this.menuUI.syncWeatherUI(this.world.applyWeather(this.chosenWeather));
    }
    this.waitForDrive(launch);
  }

  waitForDrive(launch) {
    if (this.startingDrive) return;
    const prepared = () => this.roadPrepared() && !this.coveredRenderDue &&
      (this.traffic.quality === 'performance' || !this.traffic.modelsPending);
    if (this.cabinReady() && prepared()) return launch();

    this.sound.init();
    this.openGarageGate();
    this.showroom?.setActive(false);
    const cover = document.getElementById('drive-loading');
    const status = document.getElementById('drive-loading-status');
    const retry = document.getElementById('drive-retry');
    cover.classList.remove('hidden');
    const start = this.startingDrive = {};
    const attempt = () => {
      if (this.startingDrive !== start) return;
      cancelAnimationFrame(start.frame);
      retry.hidden = true;
      cover.classList.remove('failed');
      status.textContent = 'Yükleniyor…';
      const now = performance.now();
      // Only optional traffic and shader work may time out. The selected
      // cabin must exist before resetting the run, timer or accepting input.
      this.cockpit.setCarType(this.selectedCar, this.cabinEyeAnchor()).then(() => {
        if (this.startingDrive === start && this.cabinReady() && !this.roadPrepared()) this.warmCoveredRoad();
      });
      const check = () => {
        if (this.startingDrive !== start) return;
        if (document.hidden || this.portraitPhone?.matches) return this.cancelDriveStart();
        const elapsed = performance.now() - now;
        if (this.cabinReady() && (prepared() || elapsed >= 1800)) {
          this.startingDrive = null;
          this.revealAfterRender = true;
          launch();
          return;
        }
        if (elapsed >= 15000 && retry.hidden) {
          status.textContent = 'Kokpit henüz yüklenemedi.';
          cover.classList.add('failed');
          retry.hidden = false;
        }
        start.frame = requestAnimationFrame(check);
      };
      start.frame = requestAnimationFrame(check);
    };
    retry.onclick = attempt;
    document.getElementById('drive-cancel').onclick = () => this.cancelDriveStart();
    attempt();
  }

  // A new drive: score, damage, trip and coins from zero, the car at a standstill on its start line
  resetRun() {
    this.score = 0;
    this.combo = 1.0;
    this.comboTimer = 0;
    this.tripDistanceKm = 0;
    this.roadClosures?.reset();
    if (!this.multiplayer.connected) {
      const highway = this.traffic.roadMode === 'highway';
      if (highway || (this.routePreview && this.traffic.roadMode === 'twoway')) {
        let start = 0;
        if (this.routePreview === 'tunnel') start = highway ? TUNNEL_START - 60 : 5440;
        if (this.routePreview === 'bridge') start = highway ? BRIDGE_START - 60 : 12440;
        this.multiplayer.localWorldDistM = this.world.worldDistM = start;
      }
    }
    if (this.dayCycle && !this.multiplayer?.connected) {
      // A new drive starts in the picked weather, wherever the last one's day had got to
      if (this.world.weatherKey !== this.chosenWeather || this.world.lightTarget) {
        this.menuUI.syncWeatherUI(this.world.applyWeather(this.chosenWeather));
      }
      this.dayCycle.anchor(this.chosenWeather, 0);
    }
    this.playTimeSec = 0;
    this.runCoins = 0;
    this.coinScoreMark = 0;
    this.coinCarry = 0;
    this.overtakeRun = null;
    this.shakeIntensity = 0;
    this.resetDamage();
    document.getElementById('gameover-overlay')?.classList.add('hidden');
    this.startTimeStr = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    this.speedKmh = 0;
    this.playerX = this.startX();
    this.lateralVel = 0;
    this.knockVel = 0;
    this.steerLossSec = 0;
    this.rearAxleIn = 0;
    this.roadJoint = -1;
    this.roadZone = null;
    this.yawRate = 0;
    this.headingAngle = 0;
    resetTrackCar(this.trackCar);
    this.bodyRoll = 0;
    this.rollVel = 0;
    this.bodyPitch = 0;
    this.pitchVel = 0;
    this.bodyHeave = 0; // m the body rides above/below its rest height (spring-damper)
    this.heaveVel = 0;
    this.accelFeel = 0;
    this.shiftCutSec = 0;
    this.shiftKick = 0;
    this.revBlip = 0;
    this.tyreStrain = 0;
    // Online the room shares one traffic (the host's): it is not reset for one player
    if (!this.multiplayer.connected) this.traffic.resetTraffic();
    if (this.traffic.roadMode === 'track') {
      this.currentLap = 1;
      this.lapStartTime = performance.now();
      this.lastAnnouncedTurn = '';
      this.lastApexTurn = '';
      if (!this.multiplayer.connected) {
        this.world.worldDistM = 0;
        this.world.sceneryItems.forEach((seg, idx) => {
          seg.position.z = 40 - idx * 20;
        });
      }
    }
    this.updateHUD();
  }

  // Where the car starts: one lane per room slot on the motorway, our lane on the two-way road, or grid on the track
  startX(slot = this.multiplayer.connected ? this.multiplayer.localSlot : 0) {
    if (this.traffic.roadMode === 'twoway') return TWO_WAY_START_X[slot] ?? 1.8;
    if (this.traffic.roadMode === 'track') return TRACK_START_X[slot] ?? -2.4;
    return SLOT_START_X[slot] ?? -1.8;
  }

  // Motorway, two-way road, or race track (the garage's "Yol Tipi"). Online the host's choice applies to the
  // whole room: a guest's own pick is replaced by the host's with the next traffic snapshot.
  setRoadMode(mode, { remember = false, fromHost = false } = {}) {
    if (!ROAD_MODES.includes(mode)) return;
    if (!fromHost && this.multiplayer.connected && this.multiplayer.role === 'guest') {
      this.hud.showMakasNotification('YOL TİPİNİ ODA KURUCUSU SEÇER', 0, 'normal');
      mode = this.traffic.roadMode;
    }
    if (remember) {
      try {
        localStorage.setItem('otoban_makas_road', mode);
      } catch (_) {}
    }
    if (mode === this.traffic.roadMode && mode === this.world.roadMode) {
      this.menuUI.updateHomeSummary();
      return;
    }

    this.preparedRoad = null;
    this.world.setRoadLayout(mode);
    this.drawBatcher.refresh();
    this.traffic.setRoadMode(mode);
    this.overtakeRun = null;
    this.playerX = this.startX();
    this.lateralVel = 0;
    this.headingAngle = 0;
    resetTrackCar(this.trackCar);

    // Track mode state
    if (mode === 'track') {
      this.currentLap = 1;
      this.lapStartTime = performance.now();
      this.lastLapTime = 0;
      this.bestLapTime = Number(localStorage.getItem('otoban_track_best_lap') || 0);
      this.lastAnnouncedTurn = '';
      this.lastApexTurn = '';
      if (!this.multiplayer.connected) {
        this.world.worldDistM = 0;
        this.world.sceneryItems.forEach((seg, idx) => {
          seg.position.z = 40 - idx * 20;
        });
      }
      document.getElementById('hud-track-card')?.classList.remove('hidden');
    } else {
      document.getElementById('hud-track-card')?.classList.add('hidden');
    }
    this.menuUI.updateHomeSummary();
  }

  // Online: a new round, everyone side by side again on fresh road after a 3-2-1
  startRound(info) {
    this.resetDamage();
    this.hud.hideRoundBanner();
    this.combo = 1.0;
    this.comboTimer = 0;
    this.speedKmh = 0;
    this.playerX = this.startX();
    this.lateralVel = 0;
    this.yawRate = 0;
    this.headingAngle = 0;
    resetTrackCar(this.trackCar);
    this.overtakeRun = null;
    if (info.round > 1 || info.standings.some((s) => s.points > 0)) {
      this.hud.showMakasNotification(`🏁 TUR ${info.round} — İLK ${info.target} PUAN KAZANIR`, 0, 'gold');
    }
    // A player in the garage or the menu stays there (and falls behind); everyone else lines up
    if (this.uiState === 'drive' || this.uiState === 'countdown' || this.uiState === 'pause') {
      this.menuUI.startCountdown();
    }
  }

  // Render scale in this power mode: always its top resolution
  startPixelRatio() {
    return this.maxPixelRatio;
  }

  // The canvas allocation stays fixed. Adaptive mode changes only the viewport.
  measureFrameRate(frameSec) {
    const p = this.perf;
    if (frameSec > 1) return; // tab was in the background: not a representative frame
    p.frames += 1;
    p.elapsed += frameSec;
    p.calls += this.renderer.info.render.calls;
    if (p.elapsed < 1) return;
    const fps = p.frames / p.elapsed;
    const calls = Math.round(p.calls / p.frames);
    p.frames = 0;
    p.elapsed = 0;
    p.calls = 0;
    this.hud.updateFpsMeter(`${Math.round(fps)} FPS · ${(this.pixelRatio * this.resolution.scale).toFixed(2)}x · ${calls} çizim`);
  }

  // Runs every display frame (renderer.setAnimationLoop); frameCap skips the extra ones
  animate() {
    const now = performance.now();
    // At most 60 FPS (30 with battery saving), whatever the screen's refresh rate
    if (!this.frameCap.ready(now)) return;
    const frameSec = (now - this.lastTime) / 1000;
    const dt = Math.min(0.05, frameSec);
    this.lastTime = now;
    // Only judge the frame rate while the road is actually drawn every frame (not in the garage)
    if (!this.paused) {
      this.resolution.step(frameSec, POWER_MODES[this.powerMode].fps);
      this.resolution.apply(this.renderer);
      this.measureFrameRate(frameSec);
    }
    this.renderer.info.reset();
    this.carShadows.frame();
    this.drawBatcher.frame(this.replay?.active ? this.replay.droneCamera : this.camera);
    updateShadowSun(this);

    if (this.paused && this.perfProbe.timings) this.perfProbe.timings.previous.valid = false;
    const timings = this.paused ? undefined : this.perfProbe.beginFrame(frameSec);
    if (!this.paused && this.multiplayer.connected) {
      // Online everyone shares the host's clock: a hitch frame (notification, GC, ...) is caught up
      // in 50 ms steps. Dropping that time would put this car behind the synced traffic, and the
      // cars it had just passed would then jump back in front of it.
      let remaining = Math.min(0.5, frameSec);
      while (remaining > 0.001) {
        const step = Math.min(0.05, remaining);
        this.updatePhysics(step, timings);
        remaining -= step;
      }
    } else if (!this.paused) {
      this.updatePhysics(dt, timings);
    } else if (this.replay?.active) {
      // While watching the 10-second Drone Replay in the pause menu:
      // keep multiplayer heartbeats alive in the background, and render from the aerial drone camera!
      this.multiplayer.update(
        dt,
        {
          playerX: this.playerX,
          speedKmh: 0,
          headingAngle: 0,
          bodyRoll: 0,
          highBeam: false,
          braking: false,
          horn: false,
          score: this.score,
          combo: this.combo,
          burning: Boolean(this.burning),
        },
        null
      );
      if (this.roadNeonGroup) this.roadNeonGroup.visible = false; // the replay's car has its own
      this.replay.updateAndRender(dt);
      return;
    } else if (this.uiState !== 'menu') {
      // Pause card or countdown: the road stands still under it while the room stays connected
      this.multiplayer.update(
        dt,
        {
          playerX: this.playerX,
          speedKmh: 0,
          headingAngle: 0,
          bodyRoll: 0,
          highBeam: false,
          braking: false,
          horn: false,
          score: this.score,
          combo: this.combo,
          burning: Boolean(this.burning),
        },
        this.world
      );
      this.sound.updateEngine(900, 0, 0, true);
    } else {
      // Start menu: it covers the whole screen, so the road, the cabin and the dashboard behind
      // it are not updated (they were, on every frame, beside the turntable car's own); only the
      // online room is kept in sync
      this.multiplayer.update(
        dt,
        {
          playerX: this.playerX,
          speedKmh: 0,
          headingAngle: 0,
          bodyRoll: 0,
          highBeam: false,
          braking: false,
          horn: false,
          score: this.score,
          combo: this.combo,
          burning: Boolean(this.burning),
        },
        this.world
      );
      this.sound.updateEngine(900, 0, 0, true);
    }

    // While the menu or the pause card covers the road it stands still, so it is drawn only when
    // asked: a resize or a change of screen (the pause card shows it), the warm-up above. Shaders,
    // textures and mirror targets once prepared stay so; drawing it again every second only cost
    // the turntable car a frame each time.
    if (this.paused) {
      if (!this.coveredRenderDue) return;
      this.coveredRenderDue = false;
    }

    // 1. Render real-time Rear-View & Wing Mirror texture (the traffic in it from its light copies)
    const busy = this.multiplayer.connected || this.traffic.hasRearTraffic;
    if (timings) timings.cpu.world.push(timings.world);
    const mirrorStart = timings ? performance.now() : 0;
    const mirrorDrawn = this.cockpit.renderRearMirror(this.scene, this.mirrorDetail, busy, timings);
    if (timings && mirrorDrawn) this.perfProbe.mirrorPass(performance.now() - mirrorStart);

    // 2. Render main First-Person Cockpit Camera
    const mainStart = timings ? performance.now() : 0;
    timings?.begin('main');
    renderMainView(this.renderer, this.scene, this.camera, mirrorDrawn);
    if (this.revealAfterRender) {
      this.revealAfterRender = false;
      document.getElementById('drive-loading').classList.add('hidden');
    }
    if (timings) {
      timings.end();
      timings.cpu.main.push(performance.now() - mainStart);
    }

    if (!this.paused) this.perfProbe.frame(frameSec, performance.now() - now, this.pixelRatio * this.resolution.scale,
      this.world, this.camera, this.traffic.vehicles);
  }

  // Thin delegation wrappers keeping window.__game and inter-module callers compatible
  updatePhysics(dt, timings) { updatePhysics(this, dt, timings); }
  updateHUD() { this.hud.updateHUD(); }
  setHudText(id, value) { this.hud.setHudText(id, value); }
  showMakasNotification(title, points, style) { this.hud.showMakasNotification(title, points, style); }
  toggleFpsMeter() { this.hud.toggleFpsMeter(); }
  openMenu(screen) { this.menuUI.openMenu(screen); }
  setScreen(screen) { this.menuUI.setScreen(screen); }
  openPause() { this.menuUI.openPause(); }
  resumeDrive() { this.menuUI.resumeDrive(); }
  openGameOver() { this.menuUI.openGameOver(); }
  setCar(carId, switchShowroom = true) { this.menuUI.setCar(carId, switchShowroom); }
  handleMakas(data) { this.scoring.handleMakas(data); }
  handleCollision(message, headOn, car) { this.scoring.handleCollision(message, headOn, car); }
  resetDamage() { this.scoring.resetDamage(); }
  setSteerMode(mode, opts) { this.input.setSteerMode(mode, opts); }
  setHighBeam(active) { this.input.setHighBeam(active); }
}

window.addEventListener('DOMContentLoaded', () => {
  const game = new OtobanMakasGame();
  if (import.meta.env.DEV) window.__game = game; // for the dev console and automated checks
});
