// Vagues et température de l'eau prévues sur le fleuve : une grille par heure, environ 2 km par case. Sans DOM : importé aussi par les tests.
import { shadeAt } from './airmap.js';
import { ICE } from './cover.js';
import { latOf, mercatorY } from './map.js';
import { parseTiff } from './wind.js';

const { box, cols, rows, size } = ICE; // les mêmes cases que les glaces
/** `read` : valeur lue -> valeur montrée, ou NaN là où le modèle ne dit rien. */
export const WAVES = {
  layer: 'RDWPS_2.5km_SignificantWaveHeight', box, cols, rows, size, unit: 'm', marks: [0, 1, 2, 3, 4, 5, 6],
  read: (v) => (v > 0 && v < 30 ? v : NaN), // zéro : la terre ou la glace
  scale: [[0, [198, 226, 240]], [0.5, [122, 190, 216]], [1, [62, 150, 190]], [2, [54, 104, 172]], [3, [92, 70, 160]], [4, [150, 52, 140]], [6, [186, 40, 84]]],
};
export const WATER = {
  layer: 'CIOPS-East_2km_SeaWaterPotentialTemp_0.5m', box, cols, rows, size, unit: '°C', marks: [-2, 2, 6, 10, 14, 18],
  read: (v) => (v > 250 && v < 320 ? v - 273.15 : NaN), // en kelvins, nulle sur la terre
  scale: [[-2, [70, 62, 150]], [0, [58, 104, 186]], [4, [60, 152, 196]], [8, [70, 178, 160]], [12, [142, 190, 88]], [16, [232, 190, 72]], [18, [222, 110, 58]]],
};

/** La rive du modèle est grossière : une case vide y prend la moyenne de ses voisines, puis le vrai rivage découpe la couche. */
export function packSea({ read }, buffer) {
  let grid = Float32Array.from(parseTiff(buffer, cols, rows), read);
  if (grid.every(Number.isNaN)) throw new Error('grille vide');
  for (let pass = 0; pass < 2; pass++) {
    const before = grid;
    grid = before.map((v, i) => {
      if (!Number.isNaN(v)) return v;
      const [column, row] = [i % cols, Math.floor(i / cols)];
      let [sum, count] = [0, 0];
      for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) {
        for (let x = Math.max(0, column - 1); x <= Math.min(cols - 1, column + 1); x++) {
          const near = before[y * cols + x];
          if (!Number.isNaN(near)) { sum += near; count += 1; }
        }
      }
      return count ? sum / count : NaN;
    });
  }
  return grid;
}

const [WEST, SOUTH, EAST, NORTH] = box;
/** Valeur entre les cases voisines qui ont une donnée, ou null. */
export function seaAt(grid, lon, lat) {
  const x = (lon - WEST) / (EAST - WEST) * cols - 0.5;
  const y = (NORTH - lat) / (NORTH - SOUTH) * rows - 0.5;
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  let [sum, total] = [0, 0];
  for (const [cx, cy] of [[x0, y0], [x0 + 1, y0], [x0, y0 + 1], [x0 + 1, y0 + 1]]) {
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || Number.isNaN(grid[cy * cols + cx])) continue;
    const weight = (1 - Math.abs(x - cx)) * (1 - Math.abs(y - cy));
    sum += grid[cy * cols + cx] * weight;
    total += weight;
  }
  return total > 0.01 ? sum / total : null;
}
/** Couleurs RGBA projetées comme la carte (EPSG:3857), transparentes sans donnée. */
export function seaColors({ scale }, grid, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const [top, bottom] = [mercatorY(NORTH), mercatorY(SOUTH)];
  for (let y = 0; y < height; y++) {
    const lat = latOf(top + (bottom - top) * (y + 0.5) / height);
    for (let x = 0; x < width; x++) {
      const value = seaAt(grid, WEST + (EAST - WEST) * (x + 0.5) / width, lat);
      if (value !== null) pixels.set([...shadeAt(scale, value), 255], (y * width + x) * 4);
    }
  }
  return pixels;
}
