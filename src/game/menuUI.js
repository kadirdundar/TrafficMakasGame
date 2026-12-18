import * as THREE from 'three';
import { AMBIENT_COLORS } from '../cockpit.js';
import { CAR_LIST, CARS } from '../cars/index.js';
import { createNeonGlow, createNeonSpill } from '../cars/neon.js';
import { CUSTOM_PAINT, MAX_PLAYERS, normPaintSlot, paintHexOf } from '../multiplayer.js';
import { PaintCreator } from '../paintCreator.js';
import { neonColorHex } from '../progression/config.js';
import { resolveChassis, resolveDrivetrain } from '../progression/drivetrain.js';
import { setNewVersionEnabled } from '../progression/flag.js';
import { CLASSIC_PHYSICS, carStats, resolvePhysics } from '../progression/performance.js';
import { resetCoach } from '../tutorial.js';
import { WEATHER_PRESETS } from '../world.js';
import {
  COUNTDOWN_STEP_MS,
  PART_VIEWS,
  ROAD_LABELS,
  formatLapTime,
  formatPlayTime,
  nextCameraPreset,
} from './constants.js';

// How long the player has to stand at a garage car before its interior and replay car load (ms)
const DRIVE_MODELS_PAUSE = 900;

export class MenuUIController {
  constructor(game) {
    this.game = game;
  }

  bindEvents() {
    const g = this.game;

    const resize = () => {
      const { w, h } = g.viewportSize();
      if (w === g._viewW && h === g._viewH) return;
      g._viewW = w;
      g._viewH = h;
      g.updateCameraProjection();
      g.renderer.setSize(w, h, false);
      g.resolution.applied = null;
      g.resolution.apply(g.renderer);
      if (g.uiState !== 'menu') g.coveredRenderDue = true; // a resize clears the drawing
    };
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    new ResizeObserver(resize).observe(g.container);
    // Some phones finish laying out a rotation well after its events: check again once it settles
    window.addEventListener('orientationchange', () => {
      for (const ms of [100, 350, 800]) setTimeout(resize, ms);
    });
    resize();

    g.input.bindKeyboard();

    // Quick Top HUD Buttons
    document.getElementById('btn-mp-quick')?.addEventListener('click', () => {
      this.openMenu('online');
    });

    // Result card after a crash (single player)
    document.getElementById('btn-gameover-retry')?.addEventListener('click', () => this.restartDrive());
    document.getElementById('btn-gameover-garage')?.addEventListener('click', () => {
      this.endDrive();
      this.setScreen('garage');
    });
    document.getElementById('btn-gameover-home')?.addEventListener('click', () => this.endDrive());

    // Multiplayer Lobby Buttons (up to MAX_PLAYERS in one room)
    const nameInput = document.getElementById('mp-player-name');
    if (nameInput && localStorage.getItem('otoban_player_name')) {
      nameInput.value = localStorage.getItem('otoban_player_name');
    }

    document.getElementById('btn-mp-host')?.addEventListener('click', () => {
      g.input.enterAppFullscreen();
      const playerName = nameInput?.value || 'OYUNCU 1';
      g.multiplayer.hostRoom(playerName);
    });

    document.getElementById('btn-mp-join')?.addEventListener('click', () => {
      g.input.enterAppFullscreen();
      const playerName = nameInput?.value || 'OYUNCU 2';
      const codeVal = document.getElementById('mp-join-code')?.value || '';
      g.multiplayer.joinRoom(codeVal, playerName);
    });

    document.getElementById('btn-mp-leave')?.addEventListener('click', () => {
      g.multiplayer.disconnect();
    });

    document.getElementById('btn-weather')?.addEventListener('click', () => {
      const preset = g.world.cycleWeather();
      this.syncWeatherUI(preset);
    });

    document.getElementById('btn-ambient')?.addEventListener('click', () => {
      const info = g.cockpit.cycleAmbientColor();
      this.syncAmbientUI(g.cockpit.ambientKey, info.css);
    });

    document.getElementById('btn-wipers')?.addEventListener('click', () => {
      g.cockpit.toggleWipers();
      g.sound.playSelektorClick();
    });

    document.getElementById('btn-camera')?.addEventListener('click', () => {
      g.applyCameraPreset(nextCameraPreset(g.cameraPresetIndex));
    });

    document.getElementById('btn-radio')?.addEventListener('click', () => {
      this.toggleRadio();
    });

    document.getElementById('btn-sound')?.addEventListener('click', () => {
      this.toggleSound();
    });

    document.getElementById('btn-pause')?.addEventListener('click', () => {
      this.openPause();
    });

    // Home: a mode card starts a drive on that road, the banner resumes the one in progress
    document.querySelectorAll('#road-mode-group [data-road]').forEach((card) => {
      card.addEventListener('click', () => g.startFromHome(card.dataset.road));
    });
    document.getElementById('btn-resume-drive')?.addEventListener('click', () => this.resumeDrive());
    document.getElementById('btn-open-garage')?.addEventListener('click', () => this.setScreen('garage'));
    document.getElementById('btn-open-online')?.addEventListener('click', () => this.setScreen('online'));
    document.getElementById('btn-open-settings')?.addEventListener('click', () => this.openSettings());
    document.querySelectorAll('[data-menu-back]').forEach((btn) => {
      btn.addEventListener('click', () => this.setScreen('home'));
    });
    document.getElementById('btn-garage-drive')?.addEventListener('click', () => {
      if (!g.canDriveSelectedCar()) {
        g.garageUI.flashLocked();
      } else if (g.runActive) {
        this.resumeDrive();
      } else {
        g.startFromHome(g.traffic.roadMode);
      }
    });

    // Pause card
    document.getElementById('btn-pause-resume')?.addEventListener('click', () => this.resumeDrive());
    document.getElementById('btn-pause-restart')?.addEventListener('click', () => this.restartDrive());
    document.getElementById('btn-pause-settings')?.addEventListener('click', () => this.openSettings());
    document.getElementById('btn-pause-garage')?.addEventListener('click', () => this.openMenu('garage'));
    document.getElementById('btn-pause-end')?.addEventListener('click', () => this.endDrive());

    // Settings sheet and the first-drive control picker
    document.getElementById('btn-settings-close')?.addEventListener('click', () => this.closeSettings());
    document.getElementById('settings-sheet')?.addEventListener('click', (e) => {
      if (e.target.id === 'settings-sheet') this.closeSettings();
    });
    document.querySelectorAll('[data-settings-tab]').forEach((tab) => {
      tab.addEventListener('click', () => this.showSettingsTab(tab.dataset.settingsTab));
    });
    document.getElementById('btn-picker-cancel')?.addEventListener('click', () => this.closeControlPicker());
    document.getElementById('sound-switch')?.addEventListener('change', (e) => {
      if (e.target.checked === g.sound.muted) this.toggleSound();
    });
    this.setupAudioSettings();
    const coachBtn = document.getElementById('btn-replay-coach');
    coachBtn?.addEventListener('click', () => {
      resetCoach();
      coachBtn.textContent = 'İpuçları bir sonraki sürüşte gösterilecek ✓';
      coachBtn.disabled = true;
    });

    // Drone Replay (from the pause card or the home screen) & its controls
    document.querySelectorAll('.js-drone-replay').forEach((btn) => {
      btn.addEventListener('click', () => this.openDroneReplay());
    });
    document.getElementById('btn-drone-close')?.addEventListener('click', () => {
      this.closeDroneReplay();
    });
    document.getElementById('btn-drone-playpause')?.addEventListener('click', () => {
      if (!g.replay?.active) return;
      const playing = g.replay.togglePlay();
      g.hud.setHudText('drone-play-icon', playing ? '⏸' : '▶');
      g.hud.setHudText('drone-play-label', playing ? 'Duraklat' : 'Oynat');
    });
    document.getElementById('btn-drone-angle')?.addEventListener('click', () => {
      if (!g.replay?.active) return;
      const angle = g.replay.cycleAngle();
      g.hud.setHudText('drone-angle-label', angle.label);
    });
    document.getElementById('btn-drone-download')?.addEventListener('click', () => {
      if (!g.replay?.active) return;
      if (g.replay.isRecordingVideo) {
        g.replay.stopVideoRecording();
      } else {
        g.replay.startVideoRecording();
      }
    });
    const scrubber = document.getElementById('drone-scrubber');
    scrubber?.addEventListener('input', (e) => {
      if (!g.replay?.active) return;
      const ratio = Number(e.target.value) / 1000;
      g.replay.seekToRatio(ratio);
    });

    // Garage: the car strip, previous / next on the turntable, and the online paint preview
    this.buildCarSelect();
    document.querySelectorAll('#garage-car-select [data-car]').forEach((btn) => {
      btn.addEventListener('click', () => this.setCar(btn.dataset.car));
      // Pointing at a card starts that car's download, so it is often there by the click
      const preload = () => g.showroom?.preload(btn.dataset.car);
      btn.addEventListener('pointerenter', preload);
      btn.addEventListener('focus', preload);
    });
    document.getElementById('btn-car-prev')?.addEventListener('click', () => this.stepCar(-1));
    document.getElementById('btn-car-next')?.addEventListener('click', () => this.stepCar(1));
    this.setCar(g.selectedCar, false);

    // Reduced motion: the turntable stands still
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      g.showroom?.setAutoRotate(false);
    }
    // The custom swatch opens the paint creator and wears the colour made there
    g.paintCreator = new PaintCreator({
      onPreview: (hex) => g.showroom?.setPaint(hex),
      onApply: (hex) => this.setGaragePaint(CUSTOM_PAINT + hex),
    });
    document.querySelectorAll('#garage-paint-group .paint-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        if (sw.dataset.paint === 'custom') this.setGaragePaint(CUSTOM_PAINT + g.paintCreator.color);
        else this.setGaragePaint(Number(sw.dataset.paint));
      });
    });
    this.setGaragePaint(g.selectedPaintSlot);

    // Modal Settings Selectors
    document.querySelectorAll('#weather-select-group [data-weather]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-weather');
        const preset = g.world.applyWeather(key);
        this.pickWeather(preset);
      });
    });

    document.querySelectorAll('#ambient-select-group .swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        const colorKey = sw.getAttribute('data-color');
        const info = g.cockpit.setAmbientColor(colorKey);
        this.syncAmbientUI(colorKey, info.css);
      });
    });
    this.syncAmbientUI(g.cockpit.ambientKey, AMBIENT_COLORS[g.cockpit.ambientKey].css);

    document.querySelectorAll('#power-mode-group [data-power]').forEach((btn) => {
      btn.addEventListener('click', () => g.setPowerMode(btn.dataset.power));
    });
    g.setPowerMode(g.powerMode);

    const qualityButtons = document.querySelectorAll('[data-traffic-quality]');
    const syncQuality = () => {
      for (const button of qualityButtons) {
        const active = button.dataset.trafficQuality === g.traffic.quality;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      }
    };
    for (const button of qualityButtons) {
      button.addEventListener('click', () => {
        g.traffic.setQuality(button.dataset.trafficQuality);
        syncQuality();
        try {
          localStorage.setItem('otoban_traffic_quality', g.traffic.quality);
        } catch (_) {}
      });
    }
    syncQuality();

    // Touch steering: the same three choices in Ayarlar and in the first-drive picker
    g.input.buildSteerOptions(document.getElementById('steer-mode-group'), (mode) => g.input.setSteerMode(mode));
    g.input.buildSteerOptions(document.getElementById('picker-steer-options'), (mode) => this.pickControl(mode));
    g.input.setSteerMode(g.steerMode, { remember: false });

    document.querySelectorAll('#camera-select-group [data-camera]').forEach((btn) => {
      btn.addEventListener('click', () => g.applyCameraPreset(Number(btn.dataset.camera)));
    });

    document.querySelectorAll('#traffic-density-group [data-density]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#traffic-density-group [data-density]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const density = btn.getAttribute('data-density');
        g.traffic.setDensity(density);
        try {
          localStorage.setItem('otoban_traffic_density', density);
        } catch (_) {}
        if (g.paused && !g.multiplayer.isRemoteControlled) {
          g.traffic.resetTraffic();
        }
      });
    });

    g.garageFirst.then(() => g.loadCockpit3D());
    g.input.setupTouchControls();
  }

  // The player picked the weather: the next drive starts in it, and the day/night cycle goes on
  // from it
  pickWeather(preset) {
    const g = this.game;
    g.chosenWeather = preset.key;
    if (g.uiState === 'menu' && g.preparedWeather !== preset.key) g.warmCoveredRoad();
    g.dayCycle?.anchor(preset.key, g.tripDistanceKm || 0);
    this.syncWeatherUI(preset);
  }

  syncWeatherUI(preset) {
    const g = this.game;
    const iconEl = document.getElementById('weather-icon');
    const labelEl = document.getElementById('weather-label');
    if (iconEl) iconEl.textContent = preset.icon;
    if (labelEl) labelEl.textContent = preset.label;

    document.querySelectorAll('#weather-select-group [data-weather]').forEach((card) => {
      card.classList.toggle('active', card.getAttribute('data-weather') === preset.key);
    });
    g.hud.setHudText('weather-current', preset.label);
    const overlay = document.getElementById('menu-overlay');
    if (overlay) overlay.dataset.weather = preset.key;

    // Automatically turn on wipers in Rainy weather
    g.cockpit.toggleWipers(preset.rain);
    g.sound.setRainAmbience(preset.rain);
    this.updateHomeSummary();
  }

  // One garage card button per registered car (src/cars/)
  buildCarSelect() {
    const group = document.getElementById('garage-car-select');
    if (!group) return;
    group.replaceChildren(
      ...CAR_LIST.map((car) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'car-select-card';
        btn.dataset.car = car.id;
        btn.setAttribute('aria-pressed', 'false');

        const info = document.createElement('span');
        info.className = 'car-card-info';
        const make = document.createElement('small');
        make.className = 'car-card-make';
        make.textContent = car.make;
        const name = document.createElement('strong');
        name.className = 'car-card-name';
        name.textContent = car.model;
        info.append(make, name);

        const variant = document.createElement('span');
        variant.className = 'car-card-variant';
        variant.textContent = car.variant;

        // New version: price of a car not bought yet (src/progression/garageUI.js)
        const price = document.createElement('span');
        price.className = 'car-card-price';
        price.hidden = true;

        const check = document.createElement('span');
        check.className = 'car-card-check';
        check.setAttribute('aria-hidden', 'true');
        check.textContent = '✓';

        btn.append(info, variant, price, check);
        return btn;
      })
    );
  }

  // 3D model credits for every car, listed in the guide (CC BY needs source, author and licence)
  renderCarCredits() {
    const el = document.getElementById('model-credits');
    if (!el || el.childElementCount) return;
    const link = (href, text) => {
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = text;
      a.style.cssText = 'color: var(--accent-cyan); text-decoration: underline;';
      return a;
    };
    for (const car of CAR_LIST) {
      const c = car.credit;
      if (!c) continue;
      const row = document.createElement('div');
      row.append('🚗 ', link(c.url, `"${c.title}"`), ` · ${c.author} · `, link(c.licenseUrl, c.license));
      if (c.note) row.append(` · ${c.note}`);
      el.append(row);
    }
  }

  // Garage car model selection
  setCar(carId, switchShowroom = true) {
    const g = this.game;
    if (!CARS[carId]) return;
    g.selectedCar = carId;
    localStorage.setItem('otoban_selected_car', carId);

    const config = CARS[carId];
    this.renderCarCredits();
    g.hud.setHudText('garage-car-make', config.make);
    const modelEl = document.getElementById('garage-car-model');
    if (modelEl) {
      modelEl.innerHTML = `${config.model} <small class="car-variant" id="garage-car-variant">${config.variant}</small>`;
    }
    document.querySelectorAll('#garage-car-select [data-car]').forEach((btn) => {
      const on = btn.dataset.car === carId;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
      if (on && g.menuScreen === 'garage') btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });

    const loader = document.getElementById('garage-loader');
    if (loader) {
      loader.classList.remove('done', 'failed');
      const text = loader.querySelector('span:not(.loader-ring)');
      if (text) text.textContent = `${config.model} garaja çekiliyor…`;
    }

    const shown = switchShowroom ? g.showroom?.switchCar(carId) : null;

    // The drive's own models: the interior and the drone replay's car. In the menu the garage car
    // comes first and these wait until the player has stood at it a moment: loaded for every car
    // walked past, they jolted the walk and were thrown away. beginDrive asks for the interior
    // straight away and startReplay for the replay car if the player is quicker.
    const loadDriveModels = () => {
      if (g.selectedCar !== carId || (shown && g.uiState !== 'menu')) return; // not mid-drive
      const previous = g.cockpit.interior3d;
      g.cockpit.setCarType(carId, g.cabinEyeAnchor()).then(() => {
        if (g.paused && g.selectedCar === carId && previous !== g.cockpit.interior3d) g.warmCoveredRoad();
      });
      g.replay?.ensurePlayerExteriorModel(carId, g.selectedPaintSlot || 0, g.fittedParts());
    };
    if (shown && g.uiState === 'menu') {
      shown
        .catch(() => {})
        .then(() => g.showroom.settle(carId, DRIVE_MODELS_PAUSE))
        .then((still) => still && loadDriveModels());
    } else {
      loadDriveModels();
    }

    if (g.multiplayer) {
      g.multiplayer.setLocalCarModel(carId);
    }
    this.applyCarPerformance();
  }

  // Garage arrows beside the turntable: the previous / next car in the strip
  stepCar(step) {
    const index = CAR_LIST.findIndex((car) => car.id === this.game.selectedCar);
    const next = CAR_LIST[(index + step + CAR_LIST.length) % CAR_LIST.length];
    this.setCar(next.id);
  }

  // Physics of the selected car: its own stats and upgrades in the new version, the shared
  // classic tuning otherwise. The speedometer dial grows with cars faster than 260 km/h.
  applyCarPerformance() {
    const g = this.game;
    const car = CARS[g.selectedCar];
    const parts = g.fittedParts();
    g.currentParts = parts; // recorded with every replay frame
    g.carPhysics = g.newVersion
      ? resolvePhysics(carStats(car, g.profile.levels(car.id), parts))
      : CLASSIC_PHYSICS;
    // Gearbox, engine sound and body of this car (src/progression/drivetrain.js)
    g.drivetrain = resolveDrivetrain(car);
    g.chassis = resolveChassis(car);
    g.gear = Math.min(g.gear, g.drivetrain.gears.length);
    g.sound.setEngineProfile(g.drivetrain);
    g.traffic.playerMass = g.chassis.mass;
    // Spoiler and rims show on the garage car, to online friends and in the drone replay
    g.showroom?.setParts(parts);
    g.multiplayer?.setLocalParts(parts);
    // The replay car takes new parts and paint; a car it does not hold yet loads in setCar
    if (g.replay?.loadedCarId === car.id) g.replay.ensurePlayerExteriorModel(car.id, g.selectedPaintSlot || 0, parts);
    this.updateRoadNeon(car, parts);
    const top = g.carPhysics.maxSpeed;
    g.cockpit?.setSpeedoMax(top <= 260 ? 260 : top <= 320 ? 320 : 360);
    g.garageUI.render(car);
  }

  // Neon underglow of the driven car: its light on the road round the car (in the mirrors) and
  // the part of it that spills out ahead onto the road the driver sees over the bonnet. The car
  // itself is not drawn in the cockpit view.
  updateRoadNeon(car, parts) {
    const g = this.game;
    if (!g.roadNeonGroup) {
      g.roadNeonGroup = new THREE.Group();
      g.scene.add(g.roadNeonGroup);
    }
    const length = car.exterior?.length ?? 4.8;
    if (g.roadNeonLength !== length) {
      g.roadNeonGroup.clear();
      g.roadNeon = [createNeonGlow(1.9, length, 1.6), createNeonSpill(length)];
      g.roadNeonGroup.add(...g.roadNeon.map((glow) => glow.mesh));
      g.roadNeonLength = length;
    }
    const hex = neonColorHex(parts.neon);
    g.roadNeon.forEach((glow) => glow.setColor(hex));
  }

  setNewVersion(_on = true) {
    const g = this.game;
    g.newVersion = true;
    setNewVersionEnabled(true);
    g.garageUI.setEnabled(true);
    g.coinScoreMark = g.score;
    g.coinCarry = 0;
    this.applyCarPerformance();
  }

  // Garage: parts tried on the turntable car before they are bought (null: back to the fitted ones)
  previewParts(parts, kind) {
    const g = this.game;
    g.showroom?.setParts(parts ?? g.fittedParts());
    this.showPartView(kind);
  }

  // Turns the garage car round so a part just tried or bought is in view
  showPartView(kind) {
    const view = PART_VIEWS[kind];
    if (view) this.game.showroom?.goToView(view);
  }

  onGaragePurchase({ type }) {
    const g = this.game;
    g.sound.init();
    g.sound.playSelektorClick();
    this.applyCarPerformance();
    this.showPartView(type);
  }

  // Home screen: the mode cards (records, the road driven last) and the resume banner
  updateHomeSummary() {
    const g = this.game;
    const road = g.traffic?.roadMode ?? 'highway';
    document.querySelectorAll('#road-mode-group [data-road]').forEach((card) => {
      card.classList.toggle('active', card.dataset.road === road);
    });
    for (const mode of ['highway', 'twoway']) {
      const best = g.modeBest?.[mode] ?? 0;
      g.hud.setHudText(`record-${mode}`, best > 0 ? Math.floor(best).toLocaleString('tr-TR') : '—');
    }
    g.hud.setHudText('record-track', g.bestLapTime > 0 ? formatLapTime(g.bestLapTime) : '—');

    document.getElementById('menu-overlay')?.classList.toggle('run-active', g.runActive);
    document.getElementById('btn-resume-drive')?.classList.toggle('hidden', !g.runActive);
    g.hud.setHudText('mode-kicker', g.runActive ? 'Yeni sürüş başlat' : 'Sürüş modu');
    if (g.runActive) {
      const weather = WEATHER_PRESETS[g.world?.weatherKey]?.label || 'Gece';
      const score = Math.floor(g.score).toLocaleString('tr-TR');
      g.hud.setHudText('resume-sub', `${ROAD_LABELS[road] ?? ''} · ${weather} · ${score} puan`);
    }
    g.garageUI?.setDriveLabel(g.runActive ? 'BU ARAÇLA DEVAM ET' : 'BU ARAÇLA SÜR');
  }

  syncAmbientUI(key, cssColor) {
    const dot = document.getElementById('ambient-dot');
    if (dot) {
      dot.style.background = cssColor;
      dot.style.boxShadow = `0 0 8px ${cssColor}`;
    }
    document.querySelectorAll('#ambient-select-group .swatch').forEach((sw) => {
      sw.classList.toggle('active', sw.getAttribute('data-color') === key);
    });
    // The menus take the cabin's ambient colour as their accent (turntable ring, buttons)
    document.documentElement.style.setProperty('--accent', cssColor);
    this.game.showroom?.setAccent(cssColor);
  }

  // Garage paint: one of the four preset colours or the player's own from the paint creator;
  // friends online see the car in it
  setGaragePaint(slot) {
    const g = this.game;
    g.selectedPaintSlot = normPaintSlot(slot);
    const custom = g.selectedPaintSlot >= CUSTOM_PAINT;
    try {
      localStorage.setItem('otoban_selected_paint', String(g.selectedPaintSlot));
    } catch (_) {}
    g.showroom?.setPaint(paintHexOf(g.selectedPaintSlot));
    g.paintCreator?.open(custom);
    document.querySelectorAll('#garage-paint-group .paint-swatch').forEach((sw) => {
      const on = custom ? sw.dataset.paint === 'custom' : Number(sw.dataset.paint) === g.selectedPaintSlot;
      sw.classList.toggle('active', on);
      if (on) g.hud.setHudText('garage-paint-name', sw.getAttribute('aria-label'));
    });
    g.multiplayer?.setLocalPaintSlot(g.selectedPaintSlot);
    g.replay?.ensurePlayerExteriorModel(g.selectedCar, g.selectedPaintSlot, g.fittedParts());
  }

  syncMultiplayerUI({ connected, connecting, role, roomCode, playerCount, message }) {
    const statusText = document.getElementById('mp-status-text');
    const codeBadge = document.getElementById('mp-active-code-badge');
    const codeVal = document.getElementById('mp-room-code-val');
    const hostBtn = document.getElementById('btn-mp-host');
    const joinBtn = document.getElementById('btn-mp-join');
    const leaveBtn = document.getElementById('btn-mp-leave');
    const hudCard = document.getElementById('mp-hud-card');
    const quickBtn = document.getElementById('btn-mp-quick');
    const quickLabel = document.getElementById('mp-quick-label');

    if (statusText && message) statusText.textContent = message;
    if (codeBadge && codeVal) {
      if (roomCode) {
        codeBadge.classList.remove('hidden');
        codeVal.textContent = roomCode;
      } else {
        codeBadge.classList.add('hidden');
      }
    }
    if (hostBtn) {
      if (role === 'host' && connected) {
        hostBtn.textContent = `🟢 Oda Aktif (${roomCode})`;
      } else if (role === 'host' && connecting) {
        hostBtn.textContent = `⏳ Bekleniyor (${roomCode})...`;
      } else {
        hostBtn.textContent = '🏁 ODA KUR (KOD AL)';
      }
    }
    if (joinBtn) {
      if (role === 'guest' && connected) {
        joinBtn.textContent = '🟢 Bağlandı!';
      } else if (role === 'guest' && connecting) {
        joinBtn.textContent = '⏳ Bağlanıyor...';
      } else {
        joinBtn.textContent = '🔗 ODAYA KATIL';
      }
    }
    if (leaveBtn) {
      leaveBtn.classList.toggle('hidden', !role);
    }
    if (hudCard) {
      hudCard.classList.toggle('hidden', !connected);
      if (!connected) this.game.hud.hideRoundBanner();
    }
    if (quickBtn) {
      quickBtn.classList.toggle('connected', Boolean(connected));
    }
    if (quickLabel) {
      quickLabel.textContent = connected ? `Oda ${roomCode} · ${playerCount}/${MAX_PLAYERS}` : `${MAX_PLAYERS} Kişilik`;
    }
    document.getElementById('tab-online-dot')?.classList.toggle('on', Boolean(connected));
  }

  toggleSound() {
    const g = this.game;
    const muted = g.sound.toggleMute();
    const icon = document.getElementById('sound-icon');
    if (icon) icon.textContent = muted ? '🔇' : '🔊';
    const soundSwitch = document.getElementById('sound-switch');
    if (soundSwitch) soundSwitch.checked = !muted;
    g.radio.setMuted(muted);
    g.menuMusic?.setMuted(muted);
    document.getElementById('sound-sliders-group')?.classList.toggle('muted', muted);
  }

  toggleRadio() {
    const g = this.game;
    g.sound.init();
    const playing = g.radio.toggle();
    if (playing && g.radio.currentTrack) {
      g.hud.showMakasNotification(`📻 HÜZÜN RADYOSU: ${g.radio.currentTrack.title}`, 0, 'gold');
    }
    this.syncRadioUI();
  }

  nextRadioTrack() {
    const g = this.game;
    g.sound.init();
    const track = g.radio.next();
    if (track) {
      g.hud.showMakasNotification(`📻 HÜZÜN RADYOSU: ${track.title}`, 0, 'gold');
    }
    this.syncRadioUI();
  }

  syncRadioUI() {
    const g = this.game;
    const icon = document.getElementById('radio-icon');
    const label = document.getElementById('radio-label');
    const btn = document.getElementById('btn-radio');
    if (g.radio.isPlaying) {
      if (icon) icon.textContent = '🎵';
      if (label) label.textContent = g.radio.currentTrack ? g.radio.currentTrack.title : 'Çalıyor';
      btn?.classList.add('active');
    } else {
      if (icon) icon.textContent = '📻';
      if (label) label.textContent = 'Hüzün FM';
      btn?.classList.remove('active');
    }
  }

  setUiState(state) {
    const g = this.game;
    g.uiState = state;
    g.paused = state !== 'drive';
    if (g.paused) {
      g.resolution.reset();
      g.resolution.apply(g.renderer);
    }
    // The pause card and the countdown show the road as it stands; the menu hides it
    if (state !== 'menu') g.coveredRenderDue = true;
    document.body.dataset.ui = state;
    g.sound.setMuffled(state === 'pause' || state === 'gameover');
  }

  // The menu around the turntable car. A drive in progress waits underneath (the home screen
  // offers to resume it).
  openMenu(screen = 'home') {
    const g = this.game;
    if (g.replay?.active) this.closeDroneReplay({ reopenMenu: false });
    this.cancelCountdown();
    this.closeSettings();
    this.closeControlPicker();
    g.input.releaseInputs();
    g.scoring.saveRecords();
    g.profile.flush();
    g.garageUI.setRunCoins(g.runCoins);
    this.setUiState('menu');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    document.getElementById('menu-overlay')?.classList.remove('hidden');
    g.hud.setHudText('menu-best', Math.floor(g.bestScore).toLocaleString('tr-TR'));
    this.setScreen(screen);
    if (screen === 'home') g.dailyUI.maybeShowReward();
    g.hud.syncDroneReplayButton();
    g.menuMusic?.fadeIn(0.7);
  }

  // Home, garage or online panel of the menu
  setScreen(screen) {
    const g = this.game;
    if (g.menuScreen === 'garage' && screen !== 'garage') g.garageUI.cancelPending();
    g.menuScreen = screen;
    const overlay = document.getElementById('menu-overlay');
    if (overlay) overlay.dataset.screen = screen;
    document.querySelectorAll('[data-screen-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.screenPanel !== screen;
    });
    if (screen === 'home') {
      this.updateHomeSummary();
      g.dailyUI.render();
    }
    if (screen === 'garage') {
      document.querySelector('#garage-car-select .active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    g.showroom?.setActive(g.uiState === 'menu' && !g.portraitPhone?.matches && !g.replay?.active);
  }

  // Pause card over the frozen road. Only from a drive (the button, Esc, the app going to the
  // background, the phone turned upright).
  openPause() {
    const g = this.game;
    if (g.uiState !== 'drive' && g.uiState !== 'countdown') return;
    this.cancelCountdown();
    g.input.releaseInputs();
    g.scoring.saveRecords();
    g.profile.flush();
    this.setUiState('pause');
    g.hud.setHudText('pause-score', Math.floor(g.score).toLocaleString('tr-TR'));
    g.hud.setHudText('pause-time', formatPlayTime(g.playTimeSec));
    g.hud.setHudText('pause-km', (g.tripDistanceKm || 0).toFixed(2));
    document.getElementById('pause-overlay')?.classList.remove('hidden');
    g.hud.syncDroneReplayButton();
  }

  // Back into the drive in progress: 3-2-1 first while the car is moving. Online the others keep
  // driving, so the car catches up with them and goes on straight away.
  resumeDrive() {
    const g = this.game;
    if (!g.runActive) return;
    if (!g.canDriveSelectedCar()) {
      this.openMenu('garage');
      g.garageUI.flashLocked();
      return;
    }
    g.input.enterAppFullscreen();
    g.input.requestTiltPermission();
    if (g.multiplayer.connected) {
      g.beginDrive();
    } else if (g.speedKmh < 5) {
      g.beginDrive();
    } else {
      this.startCountdown();
    }
  }

  startCountdown() {
    const g = this.game;
    this.cancelCountdown();
    this.closeSettings();
    document.getElementById('menu-overlay')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    g.showroom?.setActive(false);
    g.menuMusic?.fadeOut(0.3);
    this.setUiState('countdown');
    g.sound.init();

    const box = document.getElementById('countdown');
    const num = document.getElementById('countdown-num');
    const show = (text, go) => {
      box.classList.remove('hidden');
      box.classList.toggle('go', go);
      num.textContent = text;
      num.classList.remove('tick');
      void num.offsetWidth;
      num.classList.add('tick');
      g.sound.playSelektorClick();
    };
    show('3', false);
    ['2', '1', 'HAYDİ!'].forEach((text, i) => {
      const go = i === 2;
      const timer = setTimeout(() => {
        if (go) {
          g.beginDrive(); // also hides the countdown: GO stays up a moment longer
          g.countdownTimers.push(setTimeout(() => box.classList.add('hidden'), COUNTDOWN_STEP_MS));
        }
        show(text, go);
      }, (i + 1) * COUNTDOWN_STEP_MS);
      g.countdownTimers.push(timer);
    });
  }

  cancelCountdown() {
    this.game.countdownTimers.forEach(clearTimeout);
    this.game.countdownTimers = [];
    document.getElementById('countdown')?.classList.add('hidden');
  }

  // Pause card: the same road again from a standstill
  restartDrive() {
    this.game.resetRun();
    this.game.beginDrive();
  }

  // Pause card: the drive ends and the home screen opens; the coins it earned stay beside the
  // wallet until the next drive
  endDrive() {
    const g = this.game;
    this.openMenu('home');
    g.runActive = false;
    g.resetRun();
    this.updateHomeSummary();
  }

  openGameOver() {
    const g = this.game;
    g.input.releaseInputs();
    g.scoring.saveRecords();
    g.profile.flush();
    g.runActive = false; // nothing to resume: the next drive starts from zero
    this.setUiState('gameover');
    g.hud.setHudText('gameover-score', Math.floor(g.score).toLocaleString('tr-TR'));
    g.hud.setHudText('gameover-time', formatPlayTime(g.playTimeSec));
    g.hud.setHudText('gameover-km', (g.tripDistanceKm || 0).toFixed(2));
    const record = Math.floor(g.score) > 0 && Math.floor(g.score) >= Math.floor(g.bestScore);
    g.hud.setHudText(
      'gameover-best',
      record ? '🏆 YENİ REKOR!' : `En iyi skor: ${Math.floor(g.bestScore).toLocaleString('tr-TR')}`
    );
    g.hud.setHudText(
      'gameover-coins',
      `+${g.runCoins.toLocaleString('tr-TR')} para · Günlük görevler ${g.daily.doneCount()}/${g.daily.missions().length}`
    );
    document.getElementById('gameover-overlay')?.classList.remove('hidden');
  }

  handleEscape() {
    const g = this.game;
    if (!document.getElementById('control-picker')?.classList.contains('hidden')) {
      this.closeControlPicker();
    } else if (g.settingsOpen) {
      this.closeSettings();
    } else if (g.uiState === 'gameover') {
      this.endDrive();
    } else if (g.uiState === 'drive' || g.uiState === 'countdown') {
      this.openPause();
    } else if (g.uiState === 'pause') {
      this.resumeDrive();
    } else if (g.menuScreen !== 'home') {
      this.setScreen('home');
    } else if (g.runActive) {
      this.resumeDrive();
    }
  }

  // The music and the radio play through the game's AudioContext (see routeThroughGain), so it is
  // created on the first touch and resumed on later ones after iOS interrupts it in the background.
  setupAudioUnlock() {
    const g = this.game;
    g.sound.onContextReady = (ctx) => {
      g.menuMusic.attachToContext(ctx);
      g.radio.attachToContext(ctx, g.sound.muffle);
    };
    const unlock = () => g.sound.init();
    for (const type of ['pointerdown', 'touchend', 'keydown']) {
      window.addEventListener(type, unlock, { passive: true });
    }
  }

  // Every slider in Ayarlar → Ses Seviyeleri carries its sound group in data-volume (index.html);
  // moving it changes that group at once and saves it (SoundEngine.setVolume → localStorage).
  // Letting go plays a short sample of the group, where it has one.
  setupAudioSettings() {
    const g = this.game;
    const previews = {
      tire: () => g.sound.playTireChirp(120),
      wind: () => g.sound.playMakasWhoosh(1, false, 140, false),
      horn: () => {
        if (g.keys.horn) return; // the player is already on the horn
        g.sound.setHorn(true);
        clearTimeout(g.hornPreviewTimer);
        g.hornPreviewTimer = setTimeout(() => {
          if (!g.keys.horn) g.sound.setHorn(false);
        }, 220);
      },
      crash: () => g.sound.playCrash(),
      ui: () => g.sound.playSelektorClick(),
    };

    document.querySelectorAll('#sound-sliders-group [data-volume]').forEach((slider) => {
      const category = slider.dataset.volume;
      const valEl = document.getElementById(`val-${category}-volume`);

      const update = () => {
        const pct = parseInt(slider.value, 10) || 0;
        if (valEl) valEl.textContent = `${pct}%`;
        const val = pct / 100;
        g.sound.setVolume(category, val);
        if (category === 'master') {
          g.menuMusic?.setMasterVolume(val);
          g.radio.setMasterVolume(val);
        } else if (category === 'music') {
          g.menuMusic?.setVolume(val);
        } else if (category === 'radio') {
          g.radio.setVolume(val);
        }
      };

      slider.addEventListener('input', update);
      slider.addEventListener('change', () => {
        update();
        const preview = previews[category];
        if (preview && !g.sound.muted) {
          g.sound.init();
          preview();
        }
      });
    });

    this.syncAudioSliders();
  }

  syncAudioSliders() {
    const g = this.game;
    document.querySelectorAll('#sound-sliders-group [data-volume]').forEach((slider) => {
      const category = slider.dataset.volume;
      const current = g.sound.volumes[category] ?? 1.0;
      slider.value = Math.round(current * 100);
      const valEl = document.getElementById(`val-${category}-volume`);
      if (valEl) valEl.textContent = `${slider.value}%`;
    });

    document.getElementById('sound-sliders-group')?.classList.toggle('muted', g.sound.muted);
    const soundSwitch = document.getElementById('sound-switch');
    if (soundSwitch) soundSwitch.checked = !g.sound.muted;
  }

  openSettings() {
    this.game.settingsOpen = true;
    this.syncAudioSliders();
    this.showSettingsTab('prefs');
    document.getElementById('settings-sheet')?.classList.remove('hidden');
  }

  closeSettings() {
    this.game.settingsOpen = false;
    document.getElementById('settings-sheet')?.classList.add('hidden');
  }

  showSettingsTab(name) {
    document.querySelectorAll('[data-settings-tab]').forEach((tab) => {
      const on = tab.dataset.settingsTab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('[data-settings-page]').forEach((page) => {
      page.hidden = page.dataset.settingsPage !== name;
    });
  }

  showControlPicker(road) {
    this.game.pickerRoad = road;
    document.getElementById('control-picker')?.classList.remove('hidden');
  }

  closeControlPicker() {
    document.getElementById('control-picker')?.classList.add('hidden');
  }

  // First-drive picker: remember the choice and start the drive it was asked for
  pickControl(mode) {
    const g = this.game;
    g.input.setSteerMode(mode);
    this.closeControlPicker();
    g.startFromHome(g.pickerRoad ?? g.traffic.roadMode);
  }

  openDroneReplay() {
    const g = this.game;
    if (!g.replay || (g.uiState !== 'menu' && g.uiState !== 'pause')) return;
    const started = g.replay.startReplay(g.cockpit);
    if (!started) {
      g.hud.showMakasNotification('⚠️ HENÜZ KAYDEDİLMİŞ BİR MAKAS YOK', 0, 'normal');
      return;
    }

    // Hide menu & HUD overlays so the 3D Drone camera has a clean fullscreen view; closing it
    // goes back to where it was opened from
    g.replayReturn = g.uiState;
    g.menuMusic?.fadeOut(0.3);
    document.getElementById('menu-overlay')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    document.getElementById('hud-top')?.classList.add('hidden');
    document.getElementById('hud-mini-cluster')?.classList.add('hidden');
    document.getElementById('desktop-hints')?.classList.add('hidden');
    document.getElementById('touch-controls')?.classList.add('hidden');
    document.getElementById('drone-replay-overlay')?.classList.remove('hidden');
    g.showroom?.setActive(false);

    const clip = g.replay.currentClip;
    if (clip) {
      g.hud.setHudText('drone-clip-title', clip.title);
      g.hud.setHudText('drone-clip-subtitle', clip.subtitle);
    }
    g.hud.setHudText('drone-play-icon', '⏸');
    g.hud.setHudText('drone-play-label', 'Duraklat');
  }

  closeDroneReplay({ reopenMenu = true } = {}) {
    const g = this.game;
    if (!g.replay?.active) return;
    g.replay.stopReplay();
    g.updateCameraProjection();
    if (g.uiState !== 'menu') g.coveredRenderDue = true; // the drone's last view is still on the canvas

    document.getElementById('drone-replay-overlay')?.classList.add('hidden');
    document.getElementById('hud-top')?.classList.remove('hidden');
    document.getElementById('hud-mini-cluster')?.classList.remove('hidden');
    document.getElementById('desktop-hints')?.classList.remove('hidden');
    document.getElementById('touch-controls')?.classList.remove('hidden');

    if (reopenMenu && g.paused) {
      if (g.replayReturn === 'pause') {
        document.getElementById('pause-overlay')?.classList.remove('hidden');
      } else {
        document.getElementById('menu-overlay')?.classList.remove('hidden');
        g.showroom?.setActive(!g.portraitPhone?.matches);
        g.menuMusic?.fadeIn(0.7);
      }
      g.hud.syncDroneReplayButton();
    }
  }
}
