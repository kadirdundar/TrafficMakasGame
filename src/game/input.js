import { STEER_MODES, STEER_MODE_KEY, nextCameraPreset } from './constants.js';

export class InputController {
  constructor(game) {
    this.game = game;
  }

  bindKeyboard() {
    const g = this.game;
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
        return;
      }
      if (g.startingDrive) {
        if (e.code === 'Escape') g.cancelDriveStart();
        return;
      }
      if (e.repeat) return;
      const code = e.code;

      if (g.replay?.active) {
        if (code === 'Escape') {
          g.menuUI.closeDroneReplay();
        } else if (code === 'Space') {
          e.preventDefault();
          const playing = g.replay.togglePlay();
          g.hud.setHudText('drone-play-icon', playing ? '⏸' : '▶');
          g.hud.setHudText('drone-play-label', playing ? 'Duraklat' : 'Oynat');
        } else if (code === 'KeyC') {
          const angle = g.replay.cycleAngle();
          g.hud.setHudText('drone-angle-label', angle.label);
        }
        return;
      }

      // Garage screen: ← / → walk to the car in the next bay
      if (g.uiState === 'menu' && g.menuScreen === 'garage' && (code === 'ArrowLeft' || code === 'ArrowRight')) {
        g.menuUI.stepCar(code === 'ArrowLeft' ? -1 : 1);
        return;
      }

      if (code === 'KeyW' || code === 'ArrowUp') g.keys.gas = true;
      if (code === 'KeyS' || code === 'ArrowDown') g.keys.brake = true;
      if (code === 'KeyA' || code === 'ArrowLeft') g.keys.left = true;
      if (code === 'KeyD' || code === 'ArrowRight') g.keys.right = true;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyX') g.keys.handbrake = true;
      if (code === 'KeyF' || code === 'Space') {
        this.setHighBeam(true);
      }
      if (code === 'KeyH') {
        g.keys.horn = true;
        g.sound.setHorn(true);
      }
      if (code === 'KeyV') {
        g.cockpit.toggleWipers();
        g.sound.playSelektorClick();
      }
      if (code === 'KeyL') {
        const info = g.cockpit.cycleAmbientColor();
        g.menuUI.syncAmbientUI(g.cockpit.ambientKey, info.css);
      }
      if (code === 'KeyT') {
        const preset = g.world.cycleWeather();
        g.menuUI.pickWeather(preset);
      }
      if (code === 'KeyC') {
        g.applyCameraPreset(nextCameraPreset(g.cameraPresetIndex));
      }
      if (code === 'KeyK') {
        g.menuUI.toggleRadio();
      }
      if (code === 'KeyN') {
        g.menuUI.nextRadioTrack();
      }
      if (code === 'KeyM') {
        g.menuUI.toggleSound();
      }
      if (code === 'KeyP') {
        g.hud.toggleFpsMeter();
      }
      if (code === 'Escape') {
        g.menuUI.handleEscape();
      }
    });

    window.addEventListener('keyup', (e) => {
      const code = e.code;
      if (code === 'KeyW' || code === 'ArrowUp') g.keys.gas = false;
      if (code === 'KeyS' || code === 'ArrowDown') g.keys.brake = false;
      if (code === 'KeyA' || code === 'ArrowLeft') g.keys.left = false;
      if (code === 'KeyD' || code === 'ArrowRight') g.keys.right = false;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyX') g.keys.handbrake = false;
      if (code === 'KeyF' || code === 'Space') {
        this.setHighBeam(false);
      }
      if (code === 'KeyH') {
        g.keys.horn = false;
        g.sound.setHorn(false);
      }
    });
  }

  setupTouchControls() {
    const g = this.game;

    // 1. Block iOS Safari pinch-to-zoom (gesturestart/gesturechange) and double-tap zoom
    const preventSafariZoom = (e) => {
      e.preventDefault();
    };
    document.addEventListener('gesturestart', preventSafariZoom, { passive: false });
    document.addEventListener('gesturechange', preventSafariZoom, { passive: false });
    document.addEventListener('gestureend', preventSafariZoom, { passive: false });
    document.addEventListener('dblclick', preventSafariZoom, { passive: false });

    // Allow scrolling, clicking and native slider interaction inside menus, settings sheets and modals
    const isInteractiveUI = (target) => {
      if (!target || !target.closest) return false;
      return Boolean(
        target.closest(
          '#menu-overlay, #settings-sheet, #first-drive-sheet, .sheet-overlay, .sheet-panel, .menu-modal, .pause-card, .picker-card, .game-dialog, input, select, textarea, button, label'
        )
      );
    };

    document.addEventListener('contextmenu', (e) => {
      if (!isInteractiveUI(e.target)) {
        e.preventDefault();
      }
    });

    // Block multi-finger pinch zoom and rapid double-tap zoom across the entire document
    let lastTouchEndTime = 0;
    document.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length > 1 && !isInteractiveUI(e.target)) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        // Multi-touch pinch-zoom is blocked everywhere
        if (e.touches.length > 1 || (e.scale !== undefined && e.scale !== 1)) {
          e.preventDefault();
          return;
        }
        // Allow smooth native scrolling & slider interaction inside menus, settings sheet, and modals
        if (isInteractiveUI(e.target)) {
          return;
        }
        // In gameplay canvas, prevent pull-to-refresh and unwanted viewport rubber-banding
        e.preventDefault();
      },
      { passive: false }
    );
    document.addEventListener(
      'touchend',
      (e) => {
        const now = performance.now();
        if (now - lastTouchEndTime <= 350 && !isInteractiveUI(e.target)) {
          e.preventDefault();
        }
        lastTouchEndTime = now;
      },
      { passive: false }
    );

    // 2. Pedals & Aux Hold Buttons (Multi-touch safe + Safari zoom proof)
    const bindHoldButton = (id, onDown, onUp) => {
      const el = document.getElementById(id);
      if (!el) return;
      let activePid = null;

      const start = (e) => {
        e.preventDefault();
        g.sound.init();
        activePid = e.pointerId;
        try {
          el.setPointerCapture(e.pointerId);
        } catch (_) {}
        el.classList.add('active');
        onDown();
      };
      const end = (e) => {
        if (activePid !== null && e.pointerId !== undefined && e.pointerId !== activePid) return;
        e.preventDefault();
        activePid = null;
        el.classList.remove('active');
        onUp();
      };

      el.addEventListener('pointerdown', start);
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('lostpointercapture', end);
      // Prevent Safari native double-tap / pinch gestures directly on game buttons
      el.addEventListener('touchstart', preventSafariZoom, { passive: false });
      el.addEventListener('touchmove', preventSafariZoom, { passive: false });
      el.addEventListener('touchend', preventSafariZoom, { passive: false });
    };

    this.bindAnalogGasPedal(preventSafariZoom);
    bindHoldButton(
      'touch-brake',
      () => { g.keys.brake = true; },
      () => { g.keys.brake = false; }
    );
    bindHoldButton(
      'touch-left-btn',
      () => { g.keys.left = true; },
      () => { g.keys.left = false; }
    );
    bindHoldButton(
      'touch-right-btn',
      () => { g.keys.right = true; },
      () => { g.keys.right = false; }
    );
    bindHoldButton(
      'touch-selektor',
      () => { this.setHighBeam(true); },
      () => { this.setHighBeam(false); }
    );
    bindHoldButton(
      'touch-horn',
      () => {
        g.keys.horn = true;
        g.sound.setHorn(true);
      },
      () => {
        g.keys.horn = false;
        g.sound.setHorn(false);
      }
    );

    // 3. Floating thumb steering pad on the cockpit canvas (anywhere not covered by a button)
    // The anchor is wherever the thumb lands, so touching down never jerks the car; a short
    // horizontal swipe gives full lock, and dragging past full lock drags the anchor along so
    // swinging back counter-steers immediately (works in landscape with the left thumb).
    const cockpitCanvas = document.getElementById('cockpit-canvas');
    if (cockpitCanvas) {
      let activePointerId = null;
      let anchorX = 0;
      const padIndicator = document.createElement('div');
      padIndicator.className = 'steer-pad hidden';
      padIndicator.innerHTML = '<div class="steer-pad-knob"></div>';
      document.body.appendChild(padIndicator);
      const padKnob = padIndicator.firstElementChild;

      // Thumb travel for full lock: ~11% of the screen width, 70-120 px
      const fullLockPx = () => Math.max(70, Math.min(120, window.innerWidth * 0.11));

      // Prevent Safari from treating steering drag + pedal hold as a two-finger pinch zoom
      cockpitCanvas.addEventListener('touchstart', preventSafariZoom, { passive: false });
      cockpitCanvas.addEventListener('touchmove', preventSafariZoom, { passive: false });
      cockpitCanvas.addEventListener('touchend', preventSafariZoom, { passive: false });

      const updateSteerFromPointer = (clientX) => {
        const range = fullLockPx();
        if (clientX - anchorX > range) anchorX = clientX - range;
        if (clientX - anchorX < -range) anchorX = clientX + range;
        const value = (clientX - anchorX) / range;
        g.touchSteerValue = Math.max(-1, Math.min(1, value));
        padIndicator.style.left = `${anchorX}px`;
        padKnob.style.transform = `translateX(${g.touchSteerValue * (range / 2)}px)`;
      };

      cockpitCanvas.addEventListener('pointerdown', (e) => {
        if (g.paused || activePointerId !== null) return;
        e.preventDefault();
        g.sound.init();
        activePointerId = e.pointerId;
        anchorX = e.clientX;
        try {
          cockpitCanvas.setPointerCapture(e.pointerId);
        } catch (_) {}
        padIndicator.style.top = `${e.clientY}px`;
        padIndicator.style.setProperty('--pad-w', `${fullLockPx()}px`);
        padIndicator.classList.toggle('hidden', e.pointerType === 'mouse');
        updateSteerFromPointer(e.clientX);
      });

      cockpitCanvas.addEventListener('pointermove', (e) => {
        if (e.pointerId !== activePointerId) return;
        e.preventDefault();
        updateSteerFromPointer(e.clientX);
      });

      const releaseWheel = (e) => {
        if (e.pointerId !== activePointerId) return;
        activePointerId = null;
        g.touchSteerValue = 0;
        padIndicator.classList.add('hidden');
      };

      cockpitCanvas.addEventListener('pointerup', releaseWheel);
      cockpitCanvas.addEventListener('pointercancel', releaseWheel);
      cockpitCanvas.addEventListener('lostpointercapture', releaseWheel);
    }

    // 4. DeviceOrientation (Tilt / Gyroscope) Support for Mobile
    window.addEventListener('deviceorientation', (e) => {
      if (g.steerMode !== 'tilt' || g.paused) return;
      // In landscape the steering tilt is beta, whose sign flips between the two landscape
      // orientations (device top on the left at 90°, on the right at 270° / -90°)
      const angle = screen.orientation?.angle ?? window.orientation ?? 0;
      const isLandscape = window.innerWidth > window.innerHeight;
      const landscapeSign = angle === 270 || angle === -90 ? -1 : 1;
      const rawTilt = isLandscape ? (e.beta || 0) * landscapeSign : (e.gamma || 0);
      g.touchSteerValue = Math.max(-1, Math.min(1, rawTilt / 26));
    });
  }

  // App mode: installable to the home screen (fullscreen + landscape via the manifest),
  // fullscreen + landscape lock in the browser where allowed, and a paused game while the
  // phone is held upright (the rotate screen covers it then)
  setupAppMode() {
    const g = this.game;

    // Installability needs a service worker; ours caches nothing (see public/sw.js)
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
    }

    // Going to the background (a call, a notification, the app switcher) pauses the drive, and
    // saves the coins (otherwise written a few seconds after they are earned) and records at once
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        g.profile.flush();
        g.scoring.saveRecords();
        g.menuUI.openPause();
        g.menuMusic?.pause();
      } else if (g.uiState === 'menu') {
        g.sound.init();
        g.menuMusic?.play();
      }
    });
    window.addEventListener('pagehide', () => {
      g.menuMusic?.pause();
      g.profile.flush();
      g.scoring.saveRecords();
    });

    const portrait = window.matchMedia('(orientation: portrait) and (pointer: coarse)');
    g.portraitPhone = portrait;
    portrait.addEventListener('change', () => {
      if (portrait.matches) g.menuUI.openPause();
      // The rotate screen covers the garage: no need to draw it meanwhile
      g.showroom?.setActive(g.uiState === 'menu' && !portrait.matches && !g.replay?.active);
    });

    // Where the browser can lock the orientation (Android Chrome), one tap on the rotate
    // screen switches straight to landscape fullscreen
    const rotateBtn = document.getElementById('btn-rotate-landscape');
    if (document.documentElement.requestFullscreen && screen.orientation?.lock) {
      rotateBtn?.classList.remove('hidden');
    }
    rotateBtn?.addEventListener('click', () => this.enterAppFullscreen());
  }

  isInstalledApp() {
    return (
      window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  // Browsers allow fullscreen and orientation lock only from a tap, so this runs from the
  // start / room buttons. iPhone Safari supports neither; there the home-screen app is the way.
  enterAppFullscreen() {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const lockLandscape = () => screen.orientation?.lock?.('landscape').catch(() => {});
    const el = document.documentElement;
    if (this.isInstalledApp() || document.fullscreenElement || !el.requestFullscreen) {
      lockLandscape();
      return;
    }
    el.requestFullscreen({ navigationUI: 'hide' }).then(lockLandscape).catch(() => {});
  }

  // Unified Analog Drive Pedal: push upwards for throttle, pull downwards for brake.
  // Allows seamless acceleration and braking without ever lifting the finger.
  bindAnalogGasPedal(preventSafariZoom) {
    const g = this.game;
    const el = document.getElementById('touch-gas');
    if (!el) return;
    const label = el.querySelector('.pedal-label');
    let activePid = null;
    let rect = null; // measured once per touch: reading it on every move forces a layout

    const setLevel = (clientY) => {
      const H = rect.height;
      // Center neutral zone (middle 48% height)
      const centerY = rect.top + H * 0.48;
      const deadzone = H * 0.08;

      if (clientY < centerY - deadzone) {
        // Pushing UP: GAZ (0.15 to 1.0)
        const upDistance = (centerY - deadzone) - clientY;
        const maxUp = (centerY - deadzone) - rect.top;
        const norm = Math.min(1.0, upDistance / Math.max(1, maxUp));
        const gas = Math.max(0.15, Math.min(1.0, 0.15 + norm * 0.85));

        g.touchThrottle = gas;
        g.touchBrake = 0;

        el.classList.add('gas-active');
        el.classList.remove('brake-active');
        el.style.setProperty('--gas-level', gas.toFixed(2));
        el.style.setProperty('--brake-level', '0');
        if (label) label.textContent = `%${Math.round(gas * 100)}`;
      } else if (clientY > centerY + deadzone) {
        // Pulling DOWN: FREN (0.35 to 1.0)
        const downDistance = clientY - (centerY + deadzone);
        const maxDown = rect.bottom - (centerY + deadzone);
        const norm = Math.min(1.0, downDistance / Math.max(1, maxDown));
        const brake = Math.max(0.35, Math.min(1.0, 0.35 + norm * 0.65));

        g.touchThrottle = 0;
        g.touchBrake = brake;

        el.classList.add('brake-active');
        el.classList.remove('gas-active');
        el.style.setProperty('--gas-level', '0');
        el.style.setProperty('--brake-level', brake.toFixed(2));
        if (label) label.textContent = `FREN %${Math.round(brake * 100)}`;
      } else {
        // Neutral deadzone: Coasting (Süzülme)
        g.touchThrottle = 0;
        g.touchBrake = 0;
        el.classList.remove('gas-active', 'brake-active');
        el.style.setProperty('--gas-level', '0');
        el.style.setProperty('--brake-level', '0');
        if (label) label.textContent = 'BOŞTA';
      }
    };

    const end = (e) => {
      if (activePid === null || e.pointerId !== activePid) return;
      e.preventDefault();
      activePid = null;
      g.touchThrottle = 0;
      g.touchBrake = 0;
      el.classList.remove('active', 'gas-active', 'brake-active');
      el.style.setProperty('--gas-level', '0');
      el.style.setProperty('--brake-level', '0');
      if (label) label.textContent = 'GAZ / FREN';
    };

    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      g.sound.init();
      activePid = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
      el.classList.add('active');
      rect = el.getBoundingClientRect();
      setLevel(e.clientY);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePid) return;
      e.preventDefault();
      setLevel(e.clientY);
    });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    // Prevent Safari native double-tap / pinch gestures on the pedal
    el.addEventListener('touchstart', preventSafariZoom, { passive: false });
    el.addEventListener('touchmove', preventSafariZoom, { passive: false });
    el.addEventListener('touchend', preventSafariZoom, { passive: false });
  }

  // Ayarlar / first-drive picker: one button per steering mode
  buildSteerOptions(container, onPick) {
    if (!container) return;
    container.replaceChildren(
      ...STEER_MODES.map((mode) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'steer-option';
        btn.dataset.steermode = mode.id;
        btn.setAttribute('aria-pressed', 'false');
        const icon = document.createElement('span');
        icon.className = 'steer-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = mode.icon;
        const title = document.createElement('strong');
        title.textContent = mode.title;
        const desc = document.createElement('small');
        desc.textContent = mode.desc;
        btn.append(icon, title, desc);
        if (mode.badge) {
          const badge = document.createElement('em');
          badge.className = 'steer-badge';
          badge.textContent = mode.badge;
          btn.append(badge);
        }
        btn.addEventListener('click', () => onPick(mode.id));
        return btn;
      })
    );
  }

  setSteerMode(mode, { remember = true } = {}) {
    const g = this.game;
    if (!STEER_MODES.some((m) => m.id === mode)) return;
    g.steerMode = mode;
    g.touchSteerValue = 0;
    if (remember) {
      g.steerModeChosen = true;
      try {
        localStorage.setItem(STEER_MODE_KEY, mode);
      } catch (_) {}
      this.requestTiltPermission();
    }
    document.querySelectorAll('.steer-option[data-steermode]').forEach((btn) => {
      const on = btn.dataset.steermode === mode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    this.updateSteerModeUI();
  }

  // iOS only delivers orientation events after an explicit permission prompt, which must be
  // triggered from a user gesture (picking tilt, or the tap that starts or resumes the drive)
  requestTiltPermission() {
    if (this.game.steerMode === 'tilt' && typeof window.DeviceOrientationEvent?.requestPermission === 'function') {
      window.DeviceOrientationEvent.requestPermission().catch(() => {});
    }
  }

  isTouch() {
    return window.matchMedia('(pointer: coarse)').matches;
  }

  updateSteerModeUI() {
    const btnZone = document.getElementById('button-steer-zone');
    if (this.game.steerMode === 'buttons') {
      btnZone?.classList.remove('hidden');
    } else {
      btnZone?.classList.add('hidden');
    }
  }

  setHighBeam(active) {
    const g = this.game;
    if (active && !g.keys.highBeam) {
      g.sound.playSelektorClick();
      g.traffic.notifyHighBeamFlash(g.playerX, 0);
      g.multiplayer.notifyLocalSelektor(g.playerX);
    }
    g.keys.highBeam = active;
    const ind = document.getElementById('ind-highbeam');
    if (ind) ind.classList.toggle('active', active);
  }

  // Keys and pedals held when the drive stops would otherwise still be held when it goes on
  releaseInputs() {
    const g = this.game;
    for (const key of Object.keys(g.keys)) g.keys[key] = false;
    g.sound.setHorn(false);
    g.touchThrottle = 0;
    g.touchBrake = 0;
  }
}
