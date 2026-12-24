// Grilles du courant prévu (modèle STLE200 de Pêches et Océans Canada), lues à l'Observatoire global du Saint-Laurent pour tous les visiteurs.
// Tout reste en mémoire, compressé.
import { gzipSync } from 'node:zlib';
import { DRY, FLOW_BOX, FLOW_BYTES, FLOW_COLS, FLOW_ROWS, FLOW_UNIT } from '../public/flow.js';
import { download } from './rivers.js';

const DATASET = 'https://erddap.ogsl.ca/erddap/griddap/mpoStle200Nautilo';
export const FLOW_TIMES_URL = `${DATASET}.csv?time`;
const HOUR = 3600;
const EVERY = 10 * 60_000;
const TIMEOUT = 60_000;
const CELLS = FLOW_COLS * FLOW_ROWS;
const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');

/** Une case sur deux, du nord-ouest au sud-est. */
export function flowUrl(t) {
  const at = `[(${iso(t)})][(48.5):2:(46.3)][(-72.56):2:(-69.03)]`;
  return `${DATASET}.dods?${encodeURIComponent(`x_velocity${at},y_velocity${at}`)}`;
}

export function parseFlowTimes(text) {
  const [name, unit, ...rows] = text.trim().split('\n').map((line) => line.trim());
  const times = rows.map((row) => Date.parse(row) / 1000);
  if (name !== 'time' || unit !== 'UTC' || !times.length || times.length > 200 || !times.every(Number.isFinite)) throw new Error('aucune heure de courant');
  return times;
}

/** Réponse OPeNDAP -> grille de flow.js. Chaque tableau : sa taille deux fois, puis des nombres gros-boutistes. */
export function packFlow(body, t) {
  const start = body.indexOf('\nData:\n') + 7;
  // 2 fois : vitesses, heure, latitudes, longitudes
  if (start < 7 || body.length - start !== 2 * (4 * 8 + CELLS * 4 + 8 + FLOW_ROWS * 8 + FLOW_COLS * 8)) throw new Error('grille inattendue');
  let from = start;
  const next = (count, size) => {
    if (body.readUInt32BE(from) !== count) throw new Error('grille inattendue');
    const at = from + 8;
    from = at + count * size;
    return (i) => (size === 4 ? body.readFloatBE(at + i * 4) : body.readDoubleBE(at + i * 8));
  };
  const read = () => {
    const [values, time, lats, lons] = [next(CELLS, 4), next(1, 8), next(FLOW_ROWS, 8), next(FLOW_COLS, 8)];
    const [west, , , north] = FLOW_BOX;
    if (time(0) !== t || Math.abs(lats(0) - north) > 0.004 || Math.abs(lons(0) - west) > 0.004) throw new Error('grille d’une autre heure ou d’un autre endroit');
    return values;
  };
  const [east, north] = [read(), read()];
  const grid = new Int8Array(FLOW_BYTES);
  let water = 0;
  for (let i = 0; i < CELLS; i++) {
    const [x, y] = [east(i), north(i)];
    if (Number.isNaN(x) || Number.isNaN(y)) { grid[i * 2] = DRY; continue; }
    if (!(Math.hypot(x, y) < 10)) throw new Error('courant impossible');
    water += 1;
    [x, y].forEach((v, k) => { grid[i * 2 + k] = Math.max(-127, Math.min(127, Math.round(v / FLOW_UNIT))); });
  }
  if (!water) throw new Error('grille sans eau');
  return grid;
}

export function createCurrents({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let shown = null; // { run : première heure du calcul, times, grids : heure -> octets compressés }
  let next = null;
  const lacking = (copy) => copy.times.filter((t) => t > clock() - HOUR && !copy.grids.has(t));

  async function read() {
    const times = parseFlowTimes((await download(fetcher, FLOW_TIMES_URL, { timeout: TIMEOUT, limit: 50_000, type: 'text/csv' })).toString('utf8'));
    const [run] = times;
    if (run === shown?.run) next = null;
    else if (run !== next?.run) next = { run, times, grids: new Map() };
    const copy = next ?? shown;
    shown ??= copy; // première lecture : chaque heure sert dès son arrivée
    for (const t of lacking(copy)) { // une à la fois : la source est un service public
      const body = await download(fetcher, flowUrl(t), { timeout: TIMEOUT, limit: 3_000_000, type: 'application/octet-stream' });
      copy.grids.set(t, gzipSync(packFlow(body, t)));
    }
    // Le nouveau calcul remplace l'ancien d'un coup. Les heures passées quittent la mémoire.
    shown = copy;
    next = null;
    for (const t of copy.grids.keys()) if (t <= clock() - HOUR) copy.grids.delete(t);
  }
  const refresh = () => read().catch((error) => log.error('Courants :', error.message));

  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    /** Calcul et heures à venir déjà lues, ou null. */
    view: () => {
      const times = [...(shown?.grids.keys() ?? [])].filter((t) => t > clock() - HOUR);
      return times.length ? { run: shown.run, times } : null;
    },
    /** Octets compressés (gzip), ou null */
    grid: (run, t) => (shown?.run === run ? shown.grids.get(t) : null) ?? null,
  };
}
