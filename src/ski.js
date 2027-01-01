// Montagnes de ski proches : météo d'Open-Meteo (CC-BY 4.0), et pistes ouvertes lues sur le site des stations qui le permettent.
// Neige à venir et neige au sol : lues sur meteosimple.org, le projet frère, pour que les deux sites donnent les mêmes chiffres. En panne, Open-Meteo prend le relais.
// Une lecture pour tous les visiteurs, gardée en mémoire. Rien n'est lu hors saison.
// Vérifié le 26 décembre 2026 pour chaque site lu : robots.txt n'interdit pas la page, et aucun texte trouvé ne réserve son contenu.
// Mont-Sainte-Anne, Stoneham, le Massif du Sud, Saint-Raymond et le Mont Orignal : seulement un lien.
import { COVERS, MOUNTAINS, RUNS_FRESH, isSkiSeason } from '../public/hills.js';
import { CENTRES, nordicNow } from '../public/nordic.js';
import { NORDIC_SITES, plannedDay } from './nordic.js';
import { download } from './rivers.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const EVERY = 60 * 60_000;
const LIFE = 12 * HOUR;
const AMOUNTS_LIFE = 3 * HOUR; // plus vieux, « à partir de maintenant » devient faux

/** `at` : repère dans la page ; le texte est lu après lui, sur `reach` caractères. `count` nomme les pistes autant que possible. */
const AFTER = /(\d{1,3}) ?\/ ?(\d{1,3})/;
export const SITES = [
  { mountain: 'Le Massif de Charlevoix', url: 'https://www.lemassif.com/fr', at: 'Pistes ouvertes</div>', reach: 300, count: AFTER },
  { mountain: 'Mont Grand-Fonds', url: 'https://montgrandfonds.com/fr/live', at: 'Ski Alpin', reach: 1500, planned: plannedDay, count: /Pistes \((\d{1,3}) ?\/ ?(\d{1,3})\)/ },
  { mountain: 'Le Relais', url: 'https://www.skirelais.com/', at: 'Pistes de jour</span>', reach: 200, count: AFTER },
  { mountain: 'Mont Édouard', url: 'https://www.montedouard.com/fr/conditions-de-montagne', at: 'Secteur Alpin</strong>', reach: 600, count: /(\d{1,3}) ?\/ ?(\d{1,3}) pistes ouvertes/ },
  { mountain: 'Mont-Bélu', url: 'https://www.montbelu.com/conditions', at: '<strong>Pistes</strong>', reach: 120, count: AFTER, snow: /(\d{1,3}(?:[.,]\d)?) ?cm \/ 24 h/i },
];

const textOf = (part) => part.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ').replace(/^[^<]*>|<[^>]*(?:>|$)/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&(?:eacute|#xE9);/gi, 'é').replace(/&(?:egrave|#xE8);/gi, 'è').replace(/\s+/g, ' ');
/** Null si la page a changé : un compte douteux ne s'affiche pas. */
export function runsIn(body, { at, reach, count }) {
  const place = body.indexOf(at);
  if (place < 0) return null;
  const found = textOf(body.slice(place + at.length, place + reach)).match(count);
  const [open, total] = [Number(found?.[1]), Number(found?.[2])];
  return found && total >= 5 && total <= 200 && open <= total ? { open, total } : null;
}
const FELL = /(?<!prochaines )24 ?h(?:eures)? ?:? ?(\d{1,3}(?:[.,]\d)?) ?cm/i;
const COVER = new RegExp(`couverture ?:? ?(${Object.keys(COVERS).join('|')})(?!\\p{L})`, 'iu');
/** Premier extrait qui répond, autour de chaque `word`. Nettoyer la page entière coûterait trop de calcul. */
function near(body, word, before, after, wanted) {
  for (const { index } of body.matchAll(word)) {
    const found = textOf(body.slice(Math.max(0, index - before), index + after)).match(wanted)?.[1];
    if (found) return found;
  }
  return null;
}
/** Neige des 24 dernières heures (cm) et couverture, dans les mots de la station. Null : la page ne le dit pas. */
export function stateIn(body, { snow = FELL }) {
  const fell = near(body, /24 ?h|24 derni/gi, 500, 900, snow);
  const cm = fell === null ? null : Number(fell.replace(',', '.'));
  return { snow: cm !== null && cm <= 150 ? cm : null, cover: near(body, /couverture/gi, 0, 1200, COVER)?.toLowerCase() ?? null };
}
/** Station d'Environnement Canada à 2 km du Massif. Aucune autre montagne n'a de mesure aussi proche. */
const GAUGES = { 'Le Massif de Charlevoix': 'Charlevoix' };
/**
 * Faux si la neige annoncée dépasse de loin ce qui est mesuré à côté depuis 24 h : la page garde parfois le chiffre d'une tempête finie
 * (27 cm affichés le soir du 30 décembre 2026, 1,3 mm mesuré). Large exprès : 3 cm par mm d'eau, ou la hausse au sol, plus 5 cm. Sans mesure, vrai.
 */
export function believable(cm, station) {
  const water = station?.water?.values[0] ?? null;
  return cm === null || water === null || cm <= Math.max(3 * water, station.snow?.values[0] ?? 0) + 5;
}
/** De 5 h à 22 h, heure de l'Est : la nuit, les pistes ne changent pas. */
export const isReading = (now) => { const hour = new Date((now - 5 * HOUR) * 1000).getUTCHours(); return isSkiSeason(now) && hour >= 5 && hour <= 22; };

export const SKI_URL = `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
  latitude: MOUNTAINS.map(({ at }) => at[1]).join(), longitude: MOUNTAINS.map(({ at }) => at[0]).join(), hourly: 'temperature_2m,wind_speed_10m,snowfall',
  models: 'gem_seamless', timezone: 'GMT', timeformat: 'unixtime', forecast_days: '9',
})}`;
const between = (list, low, high) => list.map((v) => (typeof v === 'number' && v >= low && v <= high ? v : null));
/** Une prévision par montagne, dans l'ordre de MOUNTAINS. */
export function parseSki(text) {
  const places = JSON.parse(text);
  if (!Array.isArray(places) || places.length !== MOUNTAINS.length) throw new Error('réponse inattendue');
  return places.map(({ hourly, hourly_units: units }) => {
    if (units?.temperature_2m !== '°C' || units.wind_speed_10m !== 'km/h' || units.snowfall !== 'cm') throw new Error('unité inattendue');
    if (!hourly.time?.length) throw new Error('aucune heure');
    return { time: hourly.time, temps: between(hourly.temperature_2m, -70, 55), winds: between(hourly.wind_speed_10m, 0, 300), snow: between(hourly.snowfall, 0, 60).map((v) => (v === null ? null : v / 0.7)) }; // Open-Meteo compte 0,7 cm par mm d'eau ; nos cartes de neige, 1 cm
  });
}
export const AMOUNTS_URL = 'https://meteosimple.org/api/ski';
/** « 35 cm » ou « moins de 1 cm » -> nombre ; tout autre texte -> null. */
const cmOf = (text) => { const found = /^(moins de )?(\d{1,3}(?:,\d)?)\scm$/.exec(text ?? ''); return !found ? null : found[1] ? 0.5 : Number(found[2].replace(',', '.')); };
/** Neige par montagne : { soon (3 jours), later (7 jours), ground: { cm, km } ou null }. Une montagne absente manque. */
export function parseAmounts(text) {
  const features = JSON.parse(text)?.marks?.features;
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  const found = new Map(MOUNTAINS.flatMap(({ name }) => {
    const p = features.find(({ properties }) => properties?.head === name)?.properties;
    const value = (label) => cmOf(p?.rows?.find?.(([one]) => one === label)?.[1]);
    const [soon, later] = [value('D’ici 3 jours'), value('D’ici 7 jours')];
    const ground = /^Neige au sol : (.+), mesurée à (\d{1,2}) km$/.exec(p?.more ?? '');
    const depth = cmOf(ground?.[1]);
    return soon === null && later === null ? [] : [[name, { soon, later, ground: depth === null ? null : { cm: depth, km: Number(ground[2]) } }]];
  }));
  if (!found.size) throw new Error('aucune quantité lisible');
  return found;
}
/** L'heure à montrer : 13 h (18 h, temps universel), aujourd'hui, puis demain dès 16 h. */
export const skiHour = (now) => Math.ceil((now - 21 * HOUR) / DAY) * DAY + 18 * HOUR;
/** Neige des `days` prochains jours. Une heure absente ne compte pas pour zéro. */
export function snowWithin({ time, snow }, now, days) {
  const from = Math.floor(now / HOUR) * HOUR; // chaque valeur couvre l'heure qui finit
  const hours = snow.filter((_, i) => time[i] > from && time[i] <= from + days * DAY);
  return hours.length === days * 24 && hours.every((v) => v !== null) ? Math.round(hours.reduce((a, b) => a + b, 0) * 10) / 10 : null;
}

/** `fallen` : la neige et l'eau mesurées autour (createFallen). */
export function createSki({ fallen = null, worker = '', fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let weather = null; // { at, places }
  let amounts = null; // { at, found }
  const runs = new Map(); // montagne -> { open, total, t, snow, cover, planned: minuit du jour prévu, ou null }
  const nordic = new Map(); // centre de ski de fond -> état lu sur son site
  async function refresh() {
    const now = clock();
    if (!isSkiSeason(now)) return true;
    let whole = true;
    const fail = (name, error) => { whole = false; log.error(`Ski (${name}) :`, error.message); };
    try {
      const body = await download(fetcher, SKI_URL, { timeout: 30_000, limit: 2_000_000, type: 'application/json' });
      weather = { at: clock(), places: parseSki(body.toString('utf8')) };
    } catch (error) { fail('météo', error); }
    try {
      const body = await download(fetcher, AMOUNTS_URL, { timeout: 30_000, limit: 2_000_000, type: 'application/json' });
      amounts = { at: clock(), found: parseAmounts(body.toString('utf8')) };
    } catch (error) { fail('neige à venir', error); }
    // Une page illisible garde l'ancien compte, qui finit par expirer.
    const pages = new Map(); // le Mont Grand-Fonds a ses deux skis sur la même page
    const read = async ({ url, relay = null, type = 'text/html' }) => {
      if (!pages.has(url)) pages.set(url, (await download(fetcher, worker && relay ? worker + relay : url, { timeout: worker && relay ? 65_000 : 30_000, limit: 3_000_000, type })).toString('utf8'));
      return pages.get(url);
    };
    for (const site of isReading(now) ? SITES : []) {
      try {
        const body = await read(site);
        const found = runsIn(body, site);
        if (!found) throw new Error('compte introuvable');
        const planned = site.planned?.(body, clock()) ?? null;
        runs.set(site.mountain, { ...found, t: clock(), planned, ...(planned === null ? stateIn(body, site) : { snow: null, cover: null }) }); // une prévision ne dit rien de la neige tombée
      } catch (error) { log.error(`Ski (${site.mountain}) :`, error.message); } // relu à la prochaine heure, sans insister
    }
    for (const site of isReading(now) ? NORDIC_SITES : []) {
      try {
        const body = await read(site);
        nordic.set(site.centre, { ...site.parse(body, clock()), read: clock() });
      } catch (error) { log.error(`Ski de fond (${site.centre}) :`, error.message); }
    }
    return whole;
  }
  let timer;
  let stopped = false;
  async function loop() {
    const whole = await refresh();
    if (!stopped) timer = setTimeout(loop, whole ? EVERY : EVERY / 6);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 6000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    /** `nordic` : centre de ski de fond -> état ; un centre inconnu ou trop vieux manque. `hills` : null hors saison. `weather` : faux si la météo est inconnue ; les pistes peuvent l'être quand même. */
    view() {
      const now = clock();
      if (!isSkiSeason(now)) return { now, hour: null, weather: false, hills: null, nordic: {} };
      const places = weather && now - weather.at < LIFE ? weather.places : null;
      const fresh = (last) => last && now - last.t < RUNS_FRESH && (last.planned === null || now - last.planned < DAY);
      const centres = Object.fromEntries(CENTRES.flatMap(({ name }) => { const one = nordicNow(nordic.get(name), now); return one ? [[name, one]] : []; }));
      if (!places && ![...runs.values()].some(fresh) && !Object.keys(centres).length) return null;
      const shared = amounts && now - amounts.at < AMOUNTS_LIFE ? amounts.found : new Map();
      const hour = skiHour(now);
      const stations = fallen?.view()?.stations ?? [];
      const checked = (name, last) => (believable(last.snow, stations.find((one) => one.name === GAUGES[name])) ? last : { ...last, snow: null });
      return { now, hour, weather: Boolean(places), nordic: centres, hills: MOUNTAINS.map(({ name }, i) => {
        const place = places?.[i];
        const at = place ? place.time.indexOf(hour) : -1;
        const last = runs.get(name);
        const snow = shared.get(name);
        return {
          name, temp: place?.temps[at] ?? null, wind: place?.winds[at] ?? null, 
          soon: snow?.soon ?? (place ? snowWithin(place, now, 3) : null), later: snow?.later ?? (place ? snowWithin(place, now, 7) : null), ground: snow?.ground ?? null,
          runs: fresh(last) ? checked(name, last) : null,
        };
      }) };
    },
  };
}
