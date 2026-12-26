// Pluie et neige des prochains jours selon quatre modèles mondiaux, lus chez Open-Meteo (CC-BY 4.0) pour tous les visiteurs.
// Un seul modèle peut se tromper de beaucoup : l'app montre l'écart entre eux. Tout reste en mémoire.
import { download } from './rivers.js';

// Canada, Europe, États-Unis, Allemagne
export const MODELS = ['gem_global', 'ecmwf_ifs025', 'gfs_global', 'icon_global'];
const ENOUGH = 3; // modèles complets pour montrer un écart
const HOUR = 3600;
const DAY = 24 * HOUR;
const EVERY = 30 * 60_000;
const LIFE = 12 * HOUR; // sans lecture réussie, les quantités deviennent inconnues
export const MODELS_URL = `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
  latitude: '47.44', longitude: '-70.51', hourly: 'rain,snowfall', models: MODELS.join(), timezone: 'GMT', timeformat: 'unixtime', past_days: '1', forecast_days: '9',
})}`;

/** Par journée de 12 h UTC à 12 h UTC, comme dayWindow : { « amounts fin » : { rain: [bas, haut] en mm, snow: [bas, haut] en cm } ou null }. */
export function parseModels(text) {
  const { hourly, hourly_units: units } = JSON.parse(text);
  const { time } = hourly;
  if (!Array.isArray(time) || !time.length || !time.every(Number.isFinite)) throw new Error('réponse inattendue');
  const at = new Map(time.map((t, i) => [t, i]));
  const totals = (name, unit, hours) => MODELS.map((model) => {
    const key = `${name}_${model}`;
    if (units[key] !== unit) throw new Error('unité inattendue');
    const values = hours.map((t) => hourly[key][at.get(t)]);
    // Une heure absente ne compte pas pour zéro.
    return values.every((v) => Number.isFinite(v) && v >= 0) ? values.reduce((a, b) => a + b, 0) : null;
  }).filter((total) => total !== null);
  const range = (list) => [Math.min(...list), Math.max(...list)].map((v) => Math.round(v * 10) / 10);
  const days = {};
  for (let from = Math.ceil((time[0] - 12 * HOUR) / DAY) * DAY + 12 * HOUR; from + DAY <= time.at(-1); from += DAY) {
    const hours = Array.from({ length: 24 }, (_, i) => from + (i + 1) * HOUR); // chaque valeur couvre l'heure qui finit
    const [rain, snow] = [totals('rain', 'mm', hours), totals('snowfall', 'cm', hours)];
    days[`amounts ${from + DAY}`] = Math.min(rain.length, snow.length) >= ENOUGH ? { rain: range(rain), snow: range(snow) } : null;
  }
  return days;
}

export function createModels({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let shown = null; // { at, days }
  async function refresh() {
    try {
      const body = await download(fetcher, MODELS_URL, { timeout: 30_000, limit: 500_000, type: 'application/json' });
      shown = { at: clock(), days: parseModels(body.toString('utf8')) };
    } catch (error) { log.error('Modèles :', error.message); }
  }
  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, shown ? EVERY : EVERY / 10);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view: () => (shown && clock() - shown.at < LIFE ? shown.days : null),
  };
}
