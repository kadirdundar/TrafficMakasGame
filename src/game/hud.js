import * as THREE from 'three';
import { MATCH_TARGET_POINTS, SLOT_STYLES } from '../multiplayer.js';
import { MATCH_WIN_COINS } from '../progression/config.js';
import {
  MAX_HITS,
  REPAIR_KM,
  SPEED_LINES_FROM,
  SPEED_LINES_SPAN,
  SPEED_VIGNETTE_FROM,
  SPEED_VIGNETTE_MAX,
  SPEED_VIGNETTE_SPAN,
  formatPlayTime,
} from './constants.js';

export class HudController {
  constructor(game) {
    this.game = game;
    this.hudEls = {};
    this.hudCache = {};
    this.mpRows = new Map();
    this.fpsMeter = null;
    this.speedLinesLevel = -1;
    this.speedVignetteLevel = -1;
    this.driftMeterShown = false;
    this.damageHudKey = '';
  }

  // Writes to the DOM only when a value actually changed: the HUD is refreshed every frame,
  // and redundant textContent/style writes still force style recalculation
  setHudText(id, value) {
    const el = this.hudEls[id] ?? (this.hudEls[id] = document.getElementById(id));
    if (el && this.hudCache[id] !== value) {
      this.hudCache[id] = value;
      el.textContent = value;
    }
  }

  setHudStyle(id, prop, value) {
    const el = this.hudEls[id] ?? (this.hudEls[id] = document.getElementById(id));
    const key = `${id}.${prop}`;
    if (el && this.hudCache[key] !== value) {
      this.hudCache[key] = value;
      el.style[prop] = value;
    }
  }

  updateHUD() {
    const g = this.game;
    this.setHudText('hud-score', Math.floor(g.score).toLocaleString('tr-TR'));
    if (g.chaseView) {
      // No dashboard in sight: speed and gear on the screen instead
      this.setHudText('chase-speed', String(Math.round(g.speedKmh)));
      this.setHudText('chase-gear', `D${g.gear}`);
    }
    this.setHudText('hud-best', Math.floor(g.bestScore).toLocaleString('tr-TR'));

    // Sürüş / Oyun Süresi Sayacı (MM:SS)
    const playTimeStr = formatPlayTime(g.playTimeSec);
    this.setHudText('hud-play-time', playTimeStr);
    const timeCard = this.hudEls['time-card'] ?? (this.hudEls['time-card'] = document.getElementById('time-card'));
    if (timeCard && this.hudCache.timeTooltip !== playTimeStr) {
      this.hudCache.timeTooltip = playTimeStr;
      timeCard.title = `Başlangıç: ${g.startTimeStr || '--:--'} • Sürüş Süresi: ${playTimeStr}`;
    }

    this.setHudText('hud-combo', `${g.combo.toFixed(1)}x`);
    this.setHudStyle(
      'hud-combo-bar',
      'width',
      `${Math.round(Math.max(0, Math.min(100, g.comboTimer * 100)))}%`
    );
    const hot = g.combo >= 4.0;
    if (this.hudCache.comboHot !== hot) {
      this.hudCache.comboHot = hot;
      document.getElementById('combo-card')?.classList.toggle('hot', hot);
    }

    this.setHudText('mini-speed', String(Math.round(g.speedKmh)));
    this.setHudText('mini-gear', `D${g.gear}`);

    if (g.newVersion) this.setHudText('hud-coins', `+${g.runCoins.toLocaleString('tr-TR')}`);

    const distStr = (g.tripDistanceKm || 0).toFixed(2);
    this.setHudText('hud-distance', distStr);
    this.setHudText('mini-distance', distStr);

    this.updateMultiplayerHud();
  }

  // One row per friend in the room (name in their slot colour, gap, speed/combo/score).
  // Rows are created/removed as players come and go; text is only rewritten when it changes.
  updateMultiplayerHud() {
    const g = this.game;
    const list = document.getElementById('mp-peer-list');
    if (!list) return;
    const players = g.multiplayer.connected ? g.multiplayer.getRemotePlayers() : [];
    const ids = new Set(players.map((p) => p.id));
    const match = g.multiplayer.connected ? g.multiplayer.match : null;
    this.setHudText(
      'mp-match-line',
      match
        ? `TUR ${match.round} • SEN ${g.multiplayer.pointsOf(g.multiplayer.localId)} PUAN • İLK ${MATCH_TARGET_POINTS} KAZANIR`
        : ''
    );

    for (const [id, row] of this.mpRows) {
      if (!ids.has(id)) {
        row.el.remove();
        this.mpRows.delete(id);
      }
    }

    for (const peer of players) {
      let row = this.mpRows.get(peer.id);
      if (!row) {
        const el = document.createElement('div');
        el.className = 'mp-peer-row';
        el.style.setProperty('--tag', SLOT_STYLES[peer.slot % SLOT_STYLES.length].tag);
        const name = document.createElement('span');
        name.className = 'mp-peer-name';
        const pts = document.createElement('span');
        pts.className = 'mp-peer-pts';
        const dist = document.createElement('span');
        dist.className = 'mp-peer-dist';
        const stats = document.createElement('span');
        stats.className = 'mp-peer-stats';
        el.append(name, pts, dist, stats);
        list.appendChild(el);
        row = { el, name, pts, dist, stats, text: {} };
        this.mpRows.set(peer.id, row);
      }

      const distM = Math.round(Math.abs(peer.relZ));
      const texts = {
        name: peer.name.toUpperCase(),
        pts: `★${g.multiplayer.pointsOf(peer.id)}`,
        dist: peer.burning ? '🔥 YANDI' : distM <= 4 ? '🔥 YAN YANA' : peer.relZ < 0 ? `▲ ${distM}m` : `▼ ${distM}m`,
        stats: `${Math.round(peer.speedKmh)} KM/S • ${peer.combo.toFixed(1)}x • ${Math.floor(peer.score).toLocaleString('tr-TR')} P`,
      };
      for (const key of ['name', 'pts', 'dist', 'stats']) {
        if (row.text[key] !== texts[key]) {
          row.text[key] = texts[key];
          row[key].textContent = texts[key];
        }
      }
    }
  }

  triggerScreenFlash(className) {
    const vig = document.getElementById('screen-vignette');
    if (!vig) return;
    vig.classList.remove('crash-flash');
    void vig.offsetWidth;
    vig.classList.add(className);
    setTimeout(() => {
      vig.classList.remove(className);
    }, 320);
  }

  showMakasNotification(title, points, style = 'normal') {
    const feed = document.getElementById('makas-feed');
    if (!feed) return;

    const LIFETIME_MS = 1600;
    const pts = Math.round(points);
    const scheduleExit = (el) => {
      clearTimeout(el._exitTimer);
      el._exitTimer = setTimeout(() => {
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 260);
      }, LIFETIME_MS);
    };

    // Same event back-to-back (e.g. a chain of MAKAS!) → merge into the newest chip
    // instead of stacking a new one: bump a ×N counter and sum the points.
    const key = title.replace(/\s*\(.*?\)/g, '');
    const newest = feed.firstElementChild;
    if (newest && !newest.classList.contains('leaving') && newest.dataset.key === key) {
      newest._count += 1;
      newest._pts += pts;
      newest.querySelector('.makas-title').textContent = title;
      newest.querySelector('.makas-count').textContent = `×${newest._count}`;
      newest.querySelector('.makas-pts').textContent = newest._pts > 0 ? `+${newest._pts}` : '';
      newest.classList.remove('bump');
      void newest.offsetWidth;
      newest.classList.add('bump');
      scheduleExit(newest);
      return;
    }

    const item = document.createElement('div');
    item.className = `makas-popup ${style}`;
    item.dataset.key = key;
    item._count = 1;
    item._pts = pts;

    // textContent (not innerHTML): titles can contain the remote peer's name
    const titleEl = document.createElement('span');
    titleEl.className = 'makas-title';
    titleEl.textContent = title;
    const countEl = document.createElement('span');
    countEl.className = 'makas-count';
    const ptsEl = document.createElement('span');
    ptsEl.className = 'makas-pts';
    ptsEl.textContent = pts > 0 ? `+${pts}` : '';
    item.append(titleEl, countEl, ptsEl);

    // Newest on top, older chips fade/shrink via CSS
    feed.prepend(item);
    while (feed.children.length > 3) {
      feed.lastElementChild.remove();
    }
    scheduleExit(item);
  }

  // Streaks at the screen edges above SPEED_LINES_FROM; the CSS animates them, this only sets
  // their strength (in 5 % steps, so the style is written a few times per speed change)
  updateSpeedLines() {
    const g = this.game;
    const t = THREE.MathUtils.clamp((g.speedKmh - SPEED_LINES_FROM) / SPEED_LINES_SPAN, 0, 1);
    const level = Math.round(t * 20) / 20;
    if (level === this.speedLinesLevel) return;
    this.speedLinesLevel = level;
    const el = document.getElementById('speed-lines');
    if (!el) return;
    el.style.opacity = String(level * 0.6);
    el.classList.toggle('on', level > 0);
  }

  // How dark the corners of the screen are for the current speed: a CSS layer, written in 5 %
  // steps like the speed lines
  updateSpeedVignette() {
    const g = this.game;
    const t = THREE.MathUtils.clamp((g.speedKmh - SPEED_VIGNETTE_FROM) / SPEED_VIGNETTE_SPAN, 0, 1);
    const level = g.reducedMotion ? 0 : Math.round(t * t * (3 - 2 * t) * 20) / 20;
    if (level === this.speedVignetteLevel) return;
    this.speedVignetteLevel = level;
    const el = document.getElementById('speed-vignette');
    if (el) el.style.opacity = String(level * SPEED_VIGNETTE_MAX);
  }

  // The points of the drift in progress, on screen while it lasts
  updateDriftMeter() {
    const g = this.game;
    const el = this.hudEls['drift-meter'] ?? (this.hudEls['drift-meter'] = document.getElementById('drift-meter'));
    if (!el) return;
    const shown = g.driftPoints >= 10;
    if (shown !== this.driftMeterShown) {
      this.driftMeterShown = shown;
      el.classList.toggle('on', shown);
    }
    if (shown) this.setHudText('drift-points', Math.floor(g.driftPoints).toLocaleString('tr-TR'));
  }

  // One pip per hit the car can take; the next one to come back fills up as the car is driven
  // clean. Written only when something visible changes.
  updateDamageHUD() {
    const g = this.game;
    const fill = g.damage > 0 && !g.burning ? Math.floor((g.repairKm / REPAIR_KM) * 20) / 20 : 0;
    const key = `${g.damage}|${fill}`;
    if (key === this.damageHudKey) return;
    this.damageHudKey = key;
    const card = document.getElementById('hud-damage-card');
    if (!card) return;
    const left = MAX_HITS - g.damage;
    card.classList.toggle('critical', left === 1);
    card.classList.toggle('dead', left <= 0);
    card.querySelectorAll('.damage-pips i').forEach((pip, i) => {
      const lost = i >= left;
      pip.classList.toggle('lost', lost);
      pip.style.setProperty('--fill', lost && i === left ? String(fill) : '0');
    });
  }

  // Online: the round (or the whole match) is over; the host starts the next one by itself
  showRoundResult(info) {
    const g = this.game;
    const banner = document.getElementById('round-banner');
    if (!banner) return;
    const matchOver = info.phase === 'over';
    const { winner, loser } = info;
    let title;
    let sub;
    if (!winner) {
      title = 'BERABERE — PUAN YOK';
      sub = 'İkiniz de yandınız 🔥';
    } else {
      const winnerName = winner.isMe ? 'SEN' : winner.name.toUpperCase();
      title = matchOver
        ? `🏆 ${winner.isMe ? 'MAÇI KAZANDIN!' : `${winnerName} MAÇI KAZANDI`}`
        : `${winner.isMe ? 'PUANI KAZANDIN' : `${winnerName} PUANI KAZANDI`} +1`;
      if (info.reason === 'crash') {
        sub = loser?.isMe ? 'Araban 3. darbede yandı 🔥' : `${loser?.name ?? 'Rakip'} 3. darbede yandı 🔥`;
      } else {
        sub = winner.isMe ? `Rakibine ${info.gapM} m fark attın 🚀` : `${winner.name} ${info.gapM} m fark attı 🚀`;
      }
    }
    this.setHudText('round-banner-kicker', matchOver ? `MAÇ BİTTİ • ${info.target} PUAN` : `TUR ${info.round} BİTTİ`);
    this.setHudText('round-banner-title', title);
    if (matchOver && winner?.isMe && g.newVersion) {
      g.runCoins += MATCH_WIN_COINS;
      g.profile.earn(MATCH_WIN_COINS);
      sub = `${sub} • +${MATCH_WIN_COINS} PARA`;
    }
    this.setHudText('round-banner-sub', matchOver ? `${sub} — yeni maç birazdan başlıyor` : sub);

    const list = document.getElementById('round-banner-scores');
    list.replaceChildren(
      ...info.standings.map((s) => {
        const row = document.createElement('span');
        row.className = 'round-score';
        row.style.setProperty('--tag', s.tag);
        const name = document.createElement('b');
        name.textContent = s.isMe ? 'SEN' : s.name.toUpperCase();
        const pts = document.createElement('i');
        pts.textContent = String(s.points);
        row.append(name, pts);
        return row;
      })
    );
    banner.classList.toggle('win', Boolean(winner?.isMe));
    banner.classList.toggle('over', matchOver);
    banner.classList.remove('hidden');
    if (winner?.isMe) g.sound.playMakasWhoosh(4, true, 200, true);
  }

  hideRoundBanner() {
    document.getElementById('round-banner')?.classList.add('hidden');
  }

  syncDroneReplayButton() {
    const g = this.game;
    if (!g.replay) return;
    const hasClip = g.hasStartedDriving && g.replay.hasPlayableClip();
    document.querySelectorAll('.js-drone-replay').forEach((btn) => btn.classList.toggle('hidden', !hasClip));
    const meta = hasClip ? g.replay.getActiveClipMeta() : null;
    if (meta) {
      document.querySelectorAll('.js-drone-sub').forEach((el) => {
        el.textContent = `${meta.title} • ${meta.subtitle}`;
      });
    }
  }

  updateDroneReplayHUD(info) {
    this.setHudText('drone-stat-speed', `${info.speedKmh} KM/S`);
    this.setHudText('drone-stat-combo', `${info.combo.toFixed(1)}x`);
    this.setHudText('drone-time-cur', `${info.playTime.toFixed(1).padStart(4, '0')}s`);
    this.setHudText('drone-time-dur', `${info.duration.toFixed(1).padStart(4, '0')}s`);

    const scrubber = document.getElementById('drone-scrubber');
    if (scrubber && document.activeElement !== scrubber) {
      scrubber.value = String(Math.round((info.playTime / Math.max(0.1, info.duration)) * 1000));
    }

    const banner = document.getElementById('drone-event-banner');
    if (banner) {
      if (info.eventText) {
        banner.textContent = info.eventText;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }
  }

  syncDroneVideoStatus({ recording, completed, error }) {
    const btn = document.getElementById('btn-drone-download');
    const dot = document.getElementById('drone-rec-dot');
    if (btn) btn.classList.toggle('recording', Boolean(recording));
    if (dot) dot.classList.toggle('recording', Boolean(recording));

    if (recording) {
      this.setHudText('drone-download-icon', '⏹');
      this.setHudText('drone-download-label', 'Kaydediliyor… (Bitir & İndir)');
      this.setHudText('drone-rec-label', '🔴 VİDEO KAYDEDİLİYOR (10 SN)…');
    } else {
      this.setHudText('drone-download-icon', '⬇️');
      this.setHudText('drone-download-label', 'Videoyu İndir (10 sn)');
      this.setHudText(
        'drone-rec-label',
        completed ? '✅ VİDEO İNDİRİLDİ • DRONE REPLAY' : error ? `⚠️ ${error}` : 'DRONE REPLAY • 1080P 60FPS'
      );
    }
  }

  // Small on-screen FPS / render scale / draw-call readout (P key, or ?fps in the URL)
  toggleFpsMeter() {
    if (this.fpsMeter) {
      this.fpsMeter.remove();
      this.fpsMeter = null;
      return;
    }
    this.fpsMeter = document.createElement('div');
    this.fpsMeter.className = 'fps-meter';
    this.fpsMeter.textContent = '… FPS';
    document.body.appendChild(this.fpsMeter);
  }

  updateFpsMeter(text) {
    if (this.fpsMeter) this.fpsMeter.textContent = text;
  }
}
