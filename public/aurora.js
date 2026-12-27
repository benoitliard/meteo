// Aurores boréales : grille de la NOAA (modèle OVATION), lecture en un point, couleurs et hauteur du soleil. Sans DOM : importé aussi par le serveur et par les tests.
import { shadeAt } from './airmap.js';
import { HOME, latOf, mercatorY } from './map.js';
import { WIND_BOX } from './wind.js';

const [WEST, SOUTH, EAST, NORTH] = WIND_BOX;
/** Un point par degré, du nord-ouest au sud-est. Dépasse un peu la carte, pour lire jusqu'à ses bords. */
export const AURORA = { box: WIND_BOX, west: -78, north: 52, cols: 16, rows: 11, unit: '%', marks: [0, 25, 50, 75, 100],
  scale: [[0, [70, 190, 130, 0]], [2, [70, 190, 130, 0]], [10, [70, 200, 130, 130]], [30, [130, 225, 110, 190]], [50, [240, 220, 90, 215]], [75, [240, 140, 60, 230]], [100, [220, 60, 70, 240]]] };

/** Réponse de notre serveur : { t, grid }, chances en %. */
export function parseAuroraView(text) {
  const { t, grid } = JSON.parse(text);
  if (!Number.isFinite(t) || grid?.length !== AURORA.cols * AURORA.rows) throw new Error('réponse inattendue');
  return { t, grid };
}
/** Chances en % au point, entre les quatre points voisins. */
export function auroraAt(grid, lon, lat) {
  const between = (value, top) => Math.max(0, Math.min(top, value));
  const [x, y] = [between(lon - AURORA.west, AURORA.cols - 1), between(AURORA.north - lat, AURORA.rows - 1)];
  const [x0, y0] = [Math.min(Math.floor(x), AURORA.cols - 2), Math.min(Math.floor(y), AURORA.rows - 2)];
  const [fx, fy] = [x - x0, y - y0];
  const at = (i, j) => grid[(y0 + j) * AURORA.cols + x0 + i];
  return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
}
/** Couleurs RGBA de la région, projetées comme la carte (EPSG:3857). */
export function auroraColors(grid, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const [top, bottom] = [mercatorY(NORTH), mercatorY(SOUTH)];
  for (let y = 0; y < height; y++) {
    const lat = latOf(top + (bottom - top) * (y + 0.5) / height);
    for (let x = 0; x < width; x++) pixels.set(shadeAt(AURORA.scale, auroraAt(grid, WEST + (EAST - WEST) * (x + 0.5) / width, lat)), (y * width + x) * 4);
  }
  return pixels;
}

export const DARK = -9; // hauteur du soleil, en degrés : assez noir pour une aurore
const rad = (degrees) => degrees * Math.PI / 180;
/** Hauteur du soleil en degrés, à une fraction de degré près. */
export function sunAltitude(t, [lon, lat] = HOME) {
  const days = (t - 946728000) / 86400;
  const mean = rad(357.529 + 0.98560028 * days);
  const along = rad(280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean));
  const tilt = rad(23.439);
  const hour = rad(280.46062 + 360.98564737 * days + lon) - Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
  const rise = Math.asin(Math.sin(tilt) * Math.sin(along));
  return Math.asin(Math.sin(rad(lat)) * Math.sin(rise) + Math.cos(rad(lat)) * Math.cos(rise) * Math.cos(hour)) * 180 / Math.PI;
}
