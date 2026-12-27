// Carte des aurores : chances de la NOAA dans l'heure qui vient. Lue pour tous les visiteurs, gardée en mémoire : la grille mondiale pèse près d'un mégaoctet.
import { AURORA } from '../public/aurora.js';
import { download } from './rivers.js';

const EVERY = 10 * 60_000;
export const AURORA_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';

/** Grille mondiale d'un degré, coupée autour de Baie-Saint-Paul. Un point absent refuse tout : une case vide passerait pour zéro. */
export function parseAurora(text) {
  const { 'Forecast Time': time, coordinates } = JSON.parse(text);
  const t = Date.parse(time) / 1000;
  if (!Number.isFinite(t) || !Array.isArray(coordinates)) throw new Error('réponse inattendue');
  const grid = new Array(AURORA.cols * AURORA.rows).fill(-1);
  for (const [lon, lat, value] of coordinates) {
    const [x, y] = [lon - 360 - AURORA.west, AURORA.north - lat];
    if (x >= 0 && x < AURORA.cols && y >= 0 && y < AURORA.rows) grid[y * AURORA.cols + x] = value;
  }
  if (!grid.every((value) => value >= 0 && value <= 100)) throw new Error('grille incomplète');
  return { t, grid };
}

export function createAurora({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let known = null;
  let timer;
  let stopped = false;
  async function refresh() {
    try {
      known = parseAurora((await download(fetcher, AURORA_URL, { timeout: 30_000, limit: 5_000_000, type: 'application/json' })).toString('utf8'));
      return true;
    } catch (error) { log.error('Aurores :', error.message); return false; }
  }
  async function loop() {
    const read = await refresh();
    if (!stopped) timer = setTimeout(loop, read ? EVERY : EVERY / 3);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 6000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view: () => (known && clock() - known.t < 1800 ? known : null),
  };
}
