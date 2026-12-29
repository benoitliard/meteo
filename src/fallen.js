// Neige et eau tombées depuis 24 et 48 heures, mesurées par Environnement Canada autour de Baie-Saint-Paul.
// Lues sur meteosimple.org, le projet frère, qui garde l'historique des stations. Une lecture pour tous les visiteurs.
import { currentFallen, parseFallen } from '../public/fallen.js';
import { download } from './rivers.js';

const EVERY = 15 * 60_000;
export const FALLEN_URL = 'https://meteosimple.org/api/tombe/baie-saint-paul';

export function createFallen({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let known = null;
  async function refresh() {
    try {
      known = parseFallen((await download(fetcher, FALLEN_URL, { timeout: 30_000, limit: 200_000, type: 'application/json' })).toString('utf8'));
    } catch (error) { log.error('Neige tombée :', error.message); }
  }
  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 4000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view() { const stations = currentFallen(known, clock()); return stations.length ? { stations } : null; },
  };
}
