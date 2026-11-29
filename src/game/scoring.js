import * as THREE from 'three';
import { COINS_PER_KM, COINS_PER_POINT } from '../progression/config.js';
import { missionText } from '../progression/daily.js';
import { TRAFFIC_MASS } from '../progression/drivetrain.js';
import { TRACK_LAP_LENGTH } from '../world.js';
import {
  BURN_BEFORE_RESULT_SEC,
  DRIFT_MIN_PAYOUT,
  DRIFT_POINTS,
  DRIFT_SCORE_ANGLE,
  DRIFT_SPIN_ANGLE,
  HIT_GRACE_SEC,
  MAX_HITS,
  REPAIR_KM,
  formatLapTime,
} from './constants.js';

export class ScoringSystem {
  constructor(game) {
    this.game = game;
  }

  // A higher score is a record of the whole game and of the road it was driven on. Kept in
  // memory while driving; saveRecords() writes them (at events, pauses and the end of a drive).
  noteScore({ save = false } = {}) {
    const g = this.game;
    g.daily.best('score', g.score);
    g.daily.best('combo', g.combo);
    if (g.score > g.bestScore) g.bestScore = Math.floor(g.score);
    const mode = g.traffic.roadMode;
    if (mode in g.modeBest && g.score > g.modeBest[mode]) g.modeBest[mode] = Math.floor(g.score);
    if (save) this.saveRecords();
  }

  saveRecords() {
    const g = this.game;
    try {
      localStorage.setItem('otoban_makas_best', String(Math.floor(g.bestScore)));
      for (const [mode, best] of Object.entries(g.modeBest)) {
        localStorage.setItem(`otoban_best_${mode}`, String(Math.floor(best)));
      }
    } catch (_) {}
  }

  // New version: a drive pays coins for the points scored (penalties take none back) and the
  // distance covered. Whole coins go straight into the profile, which saves them shortly after.
  earnCoins(distanceKm) {
    const g = this.game;
    g.daily.add('km', distanceKm);
    const gained = g.score - g.coinScoreMark;
    g.coinScoreMark = g.score;
    if (!g.newVersion) return;
    g.coinCarry += Math.max(0, gained) * COINS_PER_POINT + distanceKm * COINS_PER_KM;
    if (g.coinCarry >= 1) {
      const whole = Math.floor(g.coinCarry);
      g.coinCarry -= whole;
      g.runCoins += whole;
      g.profile.earn(whole);
    }
  }

  // A daily mission done in the drive: its coins (already in the profile) count towards this
  // drive's coins on the HUD, and a chip says so
  onMissionDone(mission, bonus) {
    const g = this.game;
    g.runCoins += mission.reward + bonus;
    g.hud.showMakasNotification(`✅ GÖREV: ${missionText(mission)} · +${mission.reward.toLocaleString('tr-TR')} PARA`, 0, 'gold');
    if (bonus > 0) {
      setTimeout(() => g.hud.showMakasNotification(`🏆 TÜM GÖREVLER BİTTİ · +${bonus.toLocaleString('tr-TR')} PARA`, 0, 'gold'), 1200);
    }
  }

  // Two-way road: one trip into the oncoming lane. Every car overtaken on it is a "sollama"; getting
  // back into our lane with an oncoming car close ahead scores a last-moment return.
  updateOvertakeRun() {
    const g = this.game;
    if (g.traffic.roadMode !== 'twoway') return;
    if (g.playerX < -0.2) {
      g.overtakeRun ??= { passed: 0 };
      return;
    }
    if (!g.overtakeRun || g.playerX < 0.9) return;
    const run = g.overtakeRun;
    g.overtakeRun = null;
    const gap = g.traffic.nearestOncomingAheadM();
    if (run.passed > 0 && gap < 45) {
      const pts = 600 * (1 + (45 - gap) / 45) * g.combo;
      g.score += pts;
      g.combo = Math.min(10.0, g.combo + 1.0);
      g.comboTimer = 1.0;
      g.sound.playMakasWhoosh(g.combo, true, g.speedKmh, true);
      g.hud.showMakasNotification(`⚡ SON ANDA DÖNÜŞ (${Math.round(gap)} M)`, pts, 'gold');
    }
  }

  updateTrackProgression() {
    const g = this.game;
    if (g.traffic.roadMode !== 'track') return;

    const lapLen = TRACK_LAP_LENGTH;
    const trackDistM = g.world?.worldDistM || 0;
    const currentLapNumber = Math.max(1, Math.floor(trackDistM / lapLen) + 1);

    // Lap Completion
    if (currentLapNumber > g.currentLap) {
      const lapTimeSec = (performance.now() - g.lapStartTime) / 1000;
      g.lastLapTime = lapTimeSec;
      g.lapStartTime = performance.now();
      const completedLap = g.currentLap;
      g.currentLap = currentLapNumber;
      g.daily.add('laps', 1);
      const timeStr = formatLapTime(lapTimeSec);

      let isNewRecord = false;
      if (!g.bestLapTime || lapTimeSec < g.bestLapTime) {
        g.bestLapTime = lapTimeSec;
        try {
          localStorage.setItem('otoban_track_best_lap', String(lapTimeSec));
        } catch (_) {}
        isNewRecord = true;
      }

      if (isNewRecord) {
        g.hud.showMakasNotification(`⚡ YENİ PİST REKORU: ${timeStr}`, 1500, 'double');
        g.sound.playMakasWhoosh(5, true, g.speedKmh, true);
      } else {
        g.hud.showMakasNotification(`🏁 TUR ${completedLap} TAMAMLANDI: ${timeStr}`, 800, 'combo');
        g.sound.playMakasWhoosh(2, false, g.speedKmh, false);
      }
    }

    // Turn notifications & apex scoring (including Turn 8's 4 distinct apexes!)
    const turnInfo = g.world.getTrackSectionAt?.(trackDistM);
    let hudTurnText = 'İSTANBUL PARK';
    if (turnInfo) {
      const isT8 = turnInfo.sec.code === 'T8';
      const t8ApexIdx = isT8 ? Math.min(4, Math.floor((turnInfo.t / turnInfo.sec.len) * 4) + 1) : 1;
      hudTurnText = isT8 ? `8. Viraj • Diabolica (Apeks ${t8ApexIdx}/4)` : turnInfo.sec.name;

      if (turnInfo.sec.code !== g.lastAnnouncedTurn && turnInfo.sec.deltaC !== 0) {
        g.lastAnnouncedTurn = turnInfo.sec.code;
        g.hud.showMakasNotification(`🏁 ${turnInfo.sec.name.toUpperCase()}`, 0, 'normal');
      }

      // Apex Speed Reward: high speed cornering through the apex
      const isTurning = Math.abs(turnInfo.sec.deltaC) > 25;
      const apexKey = isT8 ? `T8_A${t8ApexIdx}` : turnInfo.sec.code;
      const subProgress = isT8
        ? ((turnInfo.t / turnInfo.sec.len) * 4) % 1
        : turnInfo.t / turnInfo.sec.len;
      const nearApex = subProgress > 0.32 && subProgress < 0.78;

      if (isTurning && nearApex && g.speedKmh >= 130 && Math.abs(g.lateralG) >= 0.42) {
        if (g.lastApexTurn !== apexKey) {
          g.lastApexTurn = apexKey;
          const pts = Math.round((isT8 ? 420 : 350) * g.combo);
          g.score += pts;
          g.combo = Math.min(10.0, g.combo + 0.5);
          g.comboTimer = 1.0;
          this.noteScore();
          g.coach.notifyScore();
          const apexLabel = isT8 ? `🏎️ 8. VİRAJ APEKS ${t8ApexIdx}/4 (+${pts})` : `🏎️ MÜKEMMEL APEX (+${pts})`;
          g.hud.showMakasNotification(apexLabel, pts, 'combo');
          g.sound.playTireChirp(g.speedKmh);
        }
      }
    }

    // Update HUD Track Card
    const lapTimeSec = Math.max(0, (performance.now() - g.lapStartTime) / 1000);
    g.hud.setHudText('hud-track-turn', hudTurnText);
    g.hud.setHudText('hud-lap-badge', `TUR ${g.currentLap}`);
    g.hud.setHudText('hud-lap-time', formatLapTime(lapTimeSec));
    g.hud.setHudText(
      'hud-lap-best',
      g.bestLapTime > 0 ? `EN İYİ: ${formatLapTime(g.bestLapTime)}` : 'EN İYİ: --:--'
    );
  }

  handleTwoWayPass({ kind, speedKmh, lateralGap, oncomingGapM }) {
    const g = this.game;
    const speedFactor = speedKmh / 100;
    let basePts;
    let label;
    let style = 'normal';
    if (kind === 'sollama') {
      // The closer the next oncoming car, the riskier (and better) the overtake
      const risk = Number.isFinite(oncomingGapM) ? Math.max(0, Math.min(1, (120 - oncomingGapM) / 120)) : 0;
      basePts = 300 * speedFactor * (1 + 2 * risk);
      g.combo = Math.min(10.0, g.combo + 0.5 + risk);
      if (g.overtakeRun) g.overtakeRun.passed += 1;
      g.daily.add('sollama', 1);
      const count = g.overtakeRun?.passed ?? 1;
      label = risk > 0.6 ? '⚡ KIL PAYI SOLLAMA!' : count > 1 ? `SOLLAMA ×${count}` : 'SOLLAMA!';
      if (risk > 0.6) style = 'gold';
    } else {
      // Brushed past an oncoming car
      const closeness = Math.max(1, (1.2 - lateralGap) * 2.5);
      basePts = 350 * closeness * speedFactor;
      g.combo = Math.min(10.0, g.combo + 1.0);
      label = `😱 KARŞIDAN SIYIRDIN (${Math.round(lateralGap * 100)} CM)`;
      g.daily.add('makas', 1);
      style = 'gold';
    }
    g.comboTimer = 1.0;
    const totalPts = basePts * g.combo;
    g.score += totalPts;
    this.noteScore({ save: true });
    g.coach.notifyScore();
    g.shakeIntensity = Math.min(0.45, g.shakeIntensity + 0.18);
    g.cockpit.triggerMakasCockpitPulse();
    g.sound.playMakasWhoosh(g.combo, style === 'gold', speedKmh, true);
    g.hud.showMakasNotification(label, totalPts, style);
    g.replay?.notifyHighlightEvent({
      kind,
      lateralGap,
      speedKmh,
      isRazorClose: style === 'gold',
      combo: g.combo,
    });
  }

  handleMakas(data) {
    const g = this.game;
    if (g.burning) return;
    if (data.kind) {
      this.handleTwoWayPass(data);
      return;
    }
    const { lateralGap, speedKmh, isRazorClose, isDoubleMakas } = data;
    g.daily.add('makas', 1);
    if (isRazorClose || isDoubleMakas) g.daily.add('razor', 1);
    // Increase combo multiplier (up to 10.0x)
    const comboStep = isDoubleMakas ? 1.5 : isRazorClose ? 1.0 : 0.5;
    g.combo = Math.min(10.0, g.combo + comboStep);
    g.comboTimer = 1.0;

    // Base score scales with speed & closeness
    const closenessFactor = Math.max(1, (1.8 - lateralGap) * 1.6);
    const speedFactor = speedKmh / 100;
    let basePts = 250 * closenessFactor * speedFactor;

    let label = 'MAKAS!';
    let style = 'normal';

    if (isDoubleMakas) {
      basePts *= 2.4;
      label = '🔥 ÇİFT MAKAS (İĞNE DELİĞİ)!';
      style = 'gold';
    } else if (isRazorClose) {
      basePts *= 1.5;
      label = `⚡ KUSURSUZ MAKAS (${Math.round(lateralGap * 100)} CM)`;
      style = 'gold';
    }

    const totalPts = basePts * g.combo;
    g.score += totalPts;
    this.noteScore({ save: true });
    g.coach.notifyScore();

    g.shakeIntensity = Math.min(0.45, g.shakeIntensity + (isDoubleMakas ? 0.32 : 0.16));
    g.cockpit.triggerMakasCockpitPulse();
    g.sound.playMakasWhoosh(g.combo, isDoubleMakas, speedKmh, isRazorClose);
    g.hud.showMakasNotification(label, totalPts, style);
    g.replay?.notifyHighlightEvent({
      lateralGap,
      speedKmh,
      isRazorClose,
      isDoubleMakas,
      combo: g.combo,
    });
  }

  // Drift points on the track: while the car travels at an angle to where it points (the slide
  // itself is the driving model's, src/trackDynamics.js) points run up; they are paid when the
  // slide ends and lost in a spin, off the track or in a crash.
  updateDriftScore(dt, isOffTrack) {
    const g = this.game;
    const angle = Math.abs(g.trackCar.slip);
    const speed = g.speedKmh;
    if (isOffTrack || g.burning || angle > DRIFT_SPIN_ANGLE) {
      if (angle > DRIFT_SPIN_ANGLE && g.driftPoints > 0) g.hud.showMakasNotification('🌀 SPİN ATTIN', 0, 'danger');
      g.driftPoints = 0;
    } else if (angle > DRIFT_SCORE_ANGLE && speed > 50) {
      g.driftPoints += angle * speed * DRIFT_POINTS * dt;
      g.driftIdleSec = 0;
    } else if (g.driftPoints > 0) {
      g.driftIdleSec += dt;
      if (g.driftIdleSec > 0.6) {
        if (g.driftPoints >= DRIFT_MIN_PAYOUT) {
          g.score += g.driftPoints;
          this.noteScore();
          g.hud.showMakasNotification('🔥 DRIFT', g.driftPoints, 'combo');
        }
        g.driftPoints = 0;
      }
    }
    g.hud.updateDriftMeter();
  }

  // `car` is the traffic car that was hit (none for a barrier): the knock then depends on where
  // it landed and on how heavy the two cars are.
  handleCollision(message = '💥 KAZA YAPTIN!', headOn = false, car = null) {
    const g = this.game;
    if (g.burning || g.graceSec > 0) return;
    g.damage = Math.min(MAX_HITS, g.damage + (headOn ? 2 : 1));
    g.graceSec = HIT_GRACE_SEC;
    g.repairKm = 0;
    g.combo = 1.0;
    g.comboTimer = 0;
    g.pitchVel -= 0.25;
    // Speed left after the knock: with a car, the two meet at their common speed (a truck
    // barely notices, a small car is carried along) and bounce a little apart again
    let speedKept = headOn ? 0.35 : 0.6;
    if (car) {
      const mass = g.chassis.mass;
      const otherMass = TRAFFIC_MASS[car.spec.type] ?? 1500;
      const blow = Math.min(1.8, (2 * otherMass) / (mass + otherMass)) * (headOn ? 1.5 : 1);
      // 0 for a square hit, 1 for one that only just clipped a corner
      const offset = g.playerX - car.x;
      const side = Math.sign(offset) || (Math.random() < 0.5 ? -1 : 1);
      const glancing = Math.min(1, Math.abs(offset) / (car.spec.width / 2 + 0.86));
      // Thrown aside, away from the other car, the nose and body with it, and the wheel is
      // knocked out of the driver's hands for a moment
      g.knockVel = side * (1.1 + 3.0 * glancing) * blow;
      g.headingAngle += side * 0.045 * glancing * blow;
      g.rollVel -= side * 0.4 * blow;
      g.steerLossSec = Math.min(0.7, (0.22 + 0.33 * glancing) * blow);
      const otherSpeed = car.dir * (car.preHitSpeedKmh ?? car.speedKmh);
      const common = (mass * g.speedKmh + otherMass * otherSpeed) / (mass + otherMass);
      const after = common + (g.speedKmh - common) * 0.25;
      speedKept = THREE.MathUtils.clamp(after / Math.max(1, g.speedKmh), 0.15, 0.9);
    } else {
      g.rollVel += (Math.random() - 0.5) * 0.6;
    }
    g.sound.playCrash();
    g.sound.muffleHit(headOn || g.damage >= MAX_HITS);
    g.hud.triggerScreenFlash('crash-flash');

    if (g.damage >= MAX_HITS) {
      g.burning = { t: 0 };
      g.speedKmh *= speedKept * 0.8;
      g.shakeIntensity = 1.0;
      g.sound.playIgnition();
      g.carFire.ignite();
      document.getElementById('screen-vignette')?.classList.add('burning');
      g.hud.showMakasNotification(`${message} 🔥 YANDIN!`, 0, 'danger');
      this.saveRecords();
    } else {
      g.speedKmh *= speedKept;
      g.shakeIntensity = 0.8;
      const left = MAX_HITS - g.damage;
      g.hud.showMakasNotification(
        left === 1 ? `${message} ⚠️ SON CAN! BİR DAHA ÇARPARSAN YANARSIN` : `${message} • ${left} CAN KALDI`,
        0,
        'danger'
      );
    }
    this.updateDamageVisuals();
  }

  // Driving into the cones of road works or into a broken-down car: a crash, and the car is put
  // back beside the cone line (the knock carries it on towards the open lanes)
  updateClosureHit() {
    const g = this.game;
    const hit = g.roadClosures.playerHit(g.playerX, g.speedKmh);
    if (!hit) return;
    g.playerX = hit.edgeX;
    g.lateralVel = 0;
    g.knockVel = -hit.side * 2.2;
    g.headingAngle *= 0.3;
    g.shakeIntensity = Math.max(g.shakeIntensity, 0.5);
    this.handleCollision(hit.message, hit.severe);
  }

  // Clean driving mends one hit per REPAIR_KM; the shield after a knock runs down
  updateRepair(dt, distanceKm) {
    const g = this.game;
    g.graceSec = Math.max(0, g.graceSec - dt);
    if (g.burning || g.damage === 0) return;
    g.repairKm += distanceKm;
    if (g.repairKm >= REPAIR_KM) {
      g.repairKm = 0;
      g.damage -= 1;
      g.hud.showMakasNotification('🔧 ARAÇ TOPARLANDI • +1 CAN', 0, 'gold');
      this.updateDamageVisuals();
    } else {
      g.hud.updateDamageHUD();
    }
  }

  resetDamage() {
    const g = this.game;
    g.burning = null;
    g.damage = 0;
    g.graceSec = 0;
    g.repairKm = 0;
    g.carFire.reset();
    document.getElementById('screen-vignette')?.classList.remove('burning');
    this.updateDamageVisuals();
  }

  updateDamageVisuals() {
    this.game.hud.updateDamageHUD();
  }

  // The burning car rolls to a stop; alone, the result card follows
  updateBurning(dt) {
    const g = this.game;
    g.carFire.update(dt);
    if (!g.burning) return;
    g.burning.t += dt;
    g.speedKmh = Math.max(0, g.speedKmh - 70 * dt);
    if (!g.multiplayer.connected && g.burning.t >= BURN_BEFORE_RESULT_SEC && g.uiState === 'drive') {
      g.menuUI.openGameOver();
    }
  }
}
