// Rivières de Charlevoix mesurées par le Québec : stations de Vigilance (Sécurité publique du Québec, CC-BY 4.0). Une lecture pour tous les visiteurs.
// Chaque réponse n'a que la dernière mesure : la BD garde les niveaux, pour la tendance. Ces stations n'envoient aucune notification.
import { STATES, STATIONS } from '../public/gaugelist.js';
import { download, earlier } from './rivers.js';

const EVERY = 10 * 60_000;
export const GAUGES_URL = 'https://geoegl.msp.gouv.qc.ca/apis/wss/vigilance.fcgi?service=wfs&version=1.1.0&request=getfeature&typename=stations_igo2_public&outputformat=geojson&srsName=epsg:4326';

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
/** « 2026/12/27 13:30:00 », en temps universel -> secondes, ou null. */
function utc(text) {
  const parts = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(String(text))?.slice(1).map(Number);
  return parts ? Date.UTC(parts[0], parts[1] - 1, ...parts.slice(2)) / 1000 : null;
}

/** Une station absente ou sans mesure manque à la liste : l'app la dit alors inconnue. */
export function parseGauges(text) {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  const found = Object.keys(STATIONS).flatMap((id) => {
    const p = features.find(({ properties }) => properties?.station === id)?.properties;
    const [ts, level, flow] = [utc(p?.dern_date_prise_valeur_utc), finite(p?.dern_valeur_niv), finite(p?.dern_valeur_deb)];
    return ts === null || (level === null && flow === null) ? [] : [{ id, ts, level, flow, state: p.etat in STATES ? p.etat : null }];
  });
  if (!found.length) throw new Error('aucune station lisible');
  return found;
}

const keyOf = (id) => `quebec-${id}`;
export function createProvincial(store, { fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let known = null; // { at, stations }
  async function refresh() {
    try {
      const body = await download(fetcher, GAUGES_URL, { timeout: 30_000, limit: 4_000_000, type: 'application/json' });
      const now = clock();
      const stations = parseGauges(body.toString('utf8')).filter(({ ts }) => ts <= now + 600); // heure impossible
      store.saveLevels(stations.map(({ id, ts, level }) => ({ id: keyOf(id), ts, level })));
      known = { at: now, stations };
    } catch (error) { log.error('Rivières (Québec) :', error.message); }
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
    view: () => known && { at: known.at, stations: known.stations.map((one) => ({ ...one, before: earlier(store.riverReadings(keyOf(one.id), one.ts - 7 * 3600), one.ts) })) },
  };
}
