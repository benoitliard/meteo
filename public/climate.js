// Records du jour et neige au sol, d'Environnement Canada. Lus par le navigateur : le serveur ne peut pas joindre cette source.
// Sans DOM : importé aussi par les tests.
import { kmBetween } from './energy.js';
import { HOME } from './map.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const NEAR_RECORD = 60; // km
const NEAR_GROUND = 60;
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const featuresOf = (text) => {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  return features.flatMap(({ properties: p, geometry }) => { const at = geometry?.coordinates?.slice(0, 2); return p && at?.length === 2 && at.every(Number.isFinite) ? [{ p, away: kmBetween(HOME, at), at }] : []; })
    .sort((a, b) => a.away - b.away);
};

/* Records quotidiens d'Environnement Canada : des stations « virtuelles », qui mettent bout à bout les stations d'une même ville. `day` : « 12-26 ». */
export const recordsUrl = (kind, day) => `https://api.weather.gc.ca/collections/ltce-${kind}/items?${new URLSearchParams({
  f: 'json', limit: '100', bbox: '-71.3,46.9,-69.7,48.0', PROVINCE_CODE: 'QC', LOCAL_MONTH: String(Number(day.slice(0, 2))), LOCAL_DAY: String(Number(day.slice(3))),
})}`;
const mark = (p, name) => { const [value, year] = [finite(p[name]), finite(p[`${name}_YR`])]; return value === null || year === null ? null : { value, year }; };
/** Records de la station la plus proche, ou null si aucune n'est assez proche. */
export function parseRecords(temperature, snowfall) {
  const all = featuresOf(temperature);
  if (!all.length) throw new Error('aucun record');
  const found = all.find(({ p, away }) => away <= NEAR_RECORD && (mark(p, 'RECORD_HIGH_MAX_TEMP') || mark(p, 'RECORD_LOW_MIN_TEMP')));
  if (!found) return null;
  const since = [found.p.MAX_TEMP_RECORD_BEGIN, found.p.MIN_TEMP_RECORD_BEGIN].map((text) => Number.parseInt(text, 10)).filter(Number.isFinite);
  const snow = featuresOf(snowfall).find(({ at }) => at.join() === found.at.join());
  const most = snow && mark(snow.p, 'RECORD_SNOWFALL');
  return { away: Math.round(found.away), since: since.length ? Math.max(...since) : null, high: mark(found.p, 'RECORD_HIGH_MAX_TEMP'), low: mark(found.p, 'RECORD_LOW_MIN_TEMP'), snow: most?.value > 0 ? most : null };
}

/* Neige au sol : relevé automatique, comparé à la même heure hier. */
export const groundUrl = (t) => `https://api.weather.gc.ca/collections/swob-realtime/items?${new URLSearchParams({
  f: 'json', limit: '500', bbox: '-71.6,46.7,-69.4,48.2', datetime: new Date(t * 1000).toISOString().replace('.000', ''),
  properties: ['avg_snw_dpth_pst5mts', 'avg_snw_dpth_pst5mts-qa', 'snw_dpth', 'snw_dpth-qa'].join(),
})}`;
function depths(text) {
  return featuresOf(text).flatMap(({ p, at, away }) => {
    // Une valeur jugée mauvaise par la source (qualité 0 ou moins) ne sert pas.
    const cm = ['avg_snw_dpth_pst5mts', 'snw_dpth'].map((name) => ((finite(p[`${name}-qa`]) ?? 100) > 0 ? finite(p[name]) : null)).find((value) => value !== null) ?? null;
    return cm !== null && cm > -3 && cm < 600 ? [{ cm: Math.max(0, cm), away, key: at.map((v) => v.toFixed(2)).join() }] : [];
  });
}
/** { cm, change, away } de la station la plus proche. `change` : null sans relevé d'hier. */
export function parseGround(today, yesterday) {
  const here = depths(today).find(({ away }) => away <= NEAR_GROUND);
  if (!here) throw new Error('aucune hauteur de neige proche');
  const before = depths(yesterday).find(({ key }) => key === here.key);
  return { cm: Math.round(here.cm), change: before ? Math.round(here.cm - before.cm) : null, away: Math.round(here.away) };
}

const read = async (url, signal) => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`réponse ${response.status}`);
  return response.text();
};
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', dateStyle: 'short' });
export const today = (now = Date.now() / 1000) => calendar.format(now * 1000).slice(5);
/** `none` : aucune station proche. */
export async function loadRecords(signal) {
  const day = today();
  const texts = await Promise.all(['temperature', 'snowfall'].map((kind) => read(recordsUrl(kind, day), signal)));
  return { day, ...(parseRecords(...texts) ?? { none: true }) };
}
export async function loadGround(signal) {
  const t = Math.floor((Date.now() / 1000 - HOUR / 3) / HOUR) * HOUR;
  return { t, ...parseGround(...await Promise.all([t, t - DAY].map((hour) => read(groundUrl(hour), signal)))) };
}
