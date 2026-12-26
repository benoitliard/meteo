// Radar, vent et quantités de pluie et de neige d'Environnement Canada, lus d'avance pour tous les visiteurs.
// Ce serveur ne peut pas joindre cette source : il passe par le Worker Cloudflare (dossier worker/).
// Tout reste en mémoire. Sans Worker, ou en panne, l'app lit elle-même la source.
import { amountUrl, keysFor, needed, outlookUrl, parseAmount, parseOutlook, planHour, runOf } from '../public/amounts.js';
import { NEXT_TIMES_URL, TIMES_URL, nextUrl, parseCity, parseNext, parseTimes, radarUrl, upcoming } from '../public/ec.js';
import { VIEWS } from '../public/map.js';
import { WIND_TIMES_URL, packWind, parseTiff, parseWindTimes, windUrl } from '../public/wind.js';
import { download } from './rivers.js';

const SOURCE = 'https://geo.weather.gc.ca';
const EVERY = 2 * 60_000;
const TIMEOUT = 65_000; // la source prend parfois 40 s ; le Worker abandonne à 60 s
const TOGETHER = 3; // la source interdit les rafales
const RUN = 6 * 3600;
const CHECK = 10 * 60; // s entre deux recherches d'un nouveau calcul
const WIND_LIFE = 24 * 3600;
const NEXT_LIFE = 30 * 60; // s depuis le calcul de l'extrapolation
const RADAR_LIFE = 12 * 60; // s sans lecture réussie : l'app essaie alors elle-même

export function createForecast({ worker = '', fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const read = (url, type = '', limit = 1_000_000) => download(fetcher, url.replace(SOURCE, worker), { timeout: TIMEOUT, limit, type });
  const text = async (url) => (await read(url)).toString('utf8');

  /** Lit chaque clé, trois à la fois. Une erreur arrête la suite ; ce qui est lu reste. */
  async function readAll(keys, work) {
    const queue = [...keys];
    let failure = null;
    await Promise.all(Array.from({ length: TOGETHER }, async () => {
      while (queue.length && !failure) {
        try { await work(queue.shift()); } catch (error) { failure = error; }
      }
    }));
    if (failure) throw failure;
  }

  let hourly = { issued: null, run: null, values: {} };
  // Un modèle publie un calcul environ toutes les 12 h. Le cache dure jusqu'au suivant, jamais plus.
  const models = [['chance']].map((names) => ({ names, current: null, next: null, checked: -Infinity }));
  async function readDay(key) {
    const body = await text(outlookUrl(key));
    return { value: parseOutlook(body), run: /"dim_reference_time"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? null };
  }
  async function refreshModel(model, wanted) {
    const keys = wanted.filter((key) => model.names.includes(key.split(' ')[0]));
    const lacking = (copy) => keys.filter((key) => !(key in (copy?.values ?? {})));
    if (!keys.length || (!model.next && !lacking(model.current).length && clock() - model.checked < CHECK)) return;
    // Une première valeur dit quel calcul est publié. Certaines heures n'ont aucune réponse.
    let run = null;
    for (const key of keys.slice(0, 3)) if ((run = (await readDay(key)).run)) break;
    if (!run) throw new Error('calcul inconnu');
    model.checked = clock();
    if (run === model.current?.run) model.next = null;
    else if (run !== model.next?.run) model.next = { run, values: {} };
    const copy = model.next ?? model.current;
    model.current ??= copy; // première lecture : chaque valeur sert dès son arrivée
    await readAll(lacking(copy), async (key) => {
      const day = await readDay(key);
      if (day.run && day.run !== run) throw new Error('nouveau calcul en cours de lecture');
      copy.values[key] = day.value;
    });
    // Le nouveau calcul remplace l'ancien d'un coup : deux prévisions ne se mélangent jamais.
    Object.assign(model, { current: copy, next: null });
    for (const key of Object.keys(copy.values)) if (!wanted.includes(key)) delete copy.values[key];
  }

  let bulletin = null;
  async function refreshAmounts() {
    const now = clock();
    const city = upcoming(parseCity(await text(`${worker}/bulletin`)), now);
    if (!city) throw new Error('bulletin trop ancien');
    bulletin = city;
    const { issued } = city;

    const wanted = needed(city);
    const days = (async () => {
      let failure = null;
      for (const model of models) await refreshModel(model, wanted).catch((error) => { failure = error; });
      if (failure) throw failure;
    })();
    days.catch(() => {}); // relue plus bas

    const keys = [...new Set(city.hours.flatMap((hour) => keysFor(hour, planHour(hour, city.precipitation))))];
    const hours = async () => {
      if (hourly.issued !== issued) hourly = { issued, run: runOf(issued), values: {} };
      const mine = hourly;
      const one = async (key) => {
        try { mine.values[key] = parseAmount(await text(amountUrl(key, mine.run)), key); } catch (error) {
          if (error.message !== 'heure ou calcul absent') throw error;
          mine.values[key] = null;
        }
      };
      const missing = keys.filter((key) => !(key in mine.values));
      if (missing.length && !Object.keys(mine.values).length) {
        // La première lecture dit si le calcul visé est déjà publié.
        await one(missing[0]);
        if (mine.values[missing[0]] === null) { mine.run -= RUN; delete mine.values[missing[0]]; } else missing.shift();
      }
      await readAll(missing, one);
    };
    const results = [await days.then(() => null, (error) => error), await hours().then(() => null, (error) => error)];
    const failure = results.find(Boolean);
    if (failure) throw failure;
  }

  let radar = { at: null, times: [] };
  const images = new Map(); // « zoom heure » -> PNG
  async function readImage(url) {
    const image = await read(url, 'image/png', 3_000_000);
    if (image.readUInt32BE(0) !== 0x89504e47) throw new Error("l'image n'est pas un PNG");
    return image;
  }
  async function refreshRadar() {
    const times = parseTimes(await text(TIMES_URL));
    // De la plus récente à la plus ancienne, une image à la fois : la vue s'ouvre dès les premières.
    for (const t of times.toReversed()) {
      for (const [level, { bbox }] of VIEWS.entries()) {
        const key = `${level} ${t}`;
        if (images.has(key)) continue;
        images.set(key, await readImage(radarUrl(t, bbox)));
      }
      radar = { at: clock(), times }; // dès la plus récente ; l'app lit elle-même une image qui manque encore
    }
    for (const key of images.keys()) if (!times.includes(Number(key.split(' ')[1]))) images.delete(key);
  }

  // Extrapolation du radar, recalculée toutes les 6 min. Le nouveau calcul remplace l'ancien une fois complet.
  let next = null; // { run, times, images : « zoom heure » -> PNG }
  let coming = null;
  async function refreshNext() {
    const found = parseNext(await text(NEXT_TIMES_URL));
    if (found.run === next?.run) return;
    if (found.run !== coming?.run) coming = { ...found, images: new Map() };
    for (const t of coming.times) {
      for (const [level, { bbox }] of VIEWS.entries()) {
        const key = `${level} ${t}`;
        if (!coming.images.has(key)) coming.images.set(key, await readImage(nextUrl(coming.run, t, bbox)));
      }
    }
    next = coming;
    coming = null;
  }

  // Vent prévu, une grille par heure. Le nouveau calcul remplace l'ancien d'un coup.
  let wind = null; // { run, times, grids : heure -> octets }
  let nextWind = null;
  let windChecked = -Infinity;
  // Les heures passées ne servent à personne.
  const lackingWind = (copy) => copy.times.filter((t) => !copy.grids.has(t) && t > clock() - 3600);
  async function refreshWind() {
    if (!nextWind && wind && !lackingWind(wind).length && clock() - windChecked < CHECK) return;
    const found = parseWindTimes(await text(WIND_TIMES_URL));
    windChecked = clock();
    if (found.run === wind?.run) nextWind = null;
    else if (found.run !== nextWind?.run) nextWind = { ...found, grids: new Map() };
    const copy = nextWind ?? wind;
    wind ??= copy; // première lecture : chaque heure sert dès son arrivée
    for (const t of lackingWind(copy)) {
      const [speeds, directions] = await Promise.all(['Speed', 'Dir'].map(async (kind) => {
        const file = await read(windUrl(kind, copy.run, t), 'image/tiff');
        return parseTiff(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
      }));
      copy.grids.set(t, Buffer.from(packWind(speeds, directions).buffer));
    }
    wind = copy;
    nextWind = null;
  }

  const attempt = (name, work) => work().catch((error) => log.error(`Environnement Canada (${name}) :`, error.message));
  // Une boucle chacun : quand la source est lente, le radar n'attend ni les quantités ni le vent.
  const jobs = [() => attempt('quantités', refreshAmounts), () => attempt('radar', refreshRadar), () => attempt('extrapolation du radar', refreshNext), () => attempt('vent', refreshWind)];
  const timers = new Map();
  let stopped = !worker;
  async function loop(job) {
    await job();
    if (!stopped) timers.set(job, setTimeout(loop, EVERY, job)); // après la réponse : jamais deux fois la même lecture à la fois
  }
  return {
    refresh: () => Promise.all(jobs.map((job) => job())),
    start: () => { if (!stopped) for (const job of jobs) timers.set(job, setTimeout(loop, 1000, job)); },
    stop: () => { stopped = true; for (const timer of timers.values()) clearTimeout(timer); },
    /** Bulletin officiel, ou null s'il est absent ou trop vieux. */
    city: () => upcoming(bulletin, clock()),
    /** Valeurs déjà lues, ou null. L'app lit elle-même celles qui manquent. */
    amounts: () => (hourly.issued === null ? null
      : { ...hourly, days: Object.assign({}, ...models.map(({ current }) => current?.values)) }),
    /** Heures du radar, ou null si la dernière lecture réussie est trop vieille. */
    times: () => (radar.times.length && clock() - radar.at < RADAR_LIFE ? radar.times : null),
    image: (level, t) => images.get(`${level} ${t}`) ?? null,
    /** Calcul et heures de l'extrapolation du radar, ou null si elle est trop vieille. */
    next: () => (next && clock() - next.run < NEXT_LIFE ? { run: next.run, times: next.times } : null),
    nextImage: (run, level, t) => (next?.run === run ? next.images.get(`${level} ${t}`) : null) ?? null,
    /** Calcul et heures de vent déjà lues, ou null si le calcul est trop vieux. */
    wind: () => (wind?.grids.size && clock() - wind.run < WIND_LIFE ? { run: wind.run, times: [...wind.grids.keys()] } : null),
    windGrid: (run, t) => (wind?.run === run ? wind.grids.get(t) : null) ?? null,
  };
}
