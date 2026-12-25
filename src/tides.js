// Marées près de Baie-Saint-Paul, lues au Service hydrographique du Canada (API IWLS publique, sans jeton).
// Hauteurs en mètres au-dessus du zéro des cartes, comme la station de la Ville au quai.
import { download } from './rivers.js';
import { WHARF_TIDE, outOfService, wharfReadings } from './wharf.js';

const API = 'https://api-iwls.dfo-mpo.gc.ca/api/v1/stations';
export const TIDE_STATIONS = [
  { id: 'cap-aux-corbeaux', name: 'Cap-aux-Corbeaux', code: '03060', api: '5cebf1de3d0f4a073c4bbaae', observed: false },
  { id: 'saint-joseph-de-la-rive', name: 'Saint-Joseph-de-la-Rive', code: '03057', api: '5cebf1de3d0f4a073c4bbaaa', observed: true },
];
const HOUR = 3600;
const EVERY = 15 * 60 * 1000;
const TIMEOUT = 20_000;
const LIMIT = 500_000;
const BEFORE = 25 * HOUR;
const AHEAD = 96 * HOUR; // lu d'avance : une longue panne de la source ne vide pas la vue
const SHOWN = 48 * HOUR;

const iso = (ts) => new Date(ts * 1000).toISOString().replace('.000', '');

export function tideUrl(station, series, now) {
  const to = series === 'wlo' ? now : now + AHEAD;
  const query = new URLSearchParams({ 'time-series-code': series, from: iso(now - BEFORE), to: iso(to) });
  if (series !== 'wlp-hilo') query.set('resolution', 'FIFTEEN_MINUTES');
  return `${API}/${station.api}/data?${query}`;
}

/** Réponse de l'API -> [[heure en s, hauteur en m], ...], dans l'ordre du temps. */
export function parseSeries(text, now) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('réponse inattendue');
  const points = rows.map((row) => [Date.parse(row?.eventDate) / 1000, row?.value])
    .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v) && Math.abs(v) < 20 && Math.abs(t - now) < 7 * 24 * HOUR)
    .sort((a, b) => a[0] - b[0]);
  if (!points.length) throw new Error('aucune valeur');
  return points;
}

/** L'API ne dit pas si l'extrême est une pleine ou une basse mer : la valeur voisine le dit. */
export function classify(points) {
  if (points.length < 2) return [];
  return points.map(([t, v], i) => ({ t, v, high: v > (points[i - 1] ?? points[i + 1])[1] }));
}

export function createTides(store, { fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  async function read(station, series) {
    const source = `tide-${station.id}-${series}`;
    try {
      const now = clock();
      const url = tideUrl(station, series, now);
      const body = await download(fetcher, url, { timeout: TIMEOUT, limit: LIMIT, type: 'application/json' });
      store.saveTide(source, parseSeries(body.toString('utf8'), now));
      store.sourceResult(source, now, null);
    } catch (error) {
      log.error(`Marées (${source}) :`, error.message);
      store.sourceResult(source, clock(), error.message);
    }
  }
  const refresh = () => Promise.allSettled(TIDE_STATIONS.flatMap((station) => [
    read(station, 'wlp'), read(station, 'wlp-hilo'), ...(station.observed ? [read(station, 'wlo')] : []),
  ]));

  let timer;
  let stopped = false;
  async function loop() {
    await refresh().catch((error) => log.error('Marées :', error));
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}

export function tidesView(store, now = Math.floor(Date.now() / 1000)) {
  const wharf = wharfReadings(store, now);
  const within = (points, to) => points.filter(([t]) => t >= now - BEFORE && t <= to);
  return {
    now,
    stations: TIDE_STATIONS.map(({ api, ...station }) => {
      const series = (name) => store.tide(`tide-${station.id}-${name}`);
      const failing = (name) => store.source(`tide-${station.id}-${name}`).failing;
      return {
        ...station,
        predicted: within(series('wlp'), now + SHOWN),
        extremes: classify(series('wlp-hilo')).filter(({ t }) => t >= now - BEFORE),
        measured: station.observed ? within(series('wlo'), now) : [],
        // Mesures de la Ville au quai, sans celles d'une sonde en panne.
        ...(station.id === WHARF_TIDE && wharf.length && !outOfService(wharf, now) ? {
          city: true, doubtful: wharf.at(-1).doubtful, measured: wharf.filter((r) => !r.doubtful).map(({ t, level }) => [t, level]),
        } : {}),
        failing: failing('wlp') || failing('wlp-hilo'),
        measureFailing: station.observed && failing('wlo'),
      };
    }),
  };
}
