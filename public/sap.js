// Coulée des érables : une estimation d'après le gel de la nuit et le dégel du jour. Sans DOM : importé aussi par les tests.
// Seuils : Skinner, Chabot et DeGaetano 2010 (nuit sous −1,1 °C, jour au-dessus de 2,2 °C) ; Rapp et autres 2019, plus larges (nuit à 1,5 °C ou moins, jour à 1 °C ou plus).
/** Du 15 février au 30 avril. */
export const isSapSeason = (date) => { const day = (date.getMonth() + 1) * 100 + date.getDate(); return day >= 215 && day <= 430; };
/** L'érable à sucre pousse au sud du 49e parallèle, et pas aux Îles-de-la-Madeleine. */
export const hasMaples = ([lon, lat]) => lat < 49 && lon < -64;
/** `low` : la nuit qui précède le jour. Rend « likely », « maybe », « cold », « warm », ou null si une température manque. */
export function sapOf(low, high) {
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (low <= -1 && high >= 2) return 'likely';
  if (high < 1) return 'cold';
  return low <= 1 ? 'maybe' : 'warm';
}
export const SAP_WORDS = { likely: 'coulée probable', maybe: 'faible coulée possible', cold: 'trop froid le jour', warm: 'pas de gel la nuit' };

const DAY = 86400;
/** Une semaine d'après le bulletin (city.js) : [{ t: minuit UTC de la date, low, high, sap }]. `today` : la date d'ici, écrite pareil. `measured` : minimum de la dernière nuit à la station, que le bulletin ne dit plus. */
export function sapWeek(city, today, measured) {
  const first = Math.floor((city.issued - 9 * 3600) / DAY) * DAY; // émis avant 4 h, le bulletin commence la veille
  return city.days.map(({ day }, i) => {
    const t = first + i * DAY;
    const low = t === today ? measured : city.days[i - 1]?.night?.temp ?? null;
    const high = day?.temp ?? null;
    return { t, low, high, sap: sapOf(low, high) };
  }).filter(({ t, sap }) => t >= today && sap);
}
/** Minimum mesuré de 18 h la veille à 10 h, ou null. `midnight` : minuit ici, en secondes. */
export function lastNight(points, midnight) {
  const lows = (points ?? []).filter(({ t, tempMin }) => t >= midnight - 6 * 3600 && t <= midnight + 10 * 3600 && Number.isFinite(tempMin)).map(({ tempMin }) => tempMin);
  return lows.length ? Math.min(...lows) : null;
}
