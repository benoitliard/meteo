// Région de la carte, centrée sur Baie-Saint-Paul. Sans DOM : importé aussi par le serveur et par les tests.

/** Images radar, de la plus précise à la plus large : 380, 760 et 1520 km de côté en EPSG:3857, même centre. */
export const VIEWS = [
  { bbox: '-8039137,5824191,-7659137,6204191' },
  { bbox: '-8229137,5634191,-7469137,6394191' },
  { bbox: '-8609137,5254191,-7089137,6774191' },
];

const RADIUS = 6378137; // m, EPSG:3857
const DEGREE = 180 / Math.PI;
export const lonOf = (x) => (x / RADIUS) * DEGREE;
export const latOf = (y) => Math.atan(Math.sinh(y / RADIUS)) * DEGREE;
export const mercatorY = (lat) => Math.asinh(Math.tan(lat / DEGREE)) * RADIUS;

/** [ouest, sud, est, nord] en degrés */
export function boxOf({ bbox }) {
  const [x0, y0, x1, y1] = bbox.split(',').map(Number);
  return [lonOf(x0), latOf(y0), lonOf(x1), latOf(y1)];
}
/** Coins dans l'ordre de MapLibre : haut gauche, haut droite, bas droite, bas gauche. */
export const cornersOf = ([west, south, east, north]) => [[west, north], [east, north], [east, south], [west, south]];

/** Rang de l'image la plus précise qui couvre toute la vue ; la plus large, sinon. */
export function levelFor([west, south, east, north]) {
  const level = VIEWS.findIndex((view) => {
    const [w, s, e, n] = boxOf(view);
    return w <= west && s <= south && e >= east && n >= north;
  });
  return level < 0 ? VIEWS.length - 1 : level;
}

export const HOME = [-70.505, 47.441];
/** [nom, longitude, latitude], du plus important au moins important : quand la place manque, les premiers restent. */
export const PLACES = [
  ['Baie-Saint-Paul', ...HOME], ['Québec', -71.214, 46.814], ['Montréal', -73.568, 45.502], ['Saguenay', -71.068, 48.428],
  ['Sept-Îles', -66.383, 50.204], ['Rimouski', -68.524, 48.449], ['Gaspé', -64.482, 48.831], ['Trois-Rivières', -72.542, 46.343],
  ['Sherbrooke', -71.889, 45.401], ['La Malbaie', -70.153, 47.654], ['Rivière-du-Loup', -69.533, 47.831], ['Baie-Comeau', -68.149, 49.217],
  ['Ottawa', -75.698, 45.421], ['Fredericton', -66.643, 45.964], ['Moncton', -64.778, 46.088], ['Chibougamau', -74.366, 49.913],
  ['Edmundston', -68.325, 47.374], ['Matane', -67.523, 48.85], ['Roberval', -72.225, 48.519], ['La Tuque', -72.782, 47.438],
  ['Saint-Georges', -70.67, 46.114], ['Montmagny', -70.555, 46.98], ['Tadoussac', -69.717, 48.143], ['Saint-Siméon', -69.879, 47.841],
  ['L’Isle-aux-Coudres', -70.383, 47.397], ['Les Éboulements', -70.317, 47.483], ['Petite-Rivière-Saint-François', -70.567, 47.307],
];
