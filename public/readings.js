// Mesures de la station, partagées par les blocs qui en ont besoin.
import { parseWeather } from './api.js';
import { createSource, get } from './source.js';

export const STALE = 15 * 60; // secondes sans nouvelle lecture avant d'avertir
export const period = { hours: 24 }; // période choisie pour le relevé
export const spanOf = (history) => Math.round((history.to - history.from) / 3600);
// Relue souvent : une nouvelle mesure du hub s'affiche presque aussitôt dans l'app ouverte.
export const readings = createSource({
  key: 'meteo-v3', every: 15, stamp: (data) => data.history?.to ?? null,
  load: get(() => `api/weather?hours=${period.hours}`, parseWeather),
  keep: (data) => data.station !== null && spanOf(data.history) === 24,
});

/** Pluie mesurée depuis une heure donnée, ou null si elle est inconnue ou si le pluviomètre peut geler. */
export function rainSince(from, now) {
  const { data } = readings.state;
  if (!data?.station || now - data.station.lastSeen > STALE || data.history.from > from) return null;
  const since = data.history.points.filter(({ t }) => t >= from - 1800);
  const rain = data.history.rain.filter(({ t }) => t >= from);
  if (!rain.length || !since.length || since.some(({ tempMin }) => tempMin === null || tempMin <= 0)) return null;
  return rain.reduce((sum, { amount }) => sum + amount, 0);
}
