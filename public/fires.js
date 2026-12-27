// Fumée des feux de forêt, foyers vus par satellite et interdictions. Sans DOM : importé aussi par le serveur et par les tests.
import { kmBetween } from './energy.js';
import { WIND_BOX } from './wind.js';

const HOUR = 3600;
/** Repères de lecture, pas des seuils officiels : [à partir de (µg/m³), mots]. */
export const SMOKE_LEVELS = [[0, 'pas ou peu de fumée'], [10, 'un peu de fumée'], [30, 'fumée modérée'], [60, 'fumée dense'], [120, 'fumée très dense']];

const [WEST, SOUTH, EAST, NORTH] = WIND_BOX.map((v, i) => v + [-4.6, -2.8, 4.6, 2.8][i]); // 300 km de plus que la carte : un foyer proche du bord compte aussi
const HOTSPOTS = 'https://geo.weather.gc.ca/geomet?service=WFS&version=2.0.0&request=GetFeature&typenames=WildfireHotspots&outputformat=geojson&propertyname=rep_date';
export const FIRES_URL = `${HOTSPOTS}&bbox=${SOUTH},${WEST},${NORTH},${EAST},urn:ogc:def:crs:EPSG::4326`;
/** Le plus vieux point du continent : il dit si la liste est tenue à jour, même quand la région n'a aucun foyer. */
export const OLDEST_URL = `${HOTSPOTS}&count=1`;
const FRESH = 4 * 24 * HOUR;
const SEEN = 60 * HOUR;
const GROUP = 4; // km : les points d'un même feu font un seul repère

/** Sans aucun point, la source répond par un texte vide. */
function pointsOf(text) {
  if (!text.trim()) return [];
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  return features.flatMap(({ properties, geometry }) => {
    const t = Date.parse(`${String(properties?.rep_date).replace(' ', 'T')}Z`) / 1000;
    const [lon, lat] = geometry?.coordinates ?? [];
    return [t, lon, lat].every(Number.isFinite) ? [{ at: [lon, lat], t }] : [];
  });
}
/** `t` : dernière détection. `count` : nombre de détections. */
export function parseFires(text, oldest, now) {
  const [first] = pointsOf(oldest);
  if (!first || now - first.t > FRESH) throw new Error('foyers trop vieux');
  const fires = [];
  const cells = new Map(); // un gros feu donne des milliers de points : chaque case garde ses foyers
  for (const { at, t } of pointsOf(text).filter((point) => now - point.t < SEEN)) {
    const [column, row] = at.map((v) => Math.floor(v / 0.1));
    const near = [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(`${column + i}/${row + j}`) ?? []));
    const same = near.find((fire) => kmBetween(fire.at, at) < GROUP);
    if (same) { same.count += 1; same.t = Math.max(same.t, t); continue; }
    const fire = { at, t, count: 1 };
    fires.push(fire);
    cells.set(`${column}/${row}`, [...(cells.get(`${column}/${row}`) ?? []), fire]);
  }
  return fires;
}
export function parseBanView(text) {
  const { at, bans } = JSON.parse(text);
  if (!Number.isFinite(at) || !Array.isArray(bans)) throw new Error('réponse inattendue');
  return { at, bans };
}

/** Le point est-il dans cette zone (coordonnées d'un MultiPolygon GeoJSON) ? */
export function isInside([x, y], area) {
  let inside = false;
  for (const ring of area.flat()) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [[ax, ay], [bx, by]] = [ring[i], ring[j]];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside;
}
/** « open » (feux à ciel ouvert) et « access » (accès à la forêt) en vigueur à ce point. */
export const bansAt = (bans, at) => [...new Set(bans.filter(({ area }) => isInside(at, area)).map(({ kind }) => kind))];
/** Distance en km du foyer le plus proche, ou null. */
export const nearestFire = (fires, at) => (fires.length ? Math.min(...fires.map((fire) => kmBetween(at, fire.at))) : null);

export const fireFeatures = (fires, bans) => ({ type: 'FeatureCollection', features: [
  ...(bans ?? []).map(({ kind, area }) => ({ type: 'Feature', properties: { kind: 'ban', ban: kind }, geometry: { type: 'MultiPolygon', coordinates: area } })),
  ...(fires ?? []).map(({ at }, key) => ({ type: 'Feature', properties: { kind: 'fire', key }, geometry: { type: 'Point', coordinates: at } })),
] });
