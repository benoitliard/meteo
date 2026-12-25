// Qualité de l'air à Baie-Saint-Paul : la cote air santé canadienne, estimée avec le modèle européen CAMS (Copernicus),
// lu chez Open-Meteo (CC-BY 4.0) pour tous les visiteurs. Aucune station officielle n'est plus proche que Québec, à 87 km.
import { download } from './rivers.js';

const HOUR = 3600;
const EVERY = 30 * 60_000;
const LIFE = 12 * HOUR; // sans lecture réussie, la qualité de l'air devient inconnue
const GASES = ['ozone', 'nitrogen_dioxide', 'pm2_5'];
export const AIR_URL = `https://air-quality-api.open-meteo.com/v1/air-quality?${new URLSearchParams({
  latitude: '47.44', longitude: '-70.51', hourly: GASES.join(), timezone: 'GMT', timeformat: 'unixtime', past_days: '1', forecast_days: '3',
})}`;

// µg/m³ -> ppb, à 25 °C
const O3 = 1.96;
const NO2 = 1.88;
/** Formule publiée par Environnement Canada : moyennes sur 3 h, gaz en ppb, particules en µg/m³. */
export const airIndex = (ozone, nitrogen, particles) => (10 / 10.4) * 100
  * (Math.expm1(0.000537 * (ozone / O3)) + Math.expm1(0.000871 * (nitrogen / NO2)) + Math.expm1(0.000487 * particles));

/** [[heure en s, cote entière, 1 au moins], ...]. Une heure sans ses trois mesures complètes n'a pas de cote. */
export function parseAir(text) {
  const { hourly, hourly_units: units } = JSON.parse(text);
  const { time } = hourly;
  if (!Array.isArray(time) || !time.every(Number.isFinite) || GASES.some((name) => units[name] !== 'μg/m³' || hourly[name].length !== time.length)) throw new Error('réponse inattendue');
  const values = time.flatMap((t, i) => {
    const means = GASES.map((name) => {
      const last = hourly[name].slice(Math.max(0, i - 2), i + 1);
      return last.length === 3 && last.every((v) => Number.isFinite(v) && v >= 0) ? (last[0] + last[1] + last[2]) / 3 : NaN;
    });
    const index = airIndex(...means);
    return Number.isFinite(index) ? [[t, Math.max(1, Math.round(index))]] : [];
  });
  if (!values.length) throw new Error('aucune valeur');
  return values;
}

export function createAir({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let shown = null; // { at, hours }
  async function refresh() {
    try {
      const body = await download(fetcher, AIR_URL, { timeout: 30_000, limit: 200_000, type: 'application/json' });
      shown = { at: clock(), hours: parseAir(body.toString('utf8')) };
    } catch (error) { log.error("Qualité de l'air :", error.message); }
  }
  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, shown ? EVERY : EVERY / 10);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    /** De l'heure en cours aux 12 suivantes, ou null : l'app garde sa copie sans dépasser cette durée. */
    view() {
      const now = clock();
      const hours = shown && now - shown.at < LIFE ? shown.hours.filter(([t]) => t > now - HOUR && t <= now + 12 * HOUR) : [];
      return hours.length ? { hours } : null;
    },
  };
}
