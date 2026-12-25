// État des routes de Charlevoix, publié par Québec 511. Sans DOM : importé aussi par les tests.
import { HOME } from './map.js';

export const ROADS_BOX = [-70.95, 46.98, -69.6, 48.14];
export const ROADS_OLD = 30 * 60; // s sans lecture : l'app le dit
const LIFE = 2 * 3600; // s : plus vieux, l'état est inconnu
const WINDOWS = 'https://www.quebec511.info/Carte/Fenetres';
/** Page de la caméra, publiée dans les données ouvertes. Elle interdit l'iframe, mais pas la lecture de sa vidéo. */
export const cameraPage = (id) => `${WINDOWS}/FenetreVideo.html?id=${id}`;
/** Vidéo de quelques secondes que cette page montre en boucle. */
export const videoUrl = (id) => `${WINDOWS}/camera.ashx?id=${id}&format=mp4`;

const NAMES = ['segments', 'cameras', 'works', 'events'];
/** Un champ absent devient « inconnu », jamais une route dégagée. */
export function parseRoads(text) {
  const view = JSON.parse(text);
  if (!NAMES.every((name) => Array.isArray(view?.[name]?.items))) throw new Error('réponse inattendue');
  return Object.fromEntries(NAMES.map((name) => [name, { at: view[name].at ?? null, items: view[name].items }]));
}

const SURFACES = { Ds: 'clear', Dm: 'clear', PE: 'partly', PG: 'partly', PCND: 'partly', E: 'covered', G: 'covered', CND: 'covered' };
/** clear, partly, covered, ou unknown pour un code nouveau */
export const surfaceOf = ({ surface }) => SURFACES[surface?.code] ?? 'unknown';
export const poorSight = ({ sight }) => ['R', 'N'].includes(sight?.code);
/** Rien à signaler : seulement si tout est connu. */
export const isGood = (segment) => surfaceOf(segment) === 'clear' && segment.sight?.code === 'B' && !segment.drifts;

const farFrom = ([x, y]) => Math.hypot((x - HOME[0]) * 0.68, y - HOME[1]);
const nearest = (lines) => Math.min(...lines.flat().map(farFrom));
const sorted = (items, far) => items.map((item) => [far(item), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);

/** Ce qui est vrai maintenant, du plus proche au plus loin de Baie-Saint-Paul. `null` : la couche est inconnue. */
export function roadsNow(data, now) {
  const known = (name) => (data && data[name].at !== null && now - data[name].at < LIFE ? data[name].items : null);
  const lined = (items) => items && sorted(items, ({ lines }) => nearest(lines));
  return {
    segments: lined(known('segments')),
    cameras: sorted(data?.cameras.items ?? [], ({ point }) => farFrom(point)), // une caméra ne bouge pas
    works: lined(known('works')?.filter(({ to }) => to === null || to > now) ?? null),
    events: lined(known('events')),
  };
}

const feature = (properties, type, coordinates) => ({ type: 'Feature', properties, geometry: { type, coordinates } });
const middle = (lines) => { const line = lines[Math.floor(lines.length / 2)]; return line[Math.floor(line.length / 2)]; };
/** Tracés et repères pour la carte. `key` relie un repère à sa description. */
export function roadFeatures({ segments, cameras, works, events }) {
  const notes = [...(works ?? []).map((item) => ['works', item]), ...(events ?? []).map((item) => ['events', item])];
  return { type: 'FeatureCollection', features: [
    ...(segments ?? []).map((item) => feature({ key: `segments ${item.id}`, kind: 'road', state: surfaceOf(item), dim: poorSight(item) }, 'MultiLineString', item.lines)),
    ...(events ?? []).filter(({ closed, lines }) => closed && lines[0].length > 1).map((item) => feature({ key: `events ${item.id}`, kind: 'closed' }, 'MultiLineString', item.lines)),
    ...cameras.map((item) => feature({ key: `cameras ${item.id}`, kind: 'camera' }, 'Point', item.point)),
    ...notes.map(([name, item]) => feature({ key: `${name} ${item.id}`, kind: 'note' }, 'Point', middle(item.lines))),
  ] };
}
