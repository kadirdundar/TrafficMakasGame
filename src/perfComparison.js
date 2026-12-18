// Keep small snapshots per configuration, in this browser only.
const KEY = 'otoban_perf_history_v1';
const LIMIT = 12;

function settingsKey(r) {
  return JSON.stringify([r.v, r.os, r.gpu, r.app, r.screen, r.viewport, r.car, r.road, r.weather,
    r.density, r.trafficQuality, r.camera, r.cockpit, r.power, r.steer, r.online,
    r.graphics, r.adaptive, ...(r.adaptive ? [] : [r.pixelRatio.start, r.pixelRatio.min, r.pixelRatio.end]), r.mirror.passes > 0]);
}

function snapshot(r) {
  return {
    key: settingsKey(r), graphics: r.graphics, startMax: r.hitches.startMax, at: r.at, threeRevision: r.threeRevision, zones: Object.fromEntries(
      Object.entries(r.zones).map(([name, zone]) => [name, zone.sec])),
    world: r.timings?.cpuMs.world?.avg, main: r.timings?.cpuMs.main?.avg,
    gpuMain: r.timings?.gpuMs.main?.avg, gpuMirror: r.timings?.gpuMs.mirror?.avg,
    mirrorCpu: r.timings?.cpuMs.mirror?.avg, readback: r.timings?.cpuMs.readback?.avg,
    visible: r.inView.avg, avg: r.fps.avg, low: r.fps.low1, p95: r.frameMs.p95,
    hitches: r.hitches.over50, draws: r.draws.avg, tris: r.tris.avg,
  };
}

function similar(a, b) {
  const zones = new Set([...Object.keys(a.zones), ...Object.keys(b.zones)]);
  let difference = 0;
  for (const zone of zones) difference += Math.abs((a.zones[zone] || 0) - (b.zones[zone] || 0));
  // Each second shifted between zones counts twice.
  return difference <= 20 && Math.abs(a.visible - b.visible) <= 2;
}

export function compareRun(result, storage) {
  if (result.settingsChanged) return { message: 'Ölçüm sırasında ayarlar değişti. Bu sürüş kaydedilmedi.' };
  const current = snapshot(result);
  let history = [];
  try {
    storage ??= window.localStorage;
    const saved = JSON.parse(storage.getItem(KEY));
    if (Array.isArray(saved)) history = saved.filter(r => r?.zones && typeof r.key === 'string'
      && Number.isFinite(Date.parse(r.at)) && [r.visible, r.avg, r.low, r.p95, r.hitches, r.draws, r.tris,
        ...Object.values(r.zones)].every(Number.isFinite)).slice(0, LIMIT);
  } catch { /* Recover on write from invalid or unavailable storage. */ }

  const matches = history.filter(r => r.key === current.key);
  const other = result.graphics === 'classic' ? 'coast' : 'classic';
  const otherKey = settingsKey({ ...result, graphics: other });
  const paired = result.compareGraphics && !result.adaptive &&
    history.find(r => r.key === otherKey && r.graphics === other && similar(current, r));
  const previous = paired || matches.find(r => similar(current, r));
  let saved = true;
  try {
    storage.setItem(KEY, JSON.stringify([current, ...history].slice(0, LIMIT)));
  } catch { saved = false; }

  if (!previous) {
    if (!saved) return { message: 'Bu tarayıcıda ölçüm geçmişi kaydedilemedi.' };
    return { message: matches.length
      ? 'Rota veya görünür araç sayısı farklı. Yeni ölçüm kaydedildi.'
      : 'Bu ayarlar için ilk ölçüm kaydedildi.' };
  }

  const metrics = [
    ['avg', 'Ortalama FPS'], ['low', 'En kötü %1 FPS'], ['p95', 'Kare p95 (ms)'],
    ['hitches', 'Takılma >50 ms'], ['draws', 'Çizim / kare'], ['tris', 'Üçgen / kare'],
  ];
  if (Number.isFinite(current.startMax) && Number.isFinite(previous.startMax)) {
    metrics.push(['startMax', 'Başlangıç maks (ms)']);
  }
  for (const metric of [
    ['world', 'Çevre CPU'], ['main', 'Ana CPU'], ['gpuMain', 'Ana GPU'],
    ['mirrorCpu', 'Ayna CPU'], ['gpuMirror', 'Ayna GPU'], ['readback', '2D piksel okuma'],
  ]) {
    const [key, label] = metric;
    if (Number.isFinite(current[key]) && Number.isFinite(previous[key])) metrics.push([key, label + ' ort (ms)']);
  }
  const rows = metrics.map(([key, label]) => {
    const diff = Math.round((current[key] - previous[key]) * 100) / 100;
    const delta = diff.toLocaleString('tr-TR', { signDisplay: 'exceptZero' });
    return [label, previous[key].toLocaleString('tr-TR') + ' → ' + current[key].toLocaleString('tr-TR') + ' (' + delta + ')'];
  });
  const when = new Date(previous.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
  const revision = value => value ? 'r' + value : 'sürüm bilinmiyor';
  return {
    message: (paired ? (other === 'classic' ? 'Klasik → Detaylı' : 'Detaylı → Klasik') : 'Benzer sürüş') + ' (' + when + ') · ' + revision(previous.threeRevision) + ' → ' +
      revision(current.threeRevision) + (saved ? '' : ' · Kaydedilemedi'),
    rows, previousGraphics: previous.graphics, previousAt: previous.at, previousThreeRevision: previous.threeRevision ?? null,
  };
}
