// Convertit une requête du hub (unités impériales) en lecture métrique.
import { normalizeHubId } from './config.js';

const fToC = (f) => (f - 32) * 5 / 9;
const mphToKmh = (v) => v * 1.609344;
const inToMm = (v) => v * 25.4;
const inHgToHpa = (v) => v * 33.8639;
const same = (v) => v;

// colonne -> [paramètres possibles, conversion, min, max] (bornes en unités d'origine)
const FIELDS = {
  temp_c: [['tempf', 'indoortempf'], fToC, -80, 160],
  humidity: [['humidity', 'indoorhumidity'], same, 0, 100],
  dewpoint_c: [['dewptf'], fToC, -120, 120],
  feels_c: [['feelslike'], fToC, -120, 200],
  wind_kmh: [['windspeedmph'], mphToKmh, 0, 250],
  gust_kmh: [['windgustmph'], mphToKmh, 0, 250],
  wind_dir: [['winddir'], same, 0, 360],
  pressure_hpa: [['baromin'], inHgToHpa, 15, 33],
  rain_day_mm: [['dailyrainin'], inToMm, 0, 100],
  uv: [['uvindex'], same, 0, 20],
  lux: [['lightintensity'], same, 0, 200000],
  strikes: [['strikecount'], same, 0, 1e9],
};

export const COLUMNS = Object.keys(FIELDS);

function number(params, names, min, max) {
  for (const name of names) {
    const text = params.get(name);
    if (text === null || text.trim() === '') continue;
    const value = Number(text);
    if (Number.isFinite(value) && value >= min && value <= max) return value;
  }
  return null;
}

function timestamp(text, now) {
  const match = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)$/.exec(text || '');
  const ts = match ? Date.parse(`${match[1]}T${match[2]}Z`) / 1000 : NaN;
  // L'horloge du hub peut dériver : hors d'une plage plausible, on prend l'heure du serveur.
  return ts > now - 86400 && ts < now + 300 ? ts : now;
}

/** Retourne null si la requête n'est pas une lecture exploitable. */
export function parseReading(params, now = Math.floor(Date.now() / 1000)) {
  const sensor = params.get('sensor') || '';
  const type = params.get('mt') || '';
  if (!/^\w{1,32}$/.test(sensor) || !/^\w{1,32}$/.test(type)) return null;

  // Capteur hors de portée : le hub envoie -40 °F et une humidité de 0 ou 1.
  // Toute la lecture est alors fausse, y compris la pluie à zéro.
  if (Number(params.get('tempf') ?? NaN) === -40 && Number(params.get('humidity') || 0) <= 1) return null;

  const reading = {
    ts: timestamp(params.get('dateutc'), now),
    hub: normalizeHubId(params.get('id')),
    sensor,
    type,
    battery: (params.get('sensorbattery') || params.get('battery') || '').slice(0, 16) || null,
    rssi: number(params, ['rssi'], 0, 100),
  };
  for (const [column, [names, convert, min, max]] of Object.entries(FIELDS)) {
    const value = number(params, names, min, max);
    reading[column] = value === null ? null : Math.round(convert(value) * 100) / 100;
  }
  return COLUMNS.some((column) => reading[column] !== null) ? reading : null;
}
