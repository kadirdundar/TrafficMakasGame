// Each cabin owns its snapshots. Only a completed paint advances the reference
// values, so slow changes accumulate even when individual steps are tiny.
const REPAINT_MS = 80;
const RADIO_PROGRESS_MS = 250;

function changed(screen, state, speedoMax, accent, now, minute) {
  const prev = screen.painted;
  if (!prev || prev.accent !== accent) return true;
  const kind = screen.refresh;
  if (!kind) return true; // Unknown custom painters may animate independently.
  if (kind !== 'cluster') {
    const active = !!state.radio?.active;
    if (active !== prev.radio || (active && state.radio.title !== prev.title)) return true;
    if (kind === 'center') {
      return Math.round(state.speedKmh) !== Math.round(prev.speed) || minute !== prev.minute ||
        (active && now - prev.time >= RADIO_PROGRESS_MS);
    }
  }
  // Subpixel needle jitter must never hide a digit or a redline colour change.
  return state.gear !== prev.gear || state.highBeam !== prev.highBeam ||
    state.redline !== prev.redline || speedoMax !== prev.speedoMax ||
    Math.floor(state.odometerKm) !== prev.km ||
    Math.round(state.speedKmh) !== Math.round(prev.speed) ||
    Math.abs(state.speedKmh - prev.speed) >= 0.01 || Math.abs(state.rpm - prev.rpm) >= 1 ||
    (state.rpm > state.redline - 250) !== (prev.rpm > prev.redline - 250);
}

export function updateScreens(screens, paint, state, speedoMax, accent, now) {
  if (!paint || !state) return;
  let clusterDrawn = false;
  for (const screen of screens) {
    const prev = screen.painted;
    if (prev && now - prev.time < REPAINT_MS) continue;
    const center = screen.refresh === 'center';
    const minute = center ? Math.floor(Date.now() / 60000) : 0;
    if (!changed(screen, state, speedoMax, accent, now, minute)) continue;
    // Fill both screens on first use. Later, spread coincident uploads across
    // frames, deferring the center at most once even at very low frame rates.
    if (center && prev && clusterDrawn && !screen.deferred) {
      screen.deferred = true;
      continue;
    }
    screen.deferred = false;
    const { canvas, ctx, logical, name } = screen;
    const scale = canvas.width / logical[0];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paint(name, ctx, logical[0], logical[1], state);
    screen.texture.needsUpdate = true;
    if (name === 'cluster') clusterDrawn = true;

    const saved = screen.painted ??= {};
    saved.time = now;
    saved.speed = state.speedKmh;
    saved.rpm = state.rpm;
    saved.gear = state.gear;
    saved.highBeam = state.highBeam;
    saved.km = Math.floor(state.odometerKm);
    saved.redline = state.redline;
    saved.speedoMax = speedoMax;
    saved.accent = accent;
    saved.radio = !!state.radio?.active;
    saved.title = state.radio?.title;
    saved.minute = minute;
  }
}
