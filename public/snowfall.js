// Neige à venir, en centimètres accumulés depuis maintenant. Deux modèles d'Environnement Canada se suivent :
// le HRDPS (2,5 km) pour ses 48 heures, puis le GDPS (15 km) jusqu'à 10 jours. Chacun donne le total depuis le début de son calcul.
// Sans DOM : importé aussi par les tests.
import { COLS, ROWS, WIND_BOX, parseTiff } from './wind.js';

const HOUR = 3600;
const grid = { box: WIND_BOX, cols: COLS, rows: ROWS };
export const FINE = { ...grid, layer: 'HRDPS.CONTINENTAL_SN', reach: 48 * HOUR };
export const WIDE = { ...grid, layer: 'GDPS_15km_Snow-Accum', reach: 240 * HOUR };
export const SOME = 0.5; // cm : en dessous, la carte reste nue
export const SNOWFALL_SCALE = [
  [SOME, [176, 214, 240, 0]], [1, [176, 214, 240, 150]], [5, [112, 176, 228, 220]], [10, [64, 128, 212, 240]], [20, [76, 82, 186, 255]],
  [30, [124, 60, 172, 255]], [40, [182, 54, 144, 255]], [50, [220, 84, 104, 255]], [100, [240, 168, 96, 255]],
];

/** Heure du dernier calcul. */
export function parseRun(xml) {
  const run = Date.parse(/<Dimension name="reference_time"[^>]*default="([^"]+)"/.exec(xml)?.[1] ?? '') / 1000;
  if (!Number.isFinite(run)) throw new Error('aucun calcul de neige');
  return run;
}
const START = 3 * HOUR; // le total repart toutes les trois heures : autant de grilles de moins à lire
/** `wide` : null si le modèle mondial manque ; la prévision s'arrête alors à 48 heures. `from` : début du total. */
export function planSnow(fine, wide, now) {
  if (now - fine > 24 * HOUR) throw new Error('calcul de neige trop ancien');
  return { fine, wide: wide && now - wide < 36 * HOUR && wide <= fine + 12 * HOUR ? wide : null, from: Math.max(fine, Math.floor(now / START) * START) };
}
const STEP = 12 * HOUR; // minuit et midi, temps universel : le matin et le soir ici
export function snowTimes({ fine, wide, from }) {
  const end = Math.max(fine + FINE.reach, wide ? wide + WIDE.reach : 0);
  const times = [];
  for (let t = Math.floor(from / STEP) * STEP + STEP; t <= end; t += STEP) times.push(t);
  return times;
}
/** Totaux à ajouter puis à retrancher. Au-delà de 48 h : la fin du modèle fin, puis ce que le modèle mondial ajoute ensuite. */
export function snowParts({ fine, wide, from }, t) {
  const end = fine + FINE.reach;
  return [
    { spec: FINE, run: fine, t: Math.min(t, end), sign: 1 }, { spec: FINE, run: fine, t: from, sign: -1 },
    ...(t > end ? [{ spec: WIDE, run: wide, t, sign: 1 }, { spec: WIDE, run: wide, t: end, sign: -1 }] : []),
  ].filter((part) => part.t > part.run); // au début du calcul, le total vaut zéro
}

/** Une case du modèle mondial couvre plusieurs des nôtres : la moyenne des voisines efface les carrés. */
function smooth(values) {
  const along = (from, step, place, size) => from.map((_, i) => {
    let [sum, count] = [0, 0];
    for (let d = -2; d <= 2; d++) if (place(i) + d >= 0 && place(i) + d < size) { const weight = 3 - Math.abs(d); sum += weight * from[i + d * step]; count += weight; }
    return sum / count;
  });
  return along(along(values, 1, (i) => i % COLS, COLS), COLS, (i) => Math.floor(i / COLS), ROWS);
}
/** Millimètres d'eau. Une valeur impossible refuse la grille. */
export function packTotal(spec, buffer) {
  const values = parseTiff(buffer);
  if (!values.every((v) => v > -1 && v < 3000)) throw new Error('neige impossible');
  return spec === WIDE ? smooth(values) : values;
}
/** 1 mm d'eau donne environ 1 cm de neige. */
export const addSnow = (totals) => Float32Array.from({ length: COLS * ROWS }, (_, i) => Math.max(0, totals.reduce((sum, { values, sign }) => sum + sign * values[i], 0)));
