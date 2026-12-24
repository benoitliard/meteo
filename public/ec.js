// Données d'Environnement Canada, lues par le navigateur : le serveur ne peut pas joindre cette source.
// Sans DOM : importé aussi par les tests.
const API = 'https://api.weather.gc.ca/collections';
export const CITY_URL = `${API}/citypageweather-realtime/items/qc-165?f=json`; // Baie-Saint-Paul
export const ALERTS_URL = `${API}/weather-alerts/items?f=json&bbox=-70.52,47.43,-70.50,47.45`;
export const MARINE_URL = `${API}/marineweather-realtime/items/m0000091?f=json`; // Beauport à L'Isle-aux-Coudres
const MINUTE = 60;
const RETRY = 2 * MINUTE;
const TIMEOUT = 20_000;

const seconds = (iso) => {
  const t = Date.parse(iso) / 1000;
  return Number.isFinite(t) ? t : null;
};
const fr = (value) => value?.fr ?? null;
const finite = (value) => (Number.isFinite(value) ? value : null);

/**
 * Dernière réponse valide d'une source, gardée sur l'appareil. refresh() ne relit pas avant `maxAge` secondes.
 * state : { at: heure de lecture, data, failing }
 */
export function createReader(key, url, parse, maxAge, {
  fetcher = (...args) => fetch(...args), storage = globalThis.localStorage, clock = () => Date.now() / 1000,
} = {}) {
  const state = { at: null, data: null, failing: false };
  let tried = -Infinity;
  let busy = false;
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? 'null');
    if (saved) {
      Object.assign(state, saved);
      tried = saved.at;
    }
  } catch { /* copie illisible : on relit la source */ }

  async function refresh() {
    const age = clock() - tried;
    if (busy || (age >= 0 && age < (state.failing ? RETRY : maxAge))) return false;
    busy = true;
    tried = clock();
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT), credentials: 'omit' });
      if (!response.ok) throw new Error(response.status);
      const data = parse(await response.text());
      Object.assign(state, { at: clock(), data, failing: false });
      try { storage?.setItem(key, JSON.stringify({ at: state.at, data })); } catch { /* stockage plein ou refusé */ }
    } catch {
      state.failing = true;
    } finally {
      busy = false;
    }
    return true;
  }
  return { state, refresh };
}

// Codes d'icône d'Environnement Canada -> icônes de l'app.
const SKY = Object.entries({
  sunny: [0, 1], partly: [2, 3, 4, 5, 22], cloudy: [10], rain: [6, 11, 12, 13, 28, 36], mix: [7, 15, 37],
  snow: [8, 14, 16, 17, 18, 25, 26, 27, 38, 40], storm: [9, 19, 39, 41, 42, 46, 47, 48], fog: [23, 24, 44, 45],
  night: [30, 31], partlyNight: [32, 33, 34, 35], windy: [43],
});
export const skyOf = (code) => SKY.find(([, codes]) => codes.includes(code))?.[0] ?? null;

export function parseCity(text) {
  const { forecastGroup, hourlyForecastGroup } = JSON.parse(text).properties;
  const days = [];
  for (const forecast of forecastGroup.forecasts) {
    const name = fr(forecast.period.textForecastName);
    const part = {
      name,
      temp: finite(fr(forecast.temperatures?.temperature?.[0]?.value)),
      sky: skyOf(forecast.abbreviatedForecast?.icon?.value),
      short: fr(forecast.abbreviatedForecast?.textSummary),
      text: fr(forecast.textSummary),
    };
    if (!name || !part.text) continue;
    const night = /soir|nuit/i.test(name);
    // La nuit complète le jour qui la précède ; en soirée, le bulletin commence par une nuit seule.
    if (night && days.length && !days.at(-1).night) days.at(-1).night = part;
    else days.push(night ? { night: part } : { day: part });
  }
  if (!days.length) throw new Error('aucune prévision');
  return {
    issued: seconds(fr(forecastGroup.timestamp)),
    days,
    hours: (hourlyForecastGroup?.hourlyForecasts ?? []).map((hour) => ({
      t: seconds(hour.timestamp),
      temp: finite(fr(hour.temperature?.value)),
      sky: skyOf(hour.iconCode?.value),
      condition: fr(hour.condition),
      chance: finite(fr(hour.lop?.value)),
    })).filter(({ t, temp }) => t !== null && temp !== null),
  };
}

/** Avis officiels. La licence interdit d'en changer le contenu : le texte est gardé tel quel. */
export function parseAlerts(text) {
  return JSON.parse(text).features.map(({ id, properties: p }) => ({
    id,
    name: p.alert_name_fr,
    text: p.alert_text_fr,
    color: p.risk_colour_en,
    colorName: p.risk_colour_fr,
    area: p.feature_name_fr,
    issued: seconds(p.publication_datetime),
    expires: seconds(p.expiration_datetime),
    ended: p.status_en === 'ended',
  })).filter(({ name, text: body }) => name && body);
}

const SEVERITY = ['red', 'orange', 'yellow'];
const rank = ({ color }) => (SEVERITY.includes(color) ? SEVERITY.indexOf(color) : SEVERITY.length);
/** Avis en vigueur, du plus grave au moins grave. */
export const activeAlerts = (alerts, now) => (alerts ?? [])
  .filter((alert) => !alert.ended && alert.expires > now).sort((a, b) => rank(a) - rank(b));

/** Un vieux bulletin dirait « aujourd'hui » pour un autre jour : il n'est plus montré. */
export const FORECAST_LIFE = 18 * 60 * MINUTE;
export const upcoming = (city, now) => (city && now - city.issued < FORECAST_LIFE
  ? { ...city, hours: city.hours.filter(({ t }) => t > now) } : null);

/** Bulletin maritime de la zone. Vents en nœuds, dans le texte officiel. */
export function parseMarine(text) {
  const { area, regularForecast, extendedForecast, warnings } = JSON.parse(text).properties;
  const now = regularForecast.locations[0].weatherCondition;
  if (!fr(now.wind)) throw new Error('aucun bulletin');
  return {
    zone: fr(area.value),
    issued: seconds(regularForecast.issuedDatetimeUTC),
    period: fr(now.periodOfCoverage),
    wind: fr(now.wind),
    weather: fr(now.weatherVisibility),
    air: fr(now.airTemperature),
    next: (extendedForecast?.locations?.[0]?.weatherCondition?.forecastPeriods ?? [])
      .map(({ name, value }) => ({ name: fr(name), text: fr(value) })).filter((period) => period.name && period.text),
    warnings: (warnings?.locations ?? []).flatMap(({ events }) => events ?? [])
      .map(({ name, status }) => ({ name: fr(name), status: fr(status) }))
      .filter(({ name, status }) => name && !/termin|annul/i.test(status ?? '')),
  };
}

/** Les avertissements maritimes n'ont pas d'heure de fin : sans lecture récente, on ne les affirme plus. */
export const MARINE_CHECK = 60 * MINUTE;
export function marineState({ data, at }, now) {
  if (!data || now - data.issued > 24 * 60 * MINUTE) return null;
  return { ...data, verified: now - at < MARINE_CHECK };
}
