// Ciel ce soir : planètes visibles à l'œil nu depuis Baie-Saint-Paul, et heures où lire les nuages. Aucun appel réseau.
// Les planètes sont calculées avec Astronomy Engine (licence MIT) : https://github.com/cosinekitty/astronomy
import { Body, Equator, Horizon, Illumination, Observer, SearchRiseSet } from 'astronomy-engine';
import { HOME } from '../public/map.js';

const HOUR = 3600;
const STEP = 600;
const PLANETS = [[Body.Mercury, 'Mercure'], [Body.Venus, 'Vénus'], [Body.Mars, 'Mars'], [Body.Jupiter, 'Jupiter'], [Body.Saturn, 'Saturne']];
const LOWEST = 5; // degrés : plus bas, les montagnes et la brume cachent tout
const HERE = new Observer(HOME[1], HOME[0], 0);
/** Hauteur du soleil sous laquelle la planète ressort. Une planète brillante se voit dès le crépuscule. */
const duskFor = (magnitude) => (magnitude < -2.5 ? -4 : magnitude < 0 ? -7 : -10);
const dateOf = (t) => new Date(t * 1000);
/** Direction (0 = nord, 90 = est) et hauteur d'un astre, en degrés. */
function placeOf(body, t) {
  const { ra, dec } = Equator(body, dateOf(t), HERE, true, true);
  return Horizon(dateOf(t), HERE, ra, dec, 'normal');
}

/** La nuit en cours, entière, sinon la prochaine : du coucher au lever du soleil. */
export function nightAt(now) {
  const next = (direction, from) => SearchRiseSet(Body.Sun, HERE, direction, dateOf(from), 2).date.getTime() / 1000;
  const [rise, set] = [next(1, now), next(-1, now)];
  return rise < set ? { from: next(-1, now - 20 * HOUR), to: rise } : { from: set, to: next(1, set) };
}

/** `from` et `to` : quand la planète est visible. `best` : au plus haut, à `height` degrés, vers `towards`. `gone` : noms de celles déjà passées cette nuit. `hidden` : noms des autres. */
export function planetsOf({ from, to }, now = from) {
  const times = Array.from({ length: Math.floor((to - from) / STEP) + 1 }, (_, i) => from + i * STEP).map((t) => ({ t, sun: placeOf(Body.Sun, t).altitude }));
  const seen = [];
  const hidden = [];
  for (const [body, name] of PLANETS) {
    const magnitude = Illumination(body, dateOf((from + to) / 2)).mag;
    // La plus longue période sans interruption.
    let run = [];
    let longest = [];
    for (const { t, sun } of magnitude > 2 ? [] : times) {
      const { altitude, azimuth } = placeOf(body, t);
      run = sun < duskFor(magnitude) && altitude >= LOWEST ? [...run, { t, height: altitude, towards: azimuth }] : [];
      if (run.length > longest.length) longest = run;
    }
    if (longest.length < 3) { hidden.push(name); continue; }
    const top = longest.reduce((best, one) => (one.height > best.height ? one : best));
    seen.push({ name, from: longest[0].t, to: longest.at(-1).t, best: top.t, height: Math.round(top.height), towards: Math.round(top.towards), ease: easeOf(name, top.height, magnitude) });
  }
  return { seen: seen.filter((one) => one.to > now).sort((a, b) => a.from - b.from), gone: seen.filter((one) => one.to <= now).map(({ name }) => name), hidden };
}
export const easeOf = (name, height, magnitude) => (name === 'Mercure' || height < 10 ? 'hard' : magnitude < -1.5 ? 'bright' : 'easy');

/** Heures où lire les nuages : le début et la fin de la nuit, ou son milieu s'il en reste peu. */
export const cloudHours = ({ from, to }) => (to - from < 4 * HOUR ? [(from + to) / 2] : [from + 1.5 * HOUR, to - 1.5 * HOUR]);
