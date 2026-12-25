// Station de la Ville au quai de Baie-Saint-Paul. Elle mesure le fleuve depuis le zéro des cartes, comme les marées :
// la prédiction de Cap-aux-Corbeaux permet donc de reconnaître une sonde en panne.
import { heightAt } from '../public/tide.js';

export const WHARF = 'fleuve-saint-laurent-embouchure-riviere-du-gouffre';
export const WHARF_TIDE = 'cap-aux-corbeaux';
const TOO_LOW = 1; // m sous la prédiction : le vent n'abaisse pas autant le fleuve
const SAME = 0.015; // m : deux mesures identiques
const MOVED = 0.5; // m : une sonde figée ne suit pas une marée qui a bougé d'autant

/**
 * Mesures dans l'ordre -> les mêmes, avec `doubtful`. Trop bas ou figé : la sonde est en panne.
 * Le doute dure jusqu'à une mesure plausible et nettement différente : à marée basse, une sonde bloquée en bas semble juste.
 * Trop haut n'est jamais douteux en soi : ce peut être une onde de tempête.
 */
export function judge(readings, predicted) {
  let same = []; // hauteurs prédites depuis que la mesure n'a pas bougé
  let value = null;
  let fault = null; // dernier niveau douteux
  return readings.map(({ t, level }) => {
    const tide = heightAt(predicted, t);
    if (value === null || Math.abs(level - value) > SAME) { same = []; value = level; }
    if (tide !== null) same.push(tide);
    const bad = tide !== null && (level < tide - TOO_LOW || Math.max(...same) - Math.min(...same) >= MOVED);
    if (bad) fault = level;
    else if (tide !== null && fault !== null && Math.abs(level - fault) >= MOVED) fault = null;
    return { t, level, tide, doubtful: fault !== null };
  });
}

/** Sonde retirée le 25 décembre 2026, mais la Ville publie encore sa dernière valeur. */
export const REMOVED = Date.parse('2026-12-25T17:43:00Z') / 1000;
const BACK = 1; // m

/** Hors service jusqu'à ce que de nouvelles mesures suivent une marée qui bouge : une sonde testée à terre ne suffit pas. */
export function outOfService(judged, now) {
  if (now < REMOVED) return false;
  const levels = judged.filter((r) => r.t > REMOVED && !r.doubtful && r.tide !== null).map((r) => r.level);
  return judged.at(-1)?.doubtful !== false || !levels.length || Math.max(...levels) - Math.min(...levels) < BACK;
}

/** Mesures du quai depuis 24 h, jugées. */
export const wharfReadings = (store, now) => judge(store.riverReadings(WHARF, now - 24 * 3600), store.tide(`tide-${WHARF_TIDE}-wlp`));
