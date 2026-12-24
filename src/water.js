// Eau du fleuve : courant prévu devant Cap-aux-Corbeaux et température mesurée à Saint-François.
// La température prévue vient d'Environnement Canada, que ce serveur ne peut pas joindre : le navigateur la lit (public/current.js).
import { POINT } from '../public/current.js';
import { download } from './rivers.js';

const HOUR = 3600;
const EVERY = 15 * 60 * 1000;
const TIMEOUT = 30_000;
const LIMIT = 500_000;
const BEFORE = 6 * HOUR;
const AHEAD = 48 * HOUR;
const iso = (ts) => new Date(ts * 1000).toISOString().replace('.000', '');

/** Modèle STLE200 de Pêches et Océans Canada, publié par l'Observatoire global du Saint-Laurent (OGSL), en m/s. */
export function currentUrl() {
  const at = `[0:1:last][(${POINT[0]})][(${POINT[1]})]`;
  return `https://erddap.ogsl.ca/erddap/griddap/mpoStle200Nautilo.csv?${encodeURIComponent(`x_velocity${at},y_velocity${at}`)}`;
}

/** Mesure du Service hydrographique du Canada, station 03100, une valeur par minute. */
export const measureUrl = (now) => `https://api-iwls.dfo-mpo.gc.ca/api/v1/stations/5cebf1de3d0f4a073c4bbad5/data?${
  new URLSearchParams({ 'time-series-code': 'wt2', from: iso(now - 3 * HOUR), to: iso(now) })}`;

const near = (t, now) => Number.isFinite(t) && Math.abs(t - now) < 7 * 24 * HOUR;
const some = (points) => { if (!points.length) throw new Error('aucune valeur'); return points; };

/** CSV d'ERDDAP -> [[heure en s, vers l'est, vers le nord], ...] en m/s. Une autre unité est refusée. */
export function parseCurrent(text, now) {
  const [names, units, ...rows] = text.trim().split('\n').map((line) => line.trim().split(','));
  if (names.join() !== 'time,latitude,longitude,x_velocity,y_velocity' || units?.slice(3).join() !== 'm s-1,m s-1') throw new Error('réponse inattendue');
  return some(rows.filter((row) => row.length === 5 && row[3] && row[4])
    .map(([time, , , x, y]) => [Date.parse(time) / 1000, Number(x), Number(y)])
    .filter(([t, x, y]) => near(t, now) && Math.hypot(x, y) < 10)
    .sort((a, b) => a[0] - b[0]));
}

/** Dernière mesure : [[heure en s, °C]]. */
export function parseMeasure(text, now) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('réponse inattendue');
  return some(rows.map((row) => [Date.parse(row?.eventDate) / 1000, row?.value])
    .filter(([t, v]) => near(t, now) && Number.isFinite(v) && v > -3 && v < 35)
    .sort((a, b) => a[0] - b[0])).slice(-1);
}

const SOURCES = [
  ['water-current', currentUrl, parseCurrent, 'text/csv'],
  ['water-measure', measureUrl, parseMeasure, 'application/json'],
];

export function createWater(store, { fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  async function read([source, url, parse, type]) {
    try {
      const now = clock();
      const body = await download(fetcher, url(now), { timeout: TIMEOUT, limit: LIMIT, type });
      store.saveTide(source, parse(body.toString('utf8'), now));
      store.sourceResult(source, now, null);
    } catch (error) {
      log.error(`Eau (${source}) :`, error.message);
      store.sourceResult(source, clock(), error.message);
    }
  }
  const refresh = () => Promise.allSettled(SOURCES.map(read));

  let timer;
  let stopped = false;
  async function loop() {
    await refresh().catch((error) => log.error('Eau :', error));
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}

export function waterView(store, now = Math.floor(Date.now() / 1000)) {
  const { failing: currentFailing } = store.source('water-current');
  const { failing: measureFailing } = store.source('water-measure');
  return {
    now,
    current: { points: store.tide('water-current').filter(([t]) => t >= now - BEFORE && t <= now + AHEAD), failing: currentFailing },
    measured: { point: store.tide('water-measure')[0] ?? null, failing: measureFailing },
  };
}
