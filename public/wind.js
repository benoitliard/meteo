// Vent prévu à 10 m, modèle HRDPS-WEonG d'Environnement Canada : une grille par heure, environ 6 km par case.
// Sans DOM : importé aussi par le serveur et par les tests.
import { latOf, mercatorY } from './map.js';

/** [ouest, sud, est, nord] : couvre toute la carte. */
export const WIND_BOX = [-77.4, 42.6, -63.6, 52];
export const COLS = 172;
export const ROWS = 168;
const [WEST, SOUTH, EAST, NORTH] = WIND_BOX;
const CELLS = COLS * ROWS;
export const GRID_BYTES = CELLS * 2;

const GEOMET = 'https://geo.weather.gc.ca/geomet';
const LAYER = 'HRDPS-WEonG_2.5km_Wind';
const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');

export const WIND_TIMES_URL = `${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${LAYER}Speed`;
/** kind : « Speed » (m/s) ou « Dir » (degrés, d'où vient le vent). */
export const windUrl = (kind, run, t) => `${GEOMET}?service=WCS&version=2.0.1&request=GetCoverage&coverageid=${LAYER}${kind}`
  + `&subsettingcrs=EPSG:4326&outputcrs=EPSG:4326&subset=x(${WEST},${EAST})&subset=y(${SOUTH},${NORTH})&size=x(${COLS})&size=y(${ROWS})`
  + `&format=image/tiff&time=${iso(t)}&dim_reference_time=${iso(run)}`;

/** { run : heure du calcul, times : une par heure } */
export function parseWindTimes(xml) {
  const range = xml.match(/<Dimension name="time"[^>]*>\s*([^<\s/]+)\/([^<\s/]+)\/PT1H\s*</);
  const reference = xml.match(/<Dimension name="reference_time"[^>]*default="([^"]+)"/);
  const [from, to, run] = [range?.[1], range?.[2], reference?.[1]].map((text) => Date.parse(text) / 1000);
  if (![from, to, run].every(Number.isFinite) || to < from || to - from > 100 * 3600) throw new Error('aucune heure de vent');
  return { run, times: Array.from({ length: (to - from) / 3600 + 1 }, (_, i) => from + i * 3600) };
}

/** Lit le seul format rendu par la source : TIFF petit-boutiste, une bande de nombres à virgule de 32 bits, sans compression. */
export function parseTiff(buffer, cols = COLS, rows = ROWS) {
  const view = new DataView(buffer);
  if (view.byteLength < 8 || view.getUint32(0, true) !== 0x002a4949) throw new Error('grille illisible'); // « II », 42
  const at = view.getUint32(4, true);
  const tags = new Map();
  for (let i = 0; i < view.getUint16(at, true); i++) {
    const entry = at + 2 + i * 12;
    const size = view.getUint16(entry + 2, true) === 3 ? 2 : 4;
    const count = view.getUint32(entry + 4, true);
    const from = size * count <= 4 ? entry + 8 : view.getUint32(entry + 8, true);
    tags.set(view.getUint16(entry, true), (n) => (size === 2 ? view.getUint16(from + n * 2, true) : view.getUint32(from + n * 4, true)));
  }
  const tag = (id) => tags.get(id)?.(0);
  if (tag(256) !== cols || tag(257) !== rows || tag(258) !== 32 || tag(259) !== 1 || tag(277) !== 1 || tag(339) !== 3) throw new Error('grille inattendue');
  const values = new Float32Array(cols * rows);
  const strip = tag(278) * cols; // valeurs par bande
  for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(tags.get(273)(Math.floor(i / strip)) + (i % strip) * 4, true);
  return values;
}

const LIMIT = 127; // un octet signé
/**
 * Deux octets par case : vitesse vers l'est, puis vers le nord, en km/h, du nord-ouest au sud-est.
 * Au-delà de 127 km/h, la direction reste juste et la vitesse plafonne.
 */
export function packWind(speeds, directions) {
  const grid = new Int8Array(GRID_BYTES);
  for (let i = 0; i < CELLS; i++) {
    const [speed, from] = [speeds[i], directions[i]];
    // Hors du modèle, la source met un nombre impossible. Un arrondi donne parfois 360,0002 degrés.
    if (!(speed >= 0 && speed < 150 && from > -1 && from < 361)) throw new Error('vent impossible');
    const kmh = Math.min(speed * 3.6, LIMIT);
    const angle = from * Math.PI / 180;
    grid[i * 2] = Math.round(-kmh * Math.sin(angle));
    grid[i * 2 + 1] = Math.round(-kmh * Math.cos(angle));
  }
  return grid;
}

const between = (value, top) => Math.max(0, Math.min(top, value));
/** Vent [vers l'est, vers le nord] en km/h, entre les quatre cases voisines. */
export function windAt(grid, lon, lat) {
  const x = between((lon - WEST) / (EAST - WEST) * COLS - 0.5, COLS - 1);
  const y = between((NORTH - lat) / (NORTH - SOUTH) * ROWS - 0.5, ROWS - 1);
  const [x0, y0] = [Math.min(Math.floor(x), COLS - 2), Math.min(Math.floor(y), ROWS - 2)];
  const [fx, fy] = [x - x0, y - y0];
  const i = (y0 * COLS + x0) * 2;
  const mix = (k) => (grid[i + k] * (1 - fx) + grid[i + 2 + k] * fx) * (1 - fy)
    + (grid[i + COLS * 2 + k] * (1 - fx) + grid[i + COLS * 2 + 2 + k] * fx) * fy;
  return [mix(0), mix(1)];
}
/** Direction d'où vient le vent, en degrés. */
export const fromOf = ([east, north]) => (Math.atan2(-east, -north) * 180 / Math.PI + 360) % 360;

/** km/h -> couleur, du calme à la tempête. */
export const SCALE = [
  [0, [92, 124, 184]], [10, [66, 148, 188]], [20, [62, 158, 128]], [30, [106, 168, 72]], [40, [190, 172, 52]],
  [50, [214, 134, 48]], [65, [204, 78, 62]], [80, [168, 52, 112]], [100, [112, 48, 140]],
];
export function colorAt(speed, scale = SCALE) {
  const next = scale.findIndex(([limit]) => limit > speed);
  if (next < 0) return scale.at(-1)[1];
  if (next === 0) return scale[0][1];
  const [[low, a], [high, b]] = [scale[next - 1], scale[next]];
  return a.map((value, i) => Math.round(value + (b[i] - value) * (speed - low) / (high - low)));
}

/** Couleurs RGBA de la région, projetées comme la carte (EPSG:3857). */
export function windColors(grid, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const [top, bottom] = [mercatorY(NORTH), mercatorY(SOUTH)];
  for (let y = 0; y < height; y++) {
    const lat = latOf(top + (bottom - top) * (y + 0.5) / height);
    for (let x = 0; x < width; x++) {
      const [east, north] = windAt(grid, WEST + (EAST - WEST) * (x + 0.5) / width, lat);
      pixels.set([...colorAt(Math.hypot(east, north)), 255], (y * width + x) * 4);
    }
  }
  return pixels;
}
