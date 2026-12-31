// Séismes et dynamitages, selon Séismes Canada (Ressources naturelles Canada), licence du gouvernement ouvert – Canada.
// Lus par le navigateur : la source l'autorise. Format « text » : https://www.fdsn.org/webservices/. Sans DOM : importé aussi par les tests.
import { kmBetween } from './energy.js';
import { HOME } from './map.js';

const DAY = 86400;
export const NEAR = 100; // km
export const BLAST_NEAR = 50; // km : plus loin, ce sont surtout les carrières de Québec
const LIFE = 12 * 3600; // s : une liste plus vieille dit sa date d'arrêt, et ne dit plus « aucun séisme »
export const QUAKES_LONGEST = 10 * DAY; // une liste plus vieille n'est plus montrée
/** Un an : assez pour trouver le dernier séisme ressenti et les dynamitages, qui sont rares. */
export const quakesUrl = (now = Date.now() / 1000) => `https://www.earthquakescanada.nrcan.gc.ca/fdsnws/event/1/query?${new URLSearchParams({
  format: 'text', minlatitude: '44', maxlatitude: '63', minlongitude: '-80', maxlongitude: '-56', starttime: new Date((now - 365 * DAY) * 1000).toISOString().slice(0, 10),
})}`;

export const HUMAN = [[/suspected blast/i, 'dynamitage soupçonné'], [/blast|explosion/i, 'dynamitage'], [/mining/i, 'événement minier'], [/suspected|industry|triggered|induced/i, 'événement lié à une activité humaine']];
/** { at, t, magnitude, depth, town, km, felt, human, away }, du plus récent au plus ancien. `town`, `km` : repère de la source. `away` : distance de Baie-Saint-Paul. `human` : null pour un vrai séisme. */
export function parseQuakes(text, now = Date.now() / 1000) {
  const rows = text.trim().split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split('|'));
  const list = rows.flatMap((row) => {
    const [, time, lat, lon, depth, , magnitude, where = ''] = row;
    const [t, x, y, size] = [Date.parse(time) / 1000, Number(lon), Number(lat), Number(magnitude || NaN)];
    const said = (where.split('/')[1] ?? where).trim(); // « 11 km OSO de Saint-Pascal, QC, ressenti »
    if (row.length < 8 || !Number.isFinite(t) || !(x > -81 && x < -55) || !(y > 43 && y < 64) || !(size > -4 && size < 10) || !said) return [];
    const [, km, town] = /(\d+) km [A-Z]+ (?:de la |de |du |d’|d')?(.+?), [A-Z]{2}\b/.exec(said) ?? [];
    const kind = /^\d/.test(where) ? '' : where.split(',')[0];
    const at = [Number(x.toFixed(3)), Number(y.toFixed(3))];
    return [{ at, t, magnitude: size, depth: depth ? Number(depth) : null, town: town ?? said.split(', ')[1] ?? said, km: km ? Number(km) : null, felt: /, felt(\/|$)/.test(where), human: HUMAN.find(([words]) => words.test(kind))?.[1] ?? null, away: Math.round(kmBetween(HOME, at)) }];
  });
  // Un an sans séisme n'existe pas ici : une liste vide ou presque illisible veut dire que le format a changé.
  if (!list.length || list.length < rows.length * 0.9) throw new Error('séismes illisibles');
  // Le reste ne sert pas : la copie gardée sur l'appareil reste petite.
  return { t: now, list: list.filter(({ t, away }) => away <= NEAR || now - t < 30 * DAY).sort((a, b) => b.t - a.t) };
}
/** Copie de secours de notre serveur : { t, rows }. Sans les dynamitages : `partial`. */
export function parseQuakeCopy(text) {
  const { t, rows } = JSON.parse(text);
  if (!Number.isFinite(t) || !Array.isArray(rows)) throw new Error('copie des séismes illisible');
  return { ...parseQuakes(rows.join('\n'), t), partial: true };
}
export const currentQuakes = (data, now) => (data && now - data.t < QUAKES_LONGEST ? data.list : null);
export const quakesOld = (data, now) => now - data.t >= LIFE;
/** Fin des 30 jours comptés : maintenant, ou la date où une vieille liste s'arrête. */
export const quakesEnd = (data, now) => (quakesOld(data, now) ? data.t : now);
/** Les 30 derniers jours. */
export const lately = (list, now) => list.filter(({ t }) => now - t < 30 * DAY);
/** Autour de Baie-Saint-Paul : { recent, strongest, felt, blasts }. `blasts` et `felt` : sur un an. */
export function nearHome(list, now) {
  const near = list.filter(({ away }) => away <= NEAR);
  const quakes = near.filter(({ human }) => !human);
  const recent = lately(quakes, now);
  return { recent, strongest: recent.reduce((best, one) => (best && best.magnitude >= one.magnitude ? best : one), null), felt: quakes.find((one) => one.felt) ?? null, blasts: near.filter(({ human, away }) => human && away <= BLAST_NEAR) };
}
export const quakeFeatures = (list) => ({ type: 'FeatureCollection', features: list.map(({ at, magnitude, human }, key) => ({ type: 'Feature', properties: { key, magnitude, human: human !== null }, geometry: { type: 'Point', coordinates: at } })) });
