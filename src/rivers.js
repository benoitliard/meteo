// Rivières de Baie-Saint-Paul : niveaux et caméras publiés par la Ville.
// Le serveur lit la page de la Ville en arrière-plan. L'app ne sert que le dernier résultat gardé en BD :
// une source lente ou en panne ne retarde ni l'app ni la réception du hub.
// Avec RIVERS_URL, il prend plutôt les données et les images gardées par le Worker Cloudflare (dossier worker/).
import { createHash } from 'node:crypto';
import { WHARF, outOfService, wharfReadings } from './wharf.js';

const SITE = 'https://www.baiesaintpaul.com';
export const PAGE = `${SITE}/securite/surveillance-hydrometeo/stations-hydrometriques-et-cameras`;
/** Liste fixe : aucune adresse ne vient du client ni de la page. */
export const CAMERAS = [
  { id: 3, name: 'Bras Nord-Ouest, caserne' },
  { id: 7, name: 'Bras Nord-Ouest, chemin Léo-Cauchon' },
  { id: 1, name: 'Rivière du Gouffre, pont Leclerc' },
  { id: 2, name: 'Fleuve Saint-Laurent, quai' },
];
const cameraUrl = (id) => `${SITE}/blanko/stations/camera/snapshot/${id}`;

const EVERY = 15 * 60_000; // la Ville annonce une image toutes les 15 minutes
const WORKER_EVERY = 5 * 60_000; // le Worker répond vite : passer souvent réduit le retard ajouté par ce relais
const WORKER_STALE = 45 * 60; // s : trois lectures manquées par le Worker
const PAGE_TIMEOUT = 300_000; // la page met de 20 à 40 s à répondre, parfois plus de 160 s
const IMAGE_TIMEOUT = 30_000;
const PAGE_LIMIT = 1_000_000 /* la page fait 210 ko */;
const IMAGE_LIMIT = 3_000_000;
const FORGET = 7 * 86400; // une station retirée de la page reste visible une semaine, avec son ancienne heure

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', ndash: '–', mdash: '—', laquo: '«', raquo: '»', ccedil: 'ç', Ccedil: 'Ç', oelig: 'œ' };
const ACCENTS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308' };

export function text(html = '') {
  return html.replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, code) => character(parseInt(code, 16)))
    .replace(/&#(\d{1,7});/g, (_, code) => character(Number(code)))
    .replace(/&([a-z])(acute|grave|circ|uml);/gi, (_, letter, accent) => (letter + ACCENTS[accent.toLowerCase()]).normalize('NFC'))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name] ?? whole)
    .replace(/\s+/g, ' ').trim();
}
const character = (code) => (code <= 0x10ffff ? String.fromCodePoint(code) : '');

function decimal(value) {
  const match = /-?\d+(?:[.,]\d+)?/.exec(value ?? '');
  return match ? Number(match[0].replace(',', '.')) : null;
}

const QUEBEC = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Toronto', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});

const quebecParts = (ms) => Object.fromEntries(QUEBEC.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));

/** Heure du Québec -> secondes Unix, quel que soit le fuseau du serveur. */
export function quebecTime(year, month, day, hour = 0, minute = 0) {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const p = quebecParts(guess);
    guess += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return guess / 1000;
}

const AHEAD = 10 * 60; // s : avance permise à l'horloge de la Ville

/**
 * La Ville écrit ses heures sur 12 h, sans dire matin ou soir : « 02H19 » peut être 14 h 19.
 * L'heure retenue est la plus récente qui n'est pas future au moment de la lecture. Mais une heure déjà vue garde
 * son sens (`known`) : une sonde arrêtée à 2 h 19 ne redevient pas fraîche à 14 h 19.
 */
export function measuredTime(shown, readAt, known = null) {
  if (shown === null) return null;
  const { year, month, day, hour, minute } = quebecParts(shown * 1000);
  if (hour === 0 || hour > 12) return shown;
  const times = [hour % 12, (hour % 12) + 12].map((h) => quebecTime(year, month, day, h, minute));
  if (times.includes(known)) return known;
  return times.findLast((time) => time <= readAt + AHEAD) ?? shown;
}

function measuredAt(value) {
  const match = /(\d{1,2})(?:er)? (\p{L}+) (\d{4}) à (\d{1,2}) ?[Hh:] ?(\d{2})/u.exec(value);
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  return month ? quebecTime(Number(match[3]), month, Number(match[1]), Number(match[4]), Number(match[5])) : null;
}

// Les répétitions sont bornées : une page mal formée ne doit pas bloquer le processus qui reçoit le hub.
/** Lit les stations dans la page de la Ville. Les seuils sont ceux de la page : aucun n'est écrit dans l'app. */
export function parseStations(html) {
  let river = '';
  return html.split(/(?=<div class="c-rubric-card \|\| js-accordion")/).flatMap((card) => {
    // Le nom du cours d'eau précède le groupe de stations.
    const group = river;
    river = text(/c-section-header__title">([^]{0,4000}?)<\/h2>/.exec(card)?.[1]) || river;
    const id = /id="accordion-([a-z0-9-]+)"/.exec(card)?.[1];
    const title = text(/c-rubric-card__title">([^]{0,4000}?)<\/h2>/.exec(card)?.[1]);
    const rows = card.split(/<div class="water-level-table__row">/).slice(1)
      .map((row) => [...row.matchAll(/water-level-table__cell\b[^>]{0,500}>([^]{0,4000}?)<\/div>/g)].map((cell) => [text(cell[1]), cell[1]]));
    if (!id || !title || !rows.length) return [];
    const tide = id.startsWith('fleuve');
    // Une rivière à 0,00 m : la sonde ne mesure rien (Saint-Placide avant le 23 décembre 2026, par exemple).
    const valid = (level) => (level === null || (!tide && level < 0.01) ? null : level);

    const attribute = (name) => decimal(new RegExp(`data-gauge-${name}-value="([^"]{0,50})"`).exec(card)?.[1]);
    const [current, ...levels] = rows;
    const daily = /data-chart-datas="([^"]{0,20000})"/.exec(card)?.[1] ?? '';
    return [{
      id,
      river: group,
      title,
      place: text(/c-rubric-card__surtitle">([^]{0,4000}?)<\/span>/.exec(card)?.[1])
        || text(/Emplacement de mesure[^:]{0,100}:([^]{0,4000}?)<\/(?:li|p)>/.exec(card)?.[1]),
      level: valid(decimal(current[1]?.[0])),
      ts: measuredAt(current[0]?.[0] ?? ''),
      min: attribute('min'),
      max: attribute('max'),
      // Pour le fleuve, la Ville publie aussi des repères de marée : ce ne sont pas des seuils d'alerte.
      thresholds: levels.map(([label, value]) => ({
        label: label?.[0] ?? '', value: decimal(value?.[0]), color: /dot--(green|yellow|orange|red)/.exec(value?.[1])?.[1] ?? null,
        alert: /^seuil|débordement/i.test(label?.[0] ?? ''),
      })).filter((level) => level.label && level.value !== null),
      notes: [...card.matchAll(/water-level__legend-text">([^]{0,4000}?)<\/span>\s*<\/div>/g)]
        .filter((note) => !note[1].includes('class="dot')).flatMap((note) => text(note[1]).split('*')).map((note) => note.trim()).filter(Boolean),
      daily: [...daily.matchAll(/(\d{4}-\d\d-\d\d),(-?[\d.]+)/g)].map((point) => ({ day: point[1], level: valid(Number(point[2])) }))
        .filter((point) => point.level !== null),
    }];
  });
}

/** Stations du Worker -> forme gardée en BD, la même que celle de `parseStations`. */
export function fromWorker({ stations }) {
  return stations.map(({ id, location, waterLevel, details }) => ({
    id,
    river: details.river,
    title: details.title,
    place: details.surtitle || location || '',
    level: waterLevel.current,
    ts: waterLevel.updatedAt === null ? null : Date.parse(waterLevel.updatedAt) / 1000,
    min: details.min,
    max: details.max,
    thresholds: details.thresholds,
    notes: details.notes,
    daily: details.daily,
  }));
}

/** `check` reçoit les en-têtes et lève une erreur pour refuser la réponse. */
export async function download(fetcher, url, { timeout, limit, type, check = () => {} }) {
  const response = await fetcher(url, {
    redirect: 'error', signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'station-meteo/1.0', accept: type },
  });
  const refuse = async (reason) => { await response.body?.cancel(); throw new Error(reason); };
  if (!response.ok) return refuse(`réponse ${response.status}`);
  if (!(response.headers.get('content-type') || '').startsWith(type)) return refuse('type de contenu inattendu');
  try { check(response.headers); } catch (error) { return refuse(error.message); }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('réponse trop grosse');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createRivers(store, { worker = '', onLevels = async () => {}, fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  async function attempt(source, work) {
    try {
      await work();
      store.sourceResult(source, clock(), null);
    } catch (error) {
      log.error(`Rivières (${source}) :`, error.message);
      store.sourceResult(source, clock(), error.message);
    }
  }

  /** Le Worker sert sa dernière copie même quand la Ville est en panne : son âge révèle la panne. */
  function checkAge(fetchedAt) {
    if (!(clock() - Date.parse(fetchedAt) / 1000 < WORKER_STALE)) throw new Error(`copie du Worker trop ancienne (${fetchedAt})`);
  }

  async function readLevels() {
    if (!worker) {
      const body = await download(fetcher, PAGE, { timeout: PAGE_TIMEOUT, limit: PAGE_LIMIT, type: 'text/html' });
      return { stations: parseStations(body.toString('utf8')) };
    }
    const body = await download(fetcher, `${worker}/`, { timeout: IMAGE_TIMEOUT, limit: PAGE_LIMIT, type: 'application/json' });
    const data = JSON.parse(body.toString('utf8'));
    return { stations: fromWorker(data), fetchedAt: data.fetchedAt };
  }

  async function refreshLevels() {
    const { stations, fetchedAt } = await readLevels();
    if (!stations.some((s) => s.level !== null && s.ts !== null)) throw new Error('aucun niveau lisible dans la page');
    const now = clock();
    const previous = store.rivers()?.stations ?? [];
    const readAt = Date.parse(fetchedAt) / 1000 || now;
    for (const station of stations) {
      station.ts = measuredTime(station.ts, readAt, previous.find((s) => s.id === station.id)?.ts);
      if (station.ts > now + 3600) station.ts = null; // heure impossible
    }
    const known = new Set(stations.map((s) => s.id));
    const missing = previous.filter((s) => !known.has(s.id) && s.ts > now - FORGET);
    store.saveRivers([...stations, ...missing]);
    // Sans attendre : l'envoi des notifications ne retarde pas la prochaine lecture.
    onLevels(riversView(store, now, true).stations).catch((error) => log.error('Notifications :', error));
    // Après l'enregistrement : chaque mesure porte sa propre heure, donc une copie ancienne reste utile.
    if (worker) checkAge(fetchedAt);
  }

  async function refreshCamera({ id }) {
    const url = worker ? `${worker}/camera/${id}` : cameraUrl(id);
    const image = await download(fetcher, url, {
      timeout: IMAGE_TIMEOUT, limit: IMAGE_LIMIT, type: 'image/jpeg',
      check: (headers) => { if (worker) checkAge(headers.get('x-fetched-at')); },
    });
    if (image.readUIntBE(0, 3) !== 0xffd8ff) throw new Error("l'image n'est pas un JPEG");
    // La Ville date chaque copie de l'instant où on la demande, même si la caméra est figée.
    // Seul un contenu différent prouve qu'une nouvelle image est arrivée.
    store.saveImage(id, image, createHash('sha256').update(image).digest('hex'), clock());
  }

  const refresh = () => Promise.allSettled([
    attempt('levels', refreshLevels),
    ...CAMERAS.map((camera) => attempt(`camera-${camera.id}`, () => refreshCamera(camera))),
  ]);

  let timer;
  let stopped = false;
  async function loop() {
    await refresh().catch((error) => log.error('Rivières :', error));
    if (!stopped) timer = setTimeout(loop, worker ? WORKER_EVERY : EVERY); // après la réponse : jamais deux lectures à la fois
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 2000); },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}

const RELEASE = 0.05; // m : un palier atteint n'est quitté qu'à 5 cm sous son seuil, pour éviter le clignotement

/** Palier officiel atteint (0 = aucun), en rejouant les mesures dans l'ordre. */
export function currentTier(readings, thresholds) {
  const values = thresholds.filter((t) => t.alert).map((t) => t.value);
  let tier = 0;
  for (const { level } of readings) {
    while (tier < values.length && level >= values[tier]) tier++;
    while (tier > 0 && level < values[tier - 1] - RELEASE) tier--;
  }
  return tier;
}

/** Mesure d'environ 3 h avant la dernière, pour la tendance. */
export function earlier(readings, ts) {
  const distance = (r) => Math.abs(r.t - (ts - 3 * 3600));
  return readings.filter((r) => r.t <= ts - 3600 && r.t >= ts - 6 * 3600).sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** Réponse de l'API : tout vient de la BD. `brief` suffit au bandeau d'alerte de l'onglet météo. */
export function riversView(store, now = Math.floor(Date.now() / 1000), brief = false) {
  const stations = (store.rivers()?.stations ?? []).map(({ daily, ...station }) => {
    const readings = store.riverReadings(station.id, now - 7 * 86400);
    const tier = station.level === null ? 0 : currentTier(readings, station.thresholds);
    const judged = station.id === WHARF ? wharfReadings(store, now) : [];
    const last = judged.at(-1);
    // Un palier atteint reste une alerte, même si la mesure semble étrange.
    const doubtful = Boolean(last?.doubtful) && last.t === station.ts && tier === 0;
    const wrong = new Set(judged.filter((r) => r.doubtful).map((r) => r.t));
    return {
      ...station,
      tier,
      before: station.ts === null ? null : earlier(readings.filter((r) => !wrong.has(r.t)), station.ts),
      ...(doubtful ? { doubtful, tide: last.tide } : {}),
      // Sans niveau : la dernière valeur publiée ne veut plus rien dire.
      ...(station.id === WHARF && outOfService(judged, now) ? { out: true, doubtful: false, level: null, ts: null, tier: 0, before: null } : {}),
      ...(brief ? {} : { daily, readings }),
    };
  });
  const view = { now, levels: store.source('levels'), stations };
  if (brief) return view;
  return { ...view, cameras: CAMERAS.map(({ id, name }) => ({ id, name, ...store.source(`camera-${id}`), ...store.imageInfo(id) })) };
}
