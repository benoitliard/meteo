// Lecture d'une marée à un instant donné. Sans DOM : importé aussi par les tests.
import { locale, tr } from './lang.js';
export const OLD_MEASURE = 45 * 60; // s : au-delà, la mesure ne dit plus le niveau actuel
const OLD_CITY = 90 * 60; // s : la Ville publie parfois une seule mesure par heure
const STEP = 15 * 60;

/** Hauteur prédite à l'instant t, entre deux points voisins ; null hors de la courbe. */
export function heightAt(points, t) {
  const i = points.findIndex(([time]) => time >= t);
  if (i < 0) return null;
  if (points[i][0] === t) return points[i][1];
  if (i === 0 || points[i][0] - points[i - 1][0] > 2 * STEP) return null;
  const [[t0, v0], [t1, v1]] = [points[i - 1], points[i]];
  return v0 + ((t - t0) / (t1 - t0)) * (v1 - v0);
}

/** Mesure la plus proche de l'instant t, à un demi-pas près : la Ville ne mesure pas à heure fixe. */
export function measureAt(points, t) {
  let best = null;
  for (const point of points) if (Math.abs(point[0] - t) <= STEP / 2 && (!best || Math.abs(point[0] - t) < Math.abs(best[0] - t))) best = point;
  return best?.[1] ?? null;
}

export function tideState(station, now) {
  const coming = station.extremes.filter(({ t }) => t > now);
  const last = station.measured.at(-1);
  let measure = null;
  if (last) {
    const [t, v] = last;
    const predicted = heightAt(station.predicted, t);
    measure = { t, v, gap: predicted === null ? null : v - predicted, old: now - t > (station.city ? OLD_CITY : OLD_MEASURE) };
  }
  return {
    rising: coming.length ? coming[0].high : null, // vers une pleine mer, l'eau monte
    height: heightAt(station.predicted, now),
    next: coming.slice(0, 2),
    measure,
  };
}

/** « aujourd'hui », « demain » ou le jour, selon la date locale et non selon le nombre d'heures. */
export function dayWord(t, now, timeZone) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days = (Date.parse(date.format(t * 1000)) - Date.parse(date.format(now * 1000))) / 86400e3;
  if (days === 0) return tr("aujourd'hui");
  if (days === 1) return tr('demain');
  return new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long' }).format(t * 1000);
}
