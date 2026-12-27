// Pannes d'électricité : Hydro-Québec, données ouvertes (CC BY-NC 4.0, aucun usage commercial). Une lecture pour tous les visiteurs.
// Description des champs : https://donnees.hydroquebec.com/explore/dataset/pannes-interruptions/
import { CAUSES, STATES, currentOutages } from '../public/outages.js';
import { download } from './rivers.js';

const EVERY = 5 * 60_000;
const FILES = 'https://pannes.hydroquebec.com/pannes/donnees/v3_0';
export const VERSION_URL = `${FILES}/bisversion.json`;
export const outagesUrl = (version) => `${FILES}/bismarkers${version}.json`;

const zone = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', timeZoneName: 'longOffset' });
const offsetAt = (t) => Number(/GMT([+-]\d\d)/.exec(zone.formatToParts(t * 1000).find(({ type }) => type === 'timeZoneName').value)?.[1]) * 3600;
/** Heure du Québec -> secondes, ou null. */
function easternTime(text) {
  const [, year, month, ...rest] = (/^(\d{4})-?(\d\d)-?(\d\d) ?(\d\d):?(\d\d):?(\d\d)$/.exec(String(text)) ?? []).map(Number);
  const utc = Date.UTC(year, month - 1, ...rest) / 1000;
  return Number.isFinite(utc) ? utc - offsetAt(utc + 5 * 3600) : null;
}
/** « 20261226224019 » : l'heure où Hydro-Québec a fait la liste. */
export function parseVersion(text) {
  const version = String(JSON.parse(text));
  const t = /^\d{14}$/.test(version) ? easternTime(version) : null;
  if (t === null) throw new Error('version illisible');
  return { version, t };
}
export function parseOutages(text) {
  const { pannes } = JSON.parse(text);
  if (!Array.isArray(pannes)) throw new Error('liste absente');
  const list = pannes.flatMap((row) => {
    if (!Array.isArray(row)) return [];
    const [clients, since, until, , place, state, , cause] = row;
    const [, lon, lat] = (/^\[(-?[\d.]+), ?(-?[\d.]+)\]$/.exec(String(place)) ?? []).map(Number);
    if (!(Number(clients) > 0) || !(lon > -80 && lon < -56) || !(lat > 44 && lat < 63)) return [];
    return [{
      at: [Number(lon.toFixed(3)), Number(lat.toFixed(3))], clients: Number(clients), since: easternTime(since), until: easternTime(until),
      state: STATES[state] ?? null, cause: CAUSES.find(([codes]) => cause !== '' && codes.includes(Number(cause)))?.[1] ?? null,
    }];
  });
  // Quelques lignes illisibles se perdent. Beaucoup : le format a changé, et « aucune panne » serait faux.
  if (list.length < pannes.length * 0.9) throw new Error('pannes illisibles');
  return list;
}

export function createOutages({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let known = null;
  async function refresh() {
    try {
      const read = async (url) => (await download(fetcher, url, { timeout: 20_000, limit: 4_000_000, type: 'application/json' })).toString('utf8');
      const { version, t } = parseVersion(await read(VERSION_URL));
      if (known?.t !== t) known = { t, list: parseOutages(await read(outagesUrl(version))) };
    } catch (error) { log.error('Pannes :', error.message); }
  }
  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 3000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view: () => (currentOutages(known, clock()) ? known : null),
  };
}
