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
/** Îles du Saint-Laurent : [nom, longitude, latitude, zoom où le nom apparaît]. Position officielle, selon Ressources naturelles Canada. L’Isle-aux-Coudres est déjà dans PLACES. */
export const ISLANDS = [
  ['Île d’Orléans', -70.947, 46.936, 7], ['Île Perrot', -73.943, 45.372, 9], ['Île des Sœurs', -73.547, 45.461, 10], ['Île Sainte-Hélène', -73.534, 45.514, 10],
  ['Îles de Boucherville', -73.472, 45.615, 9], ['Île Sainte-Thérèse', -73.470, 45.682, 10], ['Île Dupas', -73.103, 46.119, 9], ['Île Saint-Ignace', -73.110, 46.083, 9],
  ['Île Madame', -70.790, 46.970, 9], ['Île aux Ruaux', -70.738, 47.013, 9], ['Grosse Île', -70.672, 47.028, 9], ['Île aux Grues', -70.499, 47.124, 8],
  ['Îles de Kamouraska', -69.883, 47.599, 9], ['Île aux Lièvres', -69.732, 47.854, 8], ['Îles du Pot à l’Eau-de-Vie', -69.684, 47.876, 9], ['Île Rouge', -69.555, 48.070, 9],
  ['Île Verte', -69.442, 48.023, 8], ['Île aux Pommes', -69.324, 48.105, 9], ['Île aux Basques', -69.249, 48.142, 9], ['Île du Bic', -68.860, 48.401, 8],
  ['Île Saint-Barnabé', -68.571, 48.470, 8], ['Île du Corossol', -66.386, 50.091, 9], ['Île Grande Basque', -66.364, 50.162, 9], ['Île Bonaventure', -64.161, 48.495, 8],
  // Plus petites : elles cèdent leur place aux premières.
  ['Les Pèlerins', -69.733, 47.730, 9], ['Île aux Fraises', -69.804, 47.759, 9], ['Île de la Baie des Rochers', -69.804, 47.955, 9], ['Île Sainte-Marguerite', -70.623, 47.035, 9],
  ['Île à Deux Têtes', -70.627, 47.056, 9], ['Île au Canot', -70.560, 47.086, 9], ['Îles aux Loups Marins', -70.431, 47.233, 9], ['Île Bicquette', -68.891, 48.415, 9],
  ['Îlet Canuel', -68.583, 48.446, 9], ['Île de la Baie des Plongeurs', -68.986, 48.770, 9], ['Île Manowin', -66.397, 50.103, 9], ['La Petite Basque', -66.358, 50.134, 9],
  ['La Petite Boule', -66.300, 50.166, 9], ['La Grosse Boule', -66.291, 50.143, 9],
];
