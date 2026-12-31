// Données d'Environnement Canada, lues par le navigateur : le serveur ne peut pas joindre cette source.
// Sans DOM : importé aussi par les tests.
import { officialPart, parsePrecipitation } from './amounts.js';
import { labelOf, official, officialOf, tr } from './lang.js';

const API = 'https://api.weather.gc.ca/collections';
export const CITY_URL = `${API}/citypageweather-realtime/items/qc-165?f=json`; // Baie-Saint-Paul
export const ALERTS_URL = `${API}/weather-alerts/items?f=json&bbox=-70.52,47.43,-70.50,47.45`;
export const MARINE_URL = `${API}/marineweather-realtime/items/m0000091?f=json`; // Beauport à L'Isle-aux-Coudres
const GEOMET = 'https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0';
const LAYER = 'Radar_1km_SfcPrecipType'; // type et force des précipitations au sol
export const TIMES_URL = `${GEOMET}&request=GetCapabilities&layer=${LAYER}`;
const NEXT_LAYER = 'Radar_1km_RainPrecipRate-Extrapolation'; // échos du radar déplacés, environ 70 min d'avance
export const NEXT_TIMES_URL = `${GEOMET}&request=GetCapabilities&layer=${NEXT_LAYER}`;
const MINUTE = 60;

const seconds = (iso) => {
  const t = Date.parse(iso) / 1000;
  return Number.isFinite(t) ? t : null;
};
const fr = (value) => value?.fr ?? null; // la logique lit toujours le français, quelle que soit la langue affichée
const finite = (value) => (Number.isFinite(value) ? value : null);

// Codes d'icône d'Environnement Canada -> icônes de l'app.
const SKY = Object.entries({
  sunny: [0, 1], partly: [2, 3, 4, 5, 22], cloudy: [10], rain: [6, 11, 12, 13, 36], mix: [7, 15, 37],
  snow: [8, 16, 17, 18, 25, 26, 38, 40], freezing: [14], pellets: [27], storm: [9, 19, 39, 46, 47], tornado: [41, 42, 48], drizzle: [28], fog: [23, 24, 44, 45],
  night: [30, 31], partlyNight: [32, 33, 34, 35], windy: [43],
});
/** Ce que l'icône ne dit pas seule, du plus au moins dangereux : le premier trouvé est écrit. `true` : un simple risque est écrit aussi, avec « ? ». */
const HAZARDS = [
  ['Tornade', /tornade/i], ['Trombe', /trombe|entonnoir/i], ['Blizzard', /^(?!quasi).*blizzard/i], ['Verglas', /(?:pluie|bruine) verglaç/i, true],
  ['Grêle', /grêle/i, true], ['Orage', /orage/i, true], ['Poudrerie', /poudrerie|quasi.blizzard/i], ['Grésil', /grésil/i, true],
  ['Brouillard', /brouillard/i], ['Fumée', /fumée/i], ['Poussière', /poussière|sable/i], ['Brume', /brume(?! sèche)/i],
  ['Cristaux', /cristaux/i], ['Fondante', /fondante/i], ['Bruine', /^(?:possibilité de |faible |forte )*bruine/i],
];
const MILD = ['Fondante', 'Bruine']; // un genre de neige ou de pluie, pas un danger : la probabilité suffit
/** Icônes que le code officiel confond avec une autre. Le reste suit le code. */
const DRAWN = [
  ['tornado', /tornade|trombe|entonnoir/i], ['storm', /orage/i], ['freezing', /(?:pluie|bruine) verglaç/i], ['snowPellets', /neige.*grésil/i], ['pellets', /grésil|grêle/i],
  ['blowing', /poudrerie|blizzard/i], ['snow', /neige en grains/i],
];
/** Icône et mot d'une heure, lus dans le texte français du bulletin. « ? » : possible, sans être la prévision principale. */
export function hazardOf(condition) {
  const [main = '', ...others] = (condition ?? '').split('. ');
  const maybe = /^(?:possibilité|risque)/i.test(main);
  const [first = '', ...choices] = main.split(' ou '); // « neige ou grésil » : le second n'est pas sûr
  const wordOf = ([word, kind, risky]) => {
    if (kind.test(first) && (!maybe || MILD.includes(word))) return word === 'Grésil' && /mêlée?s? de grésil/i.test(first) ? '+ grésil' : word;
    if (word === 'Fondante' && kind.test(main)) return word;
    return risky && [first, ...choices, ...others].some((text) => kind.test(text)) ? `${word} ?` : null;
  };
  return { icon: DRAWN.find(([, kind]) => kind.test(main))?.[0] ?? null, word: HAZARDS.map(wordOf).find(Boolean) ?? null };
}
/** L'icône du bulletin ; le texte précise ce que le code confond. */
export const skyOf = (code, condition) => hazardOf(condition).icon ?? SKY.find(([, codes]) => codes.includes(code))?.[0] ?? null;

/** Lever et coucher du soleil publiés avec le bulletin, ou null s'il en manque un. */
function parseSun(riseSet) {
  const [rise, set] = [riseSet?.sunrise, riseSet?.sunset].map((value) => seconds(fr(value)));
  return rise !== null && set > rise ? { rise, set } : null;
}

export function parseCity(text) {
  const { forecastGroup, hourlyForecastGroup, riseSet } = JSON.parse(text).properties;
  const issued = seconds(fr(forecastGroup.timestamp));
  if (issued === null) throw new Error("heure d'émission absente");
  const days = [];
  for (const forecast of forecastGroup.forecasts.filter(Boolean)) {
    const name = fr(forecast.period?.textForecastName);
    const part = {
      name: labelOf(forecast.period?.textForecastName),
      temp: finite(fr(forecast.temperatures?.temperature?.[0]?.value)),
      sky: skyOf(forecast.abbreviatedForecast?.icon?.value, fr(forecast.abbreviatedForecast?.textSummary)),
      short: labelOf(forecast.abbreviatedForecast?.textSummary),
      text: officialOf(forecast.textSummary),
      ...officialPart(forecast, issued),
    };
    if (!name || !part.text) continue;
    const night = /soir|nuit/i.test(name);
    // La nuit complète le jour qui la précède ; en soirée, le bulletin commence par une nuit seule.
    if (night && days.length && !days.at(-1).night) days.at(-1).night = part;
    else days.push(night ? { night: part } : { day: part });
  }
  if (!days.length) throw new Error('aucune prévision');
  return {
    issued,
    days,
    sun: parseSun(riseSet),
    precipitation: forecastGroup.forecasts.filter(Boolean).map((forecast) => parsePrecipitation(forecast, issued)).filter(Boolean),
    hours: (hourlyForecastGroup?.hourlyForecasts ?? []).filter(Boolean).map((hour) => ({
      t: seconds(hour.timestamp),
      temp: finite(fr(hour.temperature?.value)),
      sky: skyOf(hour.iconCode?.value, fr(hour.condition)),
      hazard: hazardOf(fr(hour.condition)).word,
      condition: labelOf(hour.condition),
      french: fr(hour.condition),
      chance: finite(fr(hour.lop?.value)),
      wind: fr(hour.wind?.speed?.value) === 'Calme' ? 0 : finite(fr(hour.wind?.speed?.value)),
      gust: finite(fr(hour.wind?.gust?.value)),
      from: /^[NSEO]{1,3}$/.exec(fr(hour.wind?.direction?.value) ?? '')?.[0] ?? null, // « VR » : vent variable, sans direction
    })).filter(({ t, temp }) => t !== null && temp !== null),
  };
}

/**
 * Avis officiels. La licence interdit d'en changer le contenu : le texte est gardé tel quel.
 * Un avis incomplet reste montré : le taire ferait croire qu'il n'y en a pas.
 */
export function parseAlerts(text) {
  const read = (p, name) => p[`${name}_${official}`] || p[`${name}_fr`];
  return JSON.parse(text).features.map(({ id, properties: p }) => ({
    id: String(id ?? p.alert_code),
    name: read(p, 'alert_name') || read(p, 'alert_short_name') || tr('avis officiel'),
    text: read(p, 'alert_text'),
    color: p.risk_colour_en,
    colorName: p.risk_colour_fr && tr(p.risk_colour_fr),
    area: read(p, 'feature_name'),
    issued: seconds(p.publication_datetime),
    expires: seconds(p.expiration_datetime),
    ended: p.status_en === 'ended',
  }));
}

const SEVERITY = ['red', 'orange', 'yellow'];
const rank = ({ color }) => (SEVERITY.includes(color) ? SEVERITY.indexOf(color) : SEVERITY.length);
/** Avis en vigueur, du plus grave au moins grave. */
export const activeAlerts = (alerts, now) => (alerts ?? [])
  .filter((alert) => !alert.ended && (alert.expires === null || alert.expires > now)).sort((a, b) => rank(a) - rank(b));

/** Au-delà, ni un avis ni son absence n'est sûr. */
export const ALERT_CHECK = 15 * MINUTE;
export const verified = ({ at, failing }, now, life = ALERT_CHECK) => at !== null && !failing && now - at < life;

/** Un vieux bulletin dirait « aujourd'hui » pour un autre jour : il n'est plus montré. */
export const FORECAST_LIFE = 18 * 60 * MINUTE;
export const upcoming = (city, now) => (city && now - city.issued < FORECAST_LIFE
  ? { ...city, hours: city.hours.filter(({ t }) => t > now) } : null);

/**
 * Prévision de l'heure en cours à Baie-Saint-Paul, ou null. Elle remplace la station muette.
 * Les « conditions actuelles » du même bulletin ne servent pas : elles viennent de Cap Tourmente, parfois 10 degrés à côté.
 */
export function hourNow(city, now) {
  if (!city || now - city.issued >= FORECAST_LIFE) return null;
  const near = ({ t }) => Math.abs(t - now);
  const closest = city.hours.reduce((best, hour) => (!best || near(hour) < near(best) ? hour : best), null);
  return closest && near(closest) <= 60 * MINUTE ? closest : null;
}

/** Bulletin maritime de la zone. Vents en nœuds, dans le texte officiel. En hiver, la zone peut n'avoir aucun bulletin. */
export function parseMarine(text) {
  const data = marineOf(JSON.parse(text).properties);
  return { ...data, zone: data.zone ?? "Beauport à L'Isle-aux-Coudres" };
}
function marineOf({ area, lastUpdated, regularForecast, extendedForecast, warnings }) {
  if (!Array.isArray(regularForecast?.locations)) throw new Error('réponse inattendue');
  const place = regularForecast.locations[0];
  const now = place?.weatherCondition;
  return {
    zone: officialOf(area?.value),
    issued: seconds(regularForecast.issuedDatetimeUTC) ?? seconds(lastUpdated),
    note: officialOf(place?.statusStatement),
    period: officialOf(now?.periodOfCoverage),
    wind: officialOf(now?.wind),
    weather: officialOf(now?.weatherVisibility),
    air: officialOf(now?.airTemperature),
    next: (extendedForecast?.locations?.[0]?.weatherCondition?.forecastPeriods ?? [])
      .map((period) => ({ name: labelOf(period?.name), text: officialOf(period?.value) })).filter((period) => period.name && period.text),
    // Liste vide : aucun avertissement. Liste absente (null) : on ne sait pas.
    warnings: Array.isArray(warnings?.locations) ? warnings.locations.flatMap((location) => location?.events ?? []).filter(Boolean)
      .filter(({ status }) => !/termin|annul/i.test(fr(status) ?? ''))
      .map(({ name, status }) => ({ name: officialOf(name) ?? tr('Avertissement maritime'), status: officialOf(status) })) : null,
  };
}

/** Un bulletin de plus de 24 h n'est plus montré. */
export const marineForecast = (data, now) => (data && data.issued !== null && now - data.issued < 24 * 60 * MINUTE ? data : null);

/** Au-delà d'une heure, un avertissement maritime n'est plus affirmé. */
export const MARINE_CHECK = 60 * MINUTE;

/** Zones du fleuve et du golfe, d'amont en aval, puis les autres eaux du sud du Québec : les mêmes que dans Météo simple. */
export const ZONES_URL = `${API}/marineweather-realtime/items?f=json&limit=300&skipGeometry=true&bbox=-80,44.9,-56,63`;
const idsOf = (...list) => list.map((n) => `m${String(n).padStart(7, '0')}`);
export const RIVER = idsOf(49, 77, 75, 168, 91, 110, 199, 198, 141, 150, 13, 17, 18, 2, 5);
export const INLAND = idsOf(88, 56, 73, 101);
/** Une zone illisible n'abîme pas les autres : elle reste, avec des avertissements inconnus. */
export function parseZones(text) {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  const zones = features.filter(({ id }) => RIVER.includes(id) || INLAND.includes(id)).map(({ id, properties }) => {
    try {
      const zone = marineOf(properties);
      return { id, ...zone, zone: zone.zone ?? id };
    } catch { return { id, zone: id, issued: null, warnings: null, ...SILENT }; }
  });
  if (!zones.length) throw new Error('aucune zone');
  return zones;
}
const SILENT = { wind: null, weather: null, air: null, next: [] };
/** Zones à montrer, dans l'ordre demandé : un bulletin récent, ou un avertissement même sans bulletin. Un vieux bulletin est effacé. */
export const zonesOf = (zones, ids, now) => ids.flatMap((id) => zones.filter((zone) => zone.id === id)).flatMap((zone) => {
  if (marineForecast(zone, now) && (zone.wind || zone.weather || zone.air)) return [zone];
  return zone.warnings?.length ? [{ ...zone, issued: null, ...SILENT }] : [];
});
/** Avertissements des zones `ids`, réunis par nom : [nom, nombre de zones], le plus étendu d'abord. `silent` : zones absentes ou illisibles, qui ne permettent pas de dire « aucun ». */
export function countWarnings(zones, ids) {
  const counts = new Map();
  let silent = 0;
  for (const id of ids) {
    const warnings = zones.find((zone) => zone.id === id)?.warnings;
    if (!warnings) silent += 1;
    for (const name of new Set((warnings ?? []).map((one) => one.name))) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return { list: [...counts].sort((a, b) => b[1] - a[1]), silent };
}

export const FRAMES = 10; // environ une heure, par pas de 6 min

/** Heures offertes par le radar, les plus récentes à la fin. Une autre heure serait refusée. */
export function parseTimes(xml, most = FRAMES) {
  const range = xml.match(/<Dimension name="time"[^>]*>\s*([^<\s/]+)\/([^<\s/]+)\/PT(\d+)M\s*</);
  const [from, to, step] = range ? [seconds(range[1]), seconds(range[2]), range[3] * MINUTE] : [];
  if (!from || !to || !step || to < from) throw new Error('aucune heure');
  const times = [];
  for (let t = to; t >= from && times.length < most; t -= step) times.unshift(t);
  return times;
}

/** Extrapolation la plus récente : { run, times }, sans l'heure du calcul lui-même. */
export function parseNext(xml) {
  const run = seconds(xml.match(/<Dimension name="reference_time"[^>]*\bdefault="([^"]+)"/)?.[1]);
  const times = parseTimes(xml, 15).filter((t) => t > run);
  if (!run || !times.length) throw new Error('aucune extrapolation');
  return { run, times };
}

const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
const mapUrl = (layer, style, t, bbox) => `${GEOMET}&request=GetMap&layers=${layer}&styles=${style}&crs=EPSG:3857`
  + `&bbox=${bbox}&width=700&height=700&format=image/png&transparent=true&time=${iso(t)}`;
export const radarUrl = (t, bbox) => mapUrl(LAYER, 'SfcPrecipType_Dis_Fr', t, bbox);
export const nextUrl = (run, t, bbox) => `${mapUrl(NEXT_LAYER, 'Radar-Rain_Dis-14colors_Fr', t, bbox)}&dim_reference_time=${iso(run)}`;
