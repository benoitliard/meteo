// Pour les curieux : aurores boréales et comparaison des modèles. Lu pour tous les visiteurs, gardé en mémoire.
// Records et neige au sol : lus par le navigateur (public/climate.js), car ce serveur ne peut pas joindre api.weather.gc.ca.
import { HOME } from '../public/map.js';
import { MODELS } from './models.js';
import { download } from './rivers.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const EVERY = 30 * 60_000;
const LIFE = { kp: 12 * HOUR, temps: 12 * HOUR };
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
/* Aurores boréales : indice Kp prévu par la NOAA (domaine public), par tranches de trois heures. */
export const KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
export function parseKp(text) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('réponse inattendue');
  const list = rows.map(({ time_tag: time, kp }) => ({ t: Date.parse(`${time}Z`) / 1000, kp: finite(kp) })).filter(({ t, kp }) => Number.isFinite(t) && kp !== null && kp >= 0 && kp <= 9);
  if (!list.length) throw new Error('aucun indice Kp');
  return list;
}
const rad = (degrees) => degrees * Math.PI / 180;
/** Hauteur du soleil en degrés, à une fraction de degré près. */
export function sunAltitude(t, [lon, lat] = HOME) {
  const days = (t - 946728000) / DAY;
  const mean = rad(357.529 + 0.98560028 * days);
  const along = rad(280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean));
  const tilt = rad(23.439);
  const hour = rad(280.46062 + 360.98564737 * days + lon) - Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
  const rise = Math.asin(Math.sin(tilt) * Math.sin(along));
  return Math.asin(Math.sin(rad(lat)) * Math.sin(rise) + Math.cos(rad(lat)) * Math.cos(rise) * Math.cos(hour)) * 180 / Math.PI;
}
// Latitude comptée depuis le pôle magnétique (dipôle de 2025) : les aurores suivent celle-là, pas la latitude des cartes.
const MAGNETIC = Math.asin(Math.sin(rad(HOME[1])) * Math.sin(rad(80.8)) + Math.cos(rad(HOME[1])) * Math.cos(rad(80.8)) * Math.cos(rad(HOME[0] + 72.8))) * 180 / Math.PI;
// Bord sud de l'ovale selon la NOAA : 66,5 degrés à Kp 0, environ 2 degrés plus bas par point. Au nord, une aurore se voit encore à quelques degrés de là.
const edge = (kp) => 66.5 - 2.05 * kp;
const SEEN_FROM = 3; // prudent : une aurore faible ne se voit pas de plus loin
export const KP_NEEDED = Math.ceil((66.5 - SEEN_FROM - MAGNETIC) / 2.05);
/** « high » : haut dans le ciel ; « low » : bas vers le nord ; « none » : peu probables. */
export const chanceOf = (kp) => (MAGNETIC >= edge(kp) ? 'high' : MAGNETIC >= edge(kp) - SEEN_FROM ? 'low' : 'none');
const DARK = -9; // degrés : assez noir pour une aurore
const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', dateStyle: 'short' });
/** Le meilleur moment de chacune des trois prochaines nuits. */
export function nightsOf(list, now) {
  const nights = new Map();
  for (const { t, kp } of list) {
    const dark = [1.5, 0.5, 2.5].map((h) => t + h * HOUR).find((hour) => hour > now - HOUR && sunAltitude(hour) < DARK);
    if (dark === undefined) continue;
    const night = dayOf.format((dark - DAY / 2) * 1000); // la nuit porte le nom du soir
    if ((nights.get(night)?.kp ?? -1) < kp) nights.set(night, { t: dark, kp, chance: chanceOf(kp) });
  }
  return [...nights.values()].sort((a, b) => a.t - b.t).slice(0, 3);
}

/* Température à la même heure selon les quatre modèles d'Open-Meteo (CC-BY 4.0), et nuages du modèle canadien. */
export const TEMPS_URL = `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
  latitude: '47.44', longitude: '-70.51', hourly: 'temperature_2m,cloud_cover', models: MODELS.join(), timezone: 'GMT', timeformat: 'unixtime', forecast_days: '7',
})}`;
export function parseTemps(text) {
  const { hourly, hourly_units: units } = JSON.parse(text);
  if (!Array.isArray(hourly?.time) || !hourly.time.length) throw new Error('réponse inattendue');
  const temps = MODELS.map((model) => {
    if (units[`temperature_2m_${model}`] !== '°C') throw new Error('unité inattendue');
    return hourly[`temperature_2m_${model}`].map((v) => (finite(v) !== null && v > -70 && v < 55 ? v : null));
  });
  return { time: hourly.time, temps, clouds: hourly[`cloud_cover_${MODELS[0]}`] ?? [] };
}
/** 18 h, temps universel : le début de l'après-midi. */
export function afternoons({ time, temps }, now) {
  const at = time.map((t, i) => [t, i]).filter(([t]) => t >= now - HOUR && t % DAY === 18 * HOUR).slice(0, 5);
  return { days: at.map(([t]) => t), models: temps.map((list) => at.map(([, i]) => list[i] ?? null)) };
}

export function createCurious({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const known = {}; // nom -> { at, data }
  const read = async (url, type = 'application/') => (await download(fetcher, url, { timeout: 30_000, limit: 5_000_000, type })).toString('utf8');
  const READERS = {
    kp: async () => parseKp(await read(KP_URL)),
    temps: async () => parseTemps(await read(TEMPS_URL)),
  };
  /** Une source à la fois ; la panne de l'une ne touche pas les autres. */
  async function refresh() {
    let whole = true;
    for (const [name, load] of Object.entries(READERS)) {
      try { known[name] = { data: await load(), at: clock() }; } catch (error) { whole = false; log.error(`Curieux (${name}) :`, error.message); }
    }
    return whole;
  }
  let timer;
  let stopped = false;
  async function loop() {
    const whole = await refresh();
    if (!stopped) timer = setTimeout(loop, whole ? EVERY : EVERY / 3);
  }
  const fresh = (name) => (known[name] && clock() - known[name].at < LIFE[name] ? known[name].data : null);
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 4000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    /** Absent d'une source : `null`, donc inconnu. */
    view() {
      const now = clock();
      const [kp, temps] = ['kp', 'temps'].map(fresh);
      if (!kp && !temps) return null;
      const cloudsAt = (t) => finite(temps?.clouds[temps.time.indexOf(Math.round(t / HOUR) * HOUR)]);
      return { now, needed: KP_NEEDED, nights: kp && nightsOf(kp, now).map((night) => ({ ...night, clouds: cloudsAt(night.t) })), models: temps && afternoons(temps, now) };
    },
  };
}
