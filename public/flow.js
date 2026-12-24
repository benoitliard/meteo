// Courant prévu en surface, modèle STLE200 : une grille par heure, environ 600 m par case, de Trois-Rivières à Tadoussac et au-delà.
// Sans DOM : importé aussi par le serveur et par les tests.
import { latOf, mercatorY } from './map.js';
import { colorAt } from './wind.js';

export const FLOW_COLS = 538;
export const FLOW_ROWS = 409;
/** [ouest, sud, est, nord] : bords des cases. Tout le fleuve du modèle y tient. */
export const FLOW_BOX = [-72.562214, 46.300192, -69.026786, 48.5025];
export const FLOW_BYTES = FLOW_COLS * FLOW_ROWS * 2;
/** Deux octets par case : vers l'est, puis vers le nord, par pas de 0,05 m/s. DRY dans le premier : pas d'eau. */
export const FLOW_UNIT = 0.05;
export const DRY = -128;
const KMH = FLOW_UNIT * 3.6;
const [WEST, SOUTH, EAST, NORTH] = FLOW_BOX;

/** Courant [vers l'est, vers le nord] en km/h, entre les cases d'eau voisines ; null hors de l'eau. */
export function flowAt(grid, lon, lat) {
  const x = (lon - WEST) / (EAST - WEST) * FLOW_COLS - 0.5;
  const y = (NORTH - lat) / (NORTH - SOUTH) * FLOW_ROWS - 0.5;
  const [column, row] = [Math.round(x), Math.round(y)];
  if (!(column >= 0 && row >= 0 && column < FLOW_COLS && row < FLOW_ROWS) || grid[(row * FLOW_COLS + column) * 2] === DRY) return null;
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  let [east, north, total] = [0, 0, 0];
  for (const [cx, wx] of [[x0, x0 + 1 - x], [x0 + 1, x - x0]]) {
    for (const [cy, wy] of [[y0, y0 + 1 - y], [y0 + 1, y - y0]]) {
      const i = (cy * FLOW_COLS + cx) * 2;
      if (cx < 0 || cy < 0 || cx >= FLOW_COLS || cy >= FLOW_ROWS || grid[i] === DRY) continue; // la rive ne ralentit pas le courant
      east += grid[i] * wx * wy;
      north += grid[i + 1] * wx * wy;
      total += wx * wy;
    }
  }
  return [east / total * KMH, north / total * KMH];
}
/** Direction où va l'eau, en degrés. */
export const towardOf = ([east, north]) => (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;

/** km/h -> couleur */
export const FLOW_SCALE = [
  [0, [92, 124, 184]], [2, [66, 148, 188]], [4, [62, 158, 128]], [6, [106, 168, 72]], [8, [190, 172, 52]],
  [10, [214, 134, 48]], [12, [204, 78, 62]], [14, [168, 52, 112]], [16, [112, 48, 140]],
];

/** Couleurs RGBA projetées comme la carte (EPSG:3857), transparentes hors de l'eau. */
export function flowColors(grid, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const [top, bottom] = [mercatorY(NORTH), mercatorY(SOUTH)];
  for (let y = 0; y < height; y++) {
    const lat = latOf(top + (bottom - top) * (y + 0.5) / height);
    for (let x = 0; x < width; x++) {
      const speeds = flowAt(grid, WEST + (EAST - WEST) * (x + 0.5) / width, lat);
      if (speeds) pixels.set([...colorAt(Math.hypot(...speeds), FLOW_SCALE), 255], (y * width + x) * 4);
    }
  }
  return pixels;
}
