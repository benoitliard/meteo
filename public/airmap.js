// Température à 2 m et nuages prévus, modèle HRDPS d'Environnement Canada : une grille par heure, environ 6 km par case.
// Lues par le navigateur. Sans DOM : importé aussi par les tests.
import { latOf, mercatorY } from './map.js';
import { COLS, ROWS, WIND_BOX, parseTiff } from './wind.js';

const [WEST, SOUTH, EAST, NORTH] = WIND_BOX;
const grid = { box: WIND_BOX, cols: COLS, rows: ROWS }; // les mêmes cases que le vent
/** `limits` : valeurs possibles. `scale` : [valeur, [rouge, vert, bleu, opacité]]. `marks` : repères de la légende. */
export const TEMPERATURE = {
  ...grid, layer: 'HRDPS.CONTINENTAL_TT', limits: [-60, 55], unit: '°C', marks: [-40, -20, 0, 20, 40], scale: [
    [-40, [92, 42, 120, 255]], [-30, [120, 70, 170, 255]], [-20, [84, 92, 190, 255]], [-10, [66, 138, 208, 255]], [-2, [120, 192, 224, 255]], [0, [186, 222, 226, 255]],
    [2, [138, 196, 150, 255]], [10, [128, 184, 84, 255]], [18, [228, 200, 76, 255]], [25, [228, 138, 56, 255]], [32, [204, 66, 56, 255]], [40, [136, 32, 68, 255]],
  ],
};
export const CLOUDS = {
  ...grid, layer: 'HRDPS.CONTINENTAL_NT', limits: [-1, 101], unit: '%', marks: [0, 25, 50, 75, 100],
  scale: [[0, [150, 164, 180, 0]], [5, [150, 164, 180, 0]], [30, [150, 164, 180, 90]], [60, [138, 152, 170, 165]], [100, [120, 134, 154, 245]]],
};
/** Du moins au plus : [à partir de (%), mots]. */
export const CLOUD_LEVELS = [[0, 'ciel dégagé'], [15, 'quelques nuages'], [40, 'ciel partagé'], [70, 'ciel nuageux'], [95, 'ciel couvert']];

/** Fumée des feux de forêt près du sol, en µg/m³ de particules fines. La source écrit des kilogrammes. */
export const SMOKE = {
  ...grid, layer: 'RAQDPS.Sfc_PM2.5-WildfireSmokePlume', limits: [-1e-9, 1e-3], factor: 1e9, unit: 'µg/m³', marks: [0, 50, 100, 150, 200, 250],
  scale: [[0, [240, 222, 160, 0]], [3, [240, 222, 160, 0]], [10, [240, 214, 140, 150]], [30, [232, 172, 88, 205]], [60, [208, 116, 62, 230]], [120, [150, 66, 62, 245]], [250, [92, 42, 66, 255]]],
};

/** Une valeur impossible refuse la grille : une couleur fausse ne se verrait pas. */
export function packAir({ limits: [low, high], factor = 1 }, buffer) {
  const values = parseTiff(buffer);
  if (!values.every((value) => value >= low && value <= high)) throw new Error('valeur impossible');
  return factor === 1 ? values : values.map((value) => value * factor);
}

const between = (value, top) => Math.max(0, Math.min(top, value));
/** Valeur entre les quatre cases voisines. */
export function airAt(values, lon, lat) {
  const x = between((lon - WEST) / (EAST - WEST) * COLS - 0.5, COLS - 1);
  const y = between((NORTH - lat) / (NORTH - SOUTH) * ROWS - 0.5, ROWS - 1);
  const [x0, y0] = [Math.min(Math.floor(x), COLS - 2), Math.min(Math.floor(y), ROWS - 2)];
  const [fx, fy] = [x - x0, y - y0];
  const i = y0 * COLS + x0;
  return (values[i] * (1 - fx) + values[i + 1] * fx) * (1 - fy) + (values[i + COLS] * (1 - fx) + values[i + COLS + 1] * fx) * fy;
}

export function shadeAt(scale, value) {
  const next = scale.findIndex(([limit]) => limit > value);
  if (next < 0) return scale.at(-1)[1];
  if (next === 0) return scale[0][1];
  const [[low, a], [high, b]] = [scale[next - 1], scale[next]];
  return a.map((part, i) => part + (b[i] - part) * (value - low) / (high - low));
}

/** Couleurs RGBA de la région, projetées comme la carte (EPSG:3857). */
export function airColors({ scale }, values, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const [top, bottom] = [mercatorY(NORTH), mercatorY(SOUTH)];
  for (let y = 0; y < height; y++) {
    const lat = latOf(top + (bottom - top) * (y + 0.5) / height);
    for (let x = 0; x < width; x++) pixels.set(shadeAt(scale, airAt(values, WEST + (EAST - WEST) * (x + 0.5) / width, lat)), (y * width + x) * 4);
  }
  return pixels;
}
