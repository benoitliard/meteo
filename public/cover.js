// Glaces du fleuve et neige au sol, dites en mots simples. Grilles d'Environnement Canada, lues par le navigateur.
// Sans DOM : importé aussi par les tests.
import { latOf, mercatorY } from './map.js';
import { parseTiff } from './wind.js';

const HOUR = 3600;
const GEOMET = 'https://geo.weather.gc.ca/geomet';
const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
export const NONE = 255; // case vide : la terre pour les glaces, l'eau pour la neige

/** Du moins au plus : [à partir de (%), mots, couleur]. Les mêmes mots servent au bulletin et à la carte. */
export const ICE_LEVELS = [
  [0, 'Eau libre ou presque', [58, 122, 178]],
  [10, 'Un peu de glace', [112, 184, 214]],
  [30, 'Moitié eau, moitié glace', [246, 214, 102]],
  [60, 'Beaucoup de glace', [236, 138, 62]],
  [90, 'Presque tout couvert de glace', [190, 52, 74]],
];
/** Du moins au plus : [à partir de (cm), mots, couleur]. Sans couleur : la carte reste nue. */
export const SNOW_LEVELS = [
  [0, 'Presque pas de neige', null],
  [1, 'Moins de 10 cm', [164, 206, 234]],
  [10, '10 à 30 cm', [104, 160, 218]],
  [30, '30 à 60 cm', [62, 106, 190]],
  [60, '60 cm à 1 m', [74, 58, 154]],
  [100, 'Plus de 1 m', [98, 32, 120]],
];
export const levelOf = (levels, value) => levels.findLastIndex(([from]) => value >= from);

/**
 * Grilles : boîte [ouest, sud, est, nord], cases, et plus grande valeur possible. La source écrit 0 là où le modèle ne dit rien.
 * `mask` : autre couche du modèle, qui dit par `known` où une valeur a un sens. `on` : où la carte la montre.
 */
export const ICE = {
  layer: 'CIOPS-East_2km_SeaIceAreaFraction', box: [-71.4, 46.7, -66.6, 50], cols: 160, rows: 165, top: 1.01, size: [800, 828], levels: ICE_LEVELS,
  on: 'sea', mask: 'CIOPS-East_2km_SeaWaterPotentialTemp_0.5m', known: (kelvins) => kelvins > 200 && kelvins < 400, // nulle sur la terre
};
export const SNOW = {
  layer: 'CaLDAS-NSRPS_2.5km_SnowDepth', box: [-77.4, 42.6, -63.6, 52], cols: 344, rows: 336, top: 50, size: [1000, 1008], levels: SNOW_LEVELS,
  on: 'land', mask: 'CaLDAS-NSRPS_2.5km_SoilLiquidWaterCont_2.5m', known: (share) => share >= 0 && share < 0.999, // vaut 1 sur l'eau
};

export const coverTimesUrl = ({ layer }) => `${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${layer}`;
export const coverUrl = ({ layer, box: [west, south, east, north], cols, rows }, run, t, name = layer) => `${GEOMET}?service=WCS&version=2.0.1&request=GetCoverage&coverageid=${name}`
  + `&subsettingcrs=EPSG:4326&outputcrs=EPSG:4326&subset=x(${west},${east})&subset=y(${south},${north})&size=x(${cols})&size=y(${rows})`
  + `&format=image/tiff&time=${iso(t)}&dim_reference_time=${iso(run)}`;

/** { run, times } : une heure sur trois après l'heure en cours. Une analyse n'a qu'une heure. */
export function parseCoverTimes(xml, now) {
  const range = xml.match(/<Dimension name="time"[^>]*>\s*([^<\s/]+)\/([^<\s/]+)\/PT[01]H\s*</);
  const reference = xml.match(/<Dimension name="reference_time"[^>]*default="([^"]+)"/);
  const [from, to, run] = [range?.[1], range?.[2], reference?.[1]].map((text) => Date.parse(text) / 1000);
  if (![from, to, run].every(Number.isFinite) || to < from || to - from > 100 * HOUR) throw new Error('aucune heure');
  if (from === to) return { run, times: [from] };
  const all = Array.from({ length: (to - from) / HOUR + 1 }, (_, i) => from + i * HOUR);
  const first = all.find((t) => t > now - HOUR / 2);
  return { run, times: all.filter((t) => t === first || (t > first && t % (3 * HOUR) === 0)) };
}

const REACH = 3; // cases : la rive du modèle est grossière, le vrai rivage découpe ensuite la couche
/** Une valeur par case, en % ou en cm, au dixième : arrondie à l'unité, la neige mince aurait des bords en escalier. Près de la rive, une case vide prend la moyenne de ses voisines. */
export function packCover({ cols, rows, top, known }, buffer, mask) {
  const where = parseTiff(mask, cols, rows);
  let grid = Float32Array.from(parseTiff(buffer, cols, rows), (v, i) => (known(where[i]) && v >= 0 && v <= top ? Math.min(Math.round(v * 1000) / 10, NONE - 1) : NONE));
  if (grid.every((v) => v === NONE)) throw new Error('grille vide');
  for (let pass = 0; pass < REACH; pass++) {
    const before = grid;
    grid = before.map((v, i) => {
      if (v !== NONE) return v;
      const [column, row] = [i % cols, Math.floor(i / cols)];
      let [sum, count] = [0, 0];
      for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) {
        for (let x = Math.max(0, column - 1); x <= Math.min(cols - 1, column + 1); x++) {
          const near = before[y * cols + x];
          if (near !== NONE) { sum += near; count += 1; }
        }
      }
      return count ? sum / count : NONE;
    });
  }
  return grid;
}

/** Valeur entre les cases voisines qui ont une donnée ; null si la case du point n'en a pas. */
export function coverAt({ box: [west, south, east, north], cols, rows }, grid, lon, lat) {
  const x = (lon - west) / (east - west) * cols - 0.5;
  const y = (north - lat) / (north - south) * rows - 0.5;
  const [column, row] = [Math.round(x), Math.round(y)];
  if (!(column >= 0 && row >= 0 && column < cols && row < rows) || grid[row * cols + column] === NONE) return null;
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  let [sum, total] = [0, 0];
  for (const [cx, wx] of [[x0, x0 + 1 - x], [x0 + 1, x - x0]]) {
    for (const [cy, wy] of [[y0, y0 + 1 - y], [y0 + 1, y - y0]]) {
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || grid[cy * cols + cx] === NONE) continue;
      sum += grid[cy * cols + cx] * wx * wy;
      total += wx * wy;
    }
  }
  return sum / total;
}

const FINE = 20; // teintes par unité
/** Teinte de chaque valeur : celle de sa classe au milieu de la classe, un dégradé entre deux. Une classe sans couleur s'efface. */
function shades(levels) {
  const stops = levels.map(([from, , color], i) => [levels[i + 1] ? (from + levels[i + 1][0]) / 2 : from, color]).filter(([, color]) => color);
  const bare = levels[0][2] ? null : levels[1][0];
  const table = new Uint8ClampedArray(NONE * FINE * 4);
  for (let i = 0; i < NONE * FINE; i++) {
    const value = i / FINE;
    const next = stops.findIndex(([at]) => at > value);
    const [[a, from], [b, to]] = next < 0 ? [stops.at(-1), stops.at(-1)] : [stops[Math.max(0, next - 1)], stops[next]];
    const part = b > a ? (value - a) / (b - a) : 0;
    table.set([...from.map((v, k) => v + (to[k] - v) * part), bare === null ? 255 : (value - bare / 2) / bare * 255], i * 4);
  }
  return table;
}

/** Pour chaque pixel d'un axe : première des quatre cases voisines et leurs poids (courbe B-spline, sans angle visible). */
const taps = (length, cellOf) => Array.from({ length }, (_, i) => {
  const at = cellOf(i);
  const t = at - Math.floor(at);
  return [Math.floor(at) - 1, [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t ** 2 + 4) / 6, (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6, t ** 3 / 6]];
});

/** Couleurs RGBA projetées comme la carte (EPSG:3857), transparentes loin de toute donnée. */
export function coverColors({ box: [, south, , north], cols, rows, levels }, grid, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const table = shades(levels);
  const [top, bottom] = [mercatorY(north), mercatorY(south)];
  const across = taps(width, (x) => (x + 0.5) / width * cols - 0.5);
  const down = taps(height, (y) => (north - latOf(top + (bottom - top) * (y + 0.5) / height)) / (north - south) * rows - 0.5);
  for (let y = 0; y < height; y++) {
    const [row, high] = down[y];
    for (let x = 0; x < width; x++) {
      const [column, wide] = across[x];
      let [sum, total] = [0, 0];
      for (let j = 0; j < 4; j++) {
        const line = Math.min(rows - 1, Math.max(0, row + j)) * cols;
        for (let i = 0; i < 4; i++) {
          const value = grid[line + Math.min(cols - 1, Math.max(0, column + i))];
          if (value === NONE) continue;
          const weight = high[j] * wide[i];
          sum += value * weight;
          total += weight;
        }
      }
      if (!total) continue;
      const shade = Math.round(sum / total * FINE) * 4;
      const at = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) pixels[at + k] = table[shade + k];
      pixels[at + 3] = table[shade + 3] * total;
    }
  }
  return pixels;
}

export const ICE_OLD = 36 * HOUR; // un bulletin par jour
export const ICE_LIFE = 7 * 24 * HOUR; // au-delà, la saison est finie

const HEADLINES = [
  'Eau libre ou presque devant Baie-Saint-Paul', 'Un peu de glace devant Baie-Saint-Paul', 'Le fleuve est à moitié couvert de glace',
  'Beaucoup de glace devant Baie-Saint-Paul', 'Le fleuve est presque tout couvert de glace',
];
const KINDS = {
  new: 'Surtout de la glace mince, de moins de 10 cm, qui vient de se former.',
  young: 'Surtout de la jeune glace, de 10 à 30 cm d’épaisseur.',
  thick: 'Surtout de la glace épaisse, de plus de 30 cm.',
  brash: 'Surtout des morceaux de glace brisée.',
};
const FAST = 'La glace est attachée à la rive.';
const SOME_THICK = 'On y trouve quelques morceaux épais, de plus de 30 cm.';
export const ICE_TEXTS = [...HEADLINES, ...Object.values(KINDS), FAST, SOME_THICK];

/** Bulletin -> phrases françaises, à traduire : { level, headline, details }. */
export function iceWords({ cover, fast, kinds }) {
  const level = levelOf(ICE_LEVELS, cover);
  const main = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0]?.[0];
  return {
    level,
    headline: HEADLINES[level],
    details: [...(level > 0 && main ? [KINDS[main]] : []), ...(fast ? [FAST] : []), ...(kinds.thick && (main !== 'thick' || level === 0) ? [SOME_THICK] : [])],
  };
}

export function parseIceView(text) {
  const view = JSON.parse(text);
  if (!Number.isFinite(view?.now) || !('bulletin' in view)) throw new Error('réponse inattendue');
  const { bulletin } = view;
  const valid = bulletin && Number.isFinite(bulletin.issued) && bulletin.cover >= 0 && bulletin.cover <= 100 && bulletin.kinds && typeof bulletin.kinds === 'object';
  return { now: view.now, bulletin: valid ? bulletin : null, failing: Boolean(view.failing) };
}
