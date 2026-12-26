// Pour les curieux : records du jour, neige au sol, aurores boréales et comparaison des modèles. Lu pour tous les visiteurs, gardé en mémoire.
import { kmBetween } from '../public/energy.js';
import { HOME } from '../public/map.js';
import { MODELS } from './models.js';
import { download } from './rivers.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const EVERY = 30 * 60_000;
const NEAR_RECORD = 60; // km
const NEAR_GROUND = 60;
const LIFE = { ground: 3 * HOUR, kp: 12 * HOUR, temps: 12 * HOUR };
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const featuresOf = (text) => {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  return features.flatMap(({ properties: p, geometry }) => { const at = geometry?.coordinates?.slice(0, 2); return p && at?.length === 2 && at.every(Number.isFinite) ? [{ p, away: kmBetween(HOME, at), at }] : []; })
    .sort((a, b) => a.away - b.away);
};

/* Records quotidiens d'Environnement Canada : des stations « virtuelles », qui mettent bout à bout les stations d'une même ville. `day` : « 12-26 ». */
export const recordsUrl = (kind, day) => `https://api.weather.gc.ca/collections/ltce-${kind}/items?${new URLSearchParams({
  f: 'json', limit: '1000', PROVINCE_CODE: 'QC', LOCAL_MONTH: String(Number(day.slice(0, 2))), LOCAL_DAY: String(Number(day.slice(3))),
})}`;
const mark = (p, name) => { const [value, year] = [finite(p[name]), finite(p[`${name}_YR`])]; return value === null || year === null ? null : { value, year }; };
/** Records de la station la plus proche, ou null si aucune n'est assez proche. */
export function parseRecords(temperature, snowfall) {
  const all = featuresOf(temperature);
  if (!all.length) throw new Error('aucun record');
  const found = all.find(({ p, away }) => away <= NEAR_RECORD && (mark(p, 'RECORD_HIGH_MAX_TEMP') || mark(p, 'RECORD_LOW_MIN_TEMP')));
  if (!found) return null;
  const since = [found.p.MAX_TEMP_RECORD_BEGIN, found.p.MIN_TEMP_RECORD_BEGIN].map((text) => Number.parseInt(text, 10)).filter(Number.isFinite);
  const snow = featuresOf(snowfall).find(({ at }) => at.join() === found.at.join());
  const most = snow && mark(snow.p, 'RECORD_SNOWFALL');
  return { away: Math.round(found.away), since: since.length ? Math.max(...since) : null, high: mark(found.p, 'RECORD_HIGH_MAX_TEMP'), low: mark(found.p, 'RECORD_LOW_MIN_TEMP'), snow: most?.value > 0 ? most : null };
}

/* Neige au sol : relevé automatique, comparé à la même heure hier. */
export const groundUrl = (t) => `https://api.weather.gc.ca/collections/swob-realtime/items?${new URLSearchParams({
  f: 'json', limit: '500', bbox: '-71.6,46.7,-69.4,48.2', datetime: new Date(t * 1000).toISOString().replace('.000', ''),
  properties: ['avg_snw_dpth_pst5mts', 'avg_snw_dpth_pst5mts-qa', 'snw_dpth', 'snw_dpth-qa'].join(),
})}`;
function depths(text) {
  return featuresOf(text).flatMap(({ p, at, away }) => {
    // Une valeur jugée mauvaise par la source (qualité 0 ou moins) ne sert pas.
    const cm = ['avg_snw_dpth_pst5mts', 'snw_dpth'].map((name) => ((finite(p[`${name}-qa`]) ?? 100) > 0 ? finite(p[name]) : null)).find((value) => value !== null) ?? null;
    return cm !== null && cm > -3 && cm < 600 ? [{ cm: Math.max(0, cm), away, key: at.map((v) => v.toFixed(2)).join() }] : [];
  });
}
/** { cm, change, away } de la station la plus proche. `change` : null sans relevé d'hier. */
export function parseGround(today, yesterday) {
  const here = depths(today).find(({ away }) => away <= NEAR_GROUND);
  if (!here) throw new Error('aucune hauteur de neige proche');
  const before = depths(yesterday).find(({ key }) => key === here.key);
  return { cm: Math.round(here.cm), change: before ? Math.round(here.cm - before.cm) : null, away: Math.round(here.away) };
}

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
  const known = {}; // nom -> { at, data } ; les records ont aussi { day }
  const today = () => dayOf.format(clock() * 1000).slice(5);
  const read = async (url, type = 'application/') => (await download(fetcher, url, { timeout: 30_000, limit: 5_000_000, type })).toString('utf8');
  const READERS = {
    records: async () => {
      if (known.records?.day === today()) return known.records.data;
      return parseRecords(await read(recordsUrl('temperature', today())), await read(recordsUrl('snowfall', today())));
    },
    ground: async () => { const t = Math.floor((clock() - HOUR / 3) / HOUR) * HOUR; return parseGround(await read(groundUrl(t)), await read(groundUrl(t - DAY))); },
    kp: async () => parseKp(await read(KP_URL)),
    temps: async () => parseTemps(await read(TEMPS_URL)),
  };
  /** Une source à la fois ; la panne de l'une ne touche pas les autres. */
  async function refresh() {
    let whole = true;
    for (const [name, load] of Object.entries(READERS)) {
      const day = today();
      try { known[name] = { data: await load(), at: clock(), day }; } catch (error) { whole = false; log.error(`Curieux (${name}) :`, error.message); }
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
    /** Absent d'une source : `null`, donc inconnu. `records.none` : aucune station proche. */
    view() {
      const now = clock();
      const [ground, kp, temps] = ['ground', 'kp', 'temps'].map(fresh);
      const records = known.records?.day === today() ? known.records.data ?? { none: true } : null;
      if (!records && !ground && !kp && !temps) return null;
      const cloudsAt = (t) => finite(temps?.clouds[temps.time.indexOf(Math.round(t / HOUR) * HOUR)]);
      return { now, records, ground, needed: KP_NEEDED, nights: kp && nightsOf(kp, now).map((night) => ({ ...night, clouds: cloudsAt(night.t) })), models: temps && afternoons(temps, now) };
    },
  };
}
