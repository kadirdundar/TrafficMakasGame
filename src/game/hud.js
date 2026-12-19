import { MATCH_WIN_COINS } from '../progression/config.js';
import {
  MAX_HITS,
  REPAIR_KM,
  formatPlayTime,
} from './constants.js';

const pointsFormat = new Intl.NumberFormat('tr-TR');

export class HudController {
  constructor(game) {
    this.game = game;
    this.hudEls = {};
    this.hudCache = {};
    this.numbers = {};
    this.fpsMeter = null;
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

  setPoints(id, value, prefix = '') {
    if (this.numbers[id] === value) return;
    this.numbers[id] = value;
    this.setHudText(id, prefix + pointsFormat.format(value));
  }

  updateHUD() {
    const g = this.game;
    this.setPoints('hud-score', Math.floor(g.score));

    const speed = Math.round(g.speedKmh);
    if (speed !== this.lastSpeed || g.gear !== this.lastGear || g.chaseView !== this.lastChase) {
      this.lastSpeed = speed;
      this.lastGear = g.gear;
      this.lastChase = g.chaseView;
      const gear = `D${g.gear}`;
      this.setHudText('mini-speed', String(speed));
      this.setHudText('mini-gear', gear);
      if (g.chaseView) {
        this.setHudText('chase-speed', String(speed));
        this.setHudText('chase-gear', gear);
      }
    }

    const second = Math.floor(g.playTimeSec || 0);
    if (second !== this.lastSecond || g.startTimeStr !== this.lastStart) {
      this.lastSecond = second;
      this.lastStart = g.startTimeStr;
      const playTimeStr = formatPlayTime(second);
      this.setHudText('hud-play-time', playTimeStr);
      const timeCard = this.hudEls['time-card'] ??= document.getElementById('time-card');
      if (timeCard) timeCard.title = `Başlangıç: ${g.startTimeStr || '--:--'} • Sürüş Süresi: ${playTimeStr}`;
    }

    this.setHudText('hud-combo', `${g.combo.toFixed(1)}x`);
    const hot = g.combo >= 4.0;
    if (this.hudCache.comboHot !== hot) {
      this.hudCache.comboHot = hot;
      document.getElementById('combo-card')?.classList.toggle('hot', hot);
    }

    const distStr = (g.tripDistanceKm || 0).toFixed(2);
    this.setHudText('hud-distance', distStr);
    this.setHudText('mini-distance', distStr);
  }

  triggerScreenFlash(className) {
    const vig = document.getElementById('screen-vignette');
    if (!vig) return;
    clearTimeout(this.flashTimer);
    vig.classList.add(className);
    this.flashTimer = setTimeout(() => {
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
      if (newest._title.textContent !== title) newest._title.textContent = title;
      newest._counter.textContent = `×${newest._count}`;
      newest._points.textContent = newest._pts > 0 ? `+${newest._pts}` : '';
      // Alternate equivalent animations without forcing a layout read.
      newest.classList.toggle('bump-alt');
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
    item._title = titleEl;
    item._counter = countEl;
    item._points = ptsEl;
    item.append(titleEl, countEl, ptsEl);

    // Newest on top, older chips fade/shrink via CSS
    feed.prepend(item);
    while (feed.children.length > 3) {
      clearTimeout(feed.lastElementChild._exitTimer);
      feed.lastElementChild.remove();
    }
    scheduleExit(item);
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
