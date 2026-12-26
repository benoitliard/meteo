// Avis officiels d'Environnement Canada pour Baie-Saint-Paul, lus par le Worker pour le serveur MCP.
// L'app, elle, les lit dans le navigateur. Tout reste en mémoire.
import { activeAlerts, parseAlerts, verified } from '../public/ec.js';
import { download } from './rivers.js';

const EVERY = 5 * 60_000; // un avis non vérifié depuis 15 min devient inconnu

export function createAlerts({ worker = '', fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let shown = { at: null, alerts: [] };
  async function refresh() {
    try {
      const body = await download(fetcher, `${worker}/avis`, { timeout: 65_000, limit: 1_000_000, type: 'application/' });
      shown = { at: clock(), alerts: parseAlerts(body.toString('utf8')) };
    } catch (error) { log.error('Avis officiels :', error.message); }
  }
  let timer;
  let stopped = !worker;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { if (!stopped) timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    /** { at, alerts } ; null si la lecture est trop vieille : on ne sait pas, ce qui n'est pas « aucun avis ». */
    view: () => (verified({ at: shown.at, failing: false }, clock()) ? { at: shown.at, alerts: activeAlerts(shown.alerts, clock()) } : null),
  };
}
