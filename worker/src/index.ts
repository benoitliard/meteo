const SITE = 'https://www.baiesaintpaul.com';
const SOURCE_URL = `${SITE}/securite/surveillance-hydrometeo/stations-hydrometriques-et-cameras`;
const WEATHER_URL = `${SITE}/securite/surveillance-hydrometeo/stations-meteorologiques`;
const SITES_URL = `${SITE}/loisirs-culture-et-vie-collective/installations-recreatives-et-plein-air/etats-des-sites`;
const DATA_KEY = 'latest_hydro_data';
/** Liste fixe : aucune adresse d'image ne vient du client ni de la page. */
const CAMERA_IDS = [1, 2, 3, 7] as const;
const EXPECTED_STATIONS = 6;

const PAGE_TIMEOUT = 300_000; // la page de la Ville a déjà mis 163 s à répondre
const IMAGE_TIMEOUT = 60_000;
const PAGE_LIMIT = 1_000_000; // la page fait 210 ko
const IMAGE_LIMIT = 3_000_000;
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

declare global {
  interface Env {
    /** Secret facultatif. S'il existe, /refresh exige `Authorization: Bearer <secret>`. */
    REFRESH_TOKEN?: string;
  }
}

export interface WaterLevel {
  current: number | null;
  reference: string | null;
  status: string | null;
  /** Heure affichée par la Ville, convertie en ISO 8601 (UTC). */
  updatedAt: string | null;
}

export interface Thresholds {
  veilleActive: number | null;
  surveillanceAccrue: number | null;
  mobilisation: number | null;
  debordement: number | null;
  /** Remplace `debordement` à la station Gouffre – Centre-ville. */
  ouvragesSollicites?: number;
  /** Repères du fleuve. */
  niveauMoyen?: number;
  pleineMerMoyenne?: number;
  pleineMerSuperieure?: number;
  debordementCotier?: number;
}

export interface Camera {
  id: number | null;
  name: string;
  status: 'active' | 'offline';
  imageUrl: string | null;
}

export interface ThresholdRow {
  label: string;
  value: number;
  color: string | null;
  /** Faux pour les repères de marée, qui ne sont pas des seuils d'alerte. */
  alert: boolean;
}

/** Le reste de ce que la page publie, pour l'app. */
export interface StationDetails {
  river: string;
  title: string;
  surtitle: string;
  min: number | null;
  max: number | null;
  thresholds: ThresholdRow[];
  notes: string[];
  daily: { day: string; level: number }[];
}

export interface Station {
  id: string;
  name: string;
  location: string | null;
  waterLevel: WaterLevel;
  thresholds: Thresholds;
  camera: Camera | null;
  details: StationDetails;
}

export interface HydroData {
  fetchedAt: string;
  sourceUrl: string;
  stations: Station[];
}

interface ImageMetadata {
  fetchedAt: string;
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘',
  ndash: '–', mdash: '—', laquo: '«', raquo: '»', ccedil: 'ç', Ccedil: 'Ç', oelig: 'œ',
};
const ACCENTS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308' };

const character = (code: number): string => (code <= 0x10ffff ? String.fromCodePoint(code) : '');

function text(html = ''): string {
  return html.replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, code: string) => character(parseInt(code, 16)))
    .replace(/&#(\d{1,7});/g, (_, code: string) => character(Number(code)))
    .replace(/&([a-z])(acute|grave|circ|uml);/gi, (_, letter: string, accent: string) => (letter + (ACCENTS[accent.toLowerCase()] ?? '')).normalize('NFC'))
    .replace(/&([a-z]+);/gi, (whole: string, name: string) => ENTITIES[name] ?? whole)
    .replace(/\s+/g, ' ').trim();
}

function decimal(value = ''): number | null {
  const match = /-?\d+(?:[.,]\d+)?/.exec(value);
  return match ? Number(match[0].replace(',', '.')) : null;
}

const QUEBEC = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Toronto', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});

/** Heure du Québec -> UTC. Le deuxième passage corrige les heures proches d'un changement d'heure. */
function quebecTime(year: number, month: number, day: number, hour: number, minute: number): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const parts = new Map(QUEBEC.formatToParts(guess).map(({ type, value }) => [type, Number(value)]));
    const part = (type: Intl.DateTimeFormatPartTypes): number => parts.get(type) ?? 0;
    guess += wanted - Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
  }
  return new Date(guess);
}

function measuredAt(label: string): string | null {
  const match = /(\d{1,2})(?:er)? (\p{L}+) (\d{4}) à (\d{1,2}) ?[Hh:] ?(\d{2})/u.exec(label);
  if (!match) return null;
  const [, day, monthName = '', year, hour, minute] = match;
  const month = MONTHS.indexOf(monthName.toLowerCase()) + 1;
  return month ? quebecTime(Number(year), month, Number(day), Number(hour), Number(minute)).toISOString() : null;
}

function toThresholds(rows: ThresholdRow[]): Thresholds {
  const thresholds: Thresholds = { veilleActive: null, surveillanceAccrue: null, mobilisation: null, debordement: null };
  for (const { label, value } of rows) {
    if (/veille active/i.test(label)) thresholds.veilleActive = value;
    else if (/surveillance accrue/i.test(label)) thresholds.surveillanceAccrue = value;
    else if (/mobilisation/i.test(label)) thresholds.mobilisation = value;
    else if (/ouvrages sollicités/i.test(label)) thresholds.ouvragesSollicites = value;
    else if (/débordement côtier/i.test(label)) thresholds.debordementCotier = value;
    else if (/débordement/i.test(label)) thresholds.debordement = value;
    else if (/niveau moyen/i.test(label)) thresholds.niveauMoyen = value;
    else if (/pleine mer supérieure/i.test(label)) thresholds.pleineMerSuperieure = value;
    else if (/pleine mer moyenne/i.test(label)) thresholds.pleineMerMoyenne = value;
  }
  return thresholds;
}

function toReference(notes: string[]): string | null {
  const all = notes.join(' ');
  if (/CGVD28/i.test(all)) return 'CGVD28';
  if (/relatif/i.test(all)) return 'Relatif';
  const station = /Station\s+(\p{L}[\p{L}\s-]{0,60}?)\s*-\s*(\d{4,6})/u.exec(all);
  return station ? `${station[1]} ${station[2]}` : null;
}

function toCamera(card: string): Camera | null {
  // La galerie suit l'historique des niveaux. Chercher après lui évite les photos et les textes de la description.
  const history = card.indexOf('water-level-history__chart');
  const section = history < 0 ? card : card.slice(history);
  const id = /data-camera-id="(\d{1,6})"/.exec(section)?.[1];
  const offline = /temporairement\s+hors\s+service/i.test(text(section));
  if (!id && !offline) return null;
  const known = CAMERA_IDS.find((camera) => camera === Number(id));
  return {
    id: id ? Number(id) : null,
    name: text(/data-caption="([^"]{0,300})"/.exec(section)?.[1]) || 'Caméra',
    status: offline ? 'offline' : 'active',
    // Chemin de la copie gardée par le Worker. `publicView` ajoute l'origine.
    imageUrl: offline || known === undefined ? null : `/camera/${known}`,
  };
}

// Toutes les répétitions sont bornées : une page mal formée ne doit pas épuiser le temps CPU.
export function parseStations(html: string): Station[] {
  let river = '';
  return html.split(/(?=<div class="c-rubric-card \|\| js-accordion")/).flatMap((card): Station[] => {
    // Le titre d'un cours d'eau précède son groupe de stations : il se trouve à la fin du morceau d'avant.
    const group = river;
    river = text(/c-section-header__title">([^]{0,4000}?)<\/h2>/.exec(card)?.[1]) || river;

    const id = /id="accordion-([a-z0-9-]+)"/.exec(card)?.[1];
    const title = text(/c-rubric-card__title">([^]{0,4000}?)<\/h2>/.exec(card)?.[1]);
    // Première rangée : niveau actuel et heure. Rangées suivantes : seuils (libellé, valeur, pastille de couleur).
    const rows = card.split(/<div class="water-level-table__row">/).slice(1)
      .map((row) => [...row.matchAll(/water-level-table__cell\b[^>]{0,500}>([^]{0,4000}?)<\/div>/g)].map((cell) => cell[1] ?? ''));
    const [current, ...levels] = rows;
    if (!id || !title || !current) return [];

    // Une rivière à 0,00 m : la sonde ne mesure rien. Le fleuve, lui, peut descendre à zéro ou dessous.
    const tide = id.startsWith('fleuve');
    const valid = (level: number | null): number | null => (level === null || (!tide && level < 0.01) ? null : level);

    const thresholds = levels.flatMap(([labelCell, valueCell]): ThresholdRow[] => {
      const label = text(labelCell);
      const value = decimal(text(valueCell));
      if (!label || value === null) return [];
      return [{ label, value, color: /dot--(green|yellow|orange|red)/.exec(valueCell ?? '')?.[1] ?? null, alert: /^seuil|débordement/i.test(label) }];
    });

    // La légende mêle l'état (texte suivi d'une pastille) et les notes (texte seul, précédé d'un « * »).
    const legends = [...card.matchAll(/water-level__legend-text">([^]{0,4000}?)<\/span>\s*<\/div>/g)].map((legend) => legend[1] ?? '');
    const status = legends.find((legend) => legend.includes('class="dot'));
    const notes = legends.filter((legend) => !legend.includes('class="dot'))
      .flatMap((legend) => text(legend).split('*')).map((note) => note.trim()).filter(Boolean);

    const surtitle = text(/c-rubric-card__surtitle">([^]{0,4000}?)<\/span>/.exec(card)?.[1]);
    const place = text(/Emplacement de mesure[^:]{0,100}:([^]{0,4000}?)<\/(?:li|p)>/.exec(card)?.[1]);
    const gauge = (name: 'min' | 'max'): number | null => decimal(new RegExp(`data-gauge-${name}-value="([^"]{0,50})"`).exec(card)?.[1]);
    const daily = /data-chart-datas="([^"]{0,20000})"/.exec(card)?.[1] ?? '';

    return [{
      id,
      name: !group || /^(rivière|fleuve)/i.test(title) ? title : `${group} – ${title}`,
      // Le surtitre du fleuve dit depuis quand il y a des données : ce n'est pas un lieu.
      location: place || (/^données/i.test(surtitle) ? '' : surtitle) || null,
      waterLevel: {
        current: valid(decimal(text(current[1]))),
        reference: toReference(notes),
        status: text(status) || null,
        updatedAt: measuredAt(text(current[0])),
      },
      thresholds: toThresholds(thresholds),
      camera: toCamera(card),
      details: {
        river: group,
        title,
        surtitle,
        min: gauge('min'),
        max: gauge('max'),
        thresholds,
        notes,
        daily: [...daily.matchAll(/(\d{4}-\d\d-\d\d),(-?[\d.]+)/g)].flatMap(([, day = '', value]) => {
          const level = valid(Number(value));
          return level === null ? [] : [{ day, level }];
        }),
      },
    }];
  });
}

const GEOMET = 'https://geo.weather.gc.ca/geomet';
const BULLETIN = 'https://api.weather.gc.ca/collections/citypageweather-realtime/items/qc-165?f=json';
const ALERTS = 'https://api.weather.gc.ca/collections/weather-alerts/items?f=json&bbox=-70.52,47.43,-70.50,47.45';
/** Bulletins des glaces : la liste du dossier, puis un fichier de cette liste. */
const ICE = 'https://ice-glaces.ec.gc.ca/prods/SRCN01CWIS/';
const ICE_PATH = /^\/glaces\/(\d{14}_SRCN01CWIS_\d{1,12}\.txt)?$/;
const LAYERS = /^(Radar_1km_(SfcPrecipType|RainPrecipRate-Extrapolation)|HRDPS-WEonG_2\.5km_(LiquidPrecip|SolidSnow|FreezingPrecip)CondAmt|GEPS\.DIAG\.24_PRMM\.(ERGE1|ERC50|ERC90)|GDPS_15km_(Rain|Snow)-Accum24h|HRDPS-WEonG_2\.5km_WindSpeed)$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/;
/** Liste fermée : ce pont ne lit que les couches et les formats de l'app. */
const GEOMET_QUERY: Record<string, RegExp> = {
  service: /^WMS$/, version: /^1\.3\.0$/, request: /^Get(FeatureInfo|Map|Capabilities)$/,
  layer: LAYERS, layers: LAYERS, query_layers: LAYERS, styles: /^(SfcPrecipType_Dis_Fr|Radar-Rain_Dis-14colors_Fr)$/,
  crs: /^EPSG:(4326|3857)$/, bbox: /^(-?\d{1,8}(\.\d{1,4})?,){3}-?\d{1,8}(\.\d{1,4})?$/,
  width: /^(11|700)$/, height: /^(11|700)$/, i: /^5$/, j: /^5$/,
  info_format: /^application\/json$/, format: /^image\/png$/, transparent: /^true$/,
  time: TIME, dim_reference_time: TIME,
};

/** Grilles de vent (WCS) : seuls la mesure, l'heure et le calcul changent. La même adresse est écrite dans public/wind.js. */
const WIND_QUERY = new RegExp('^service=WCS&version=2\\.0\\.1&request=GetCoverage&coverageid=HRDPS-WEonG_2\\.5km_Wind(Speed|Dir)'
  + '&subsettingcrs=EPSG:4326&outputcrs=EPSG:4326&subset=x\\(-77\\.4,-63\\.6\\)&subset=y\\(42\\.6,52\\)&size=x\\(172\\)&size=y\\(168\\)'
  + '&format=image/tiff&time=\\d{4}-\\d\\d-\\d\\dT\\d\\d:00:00Z&dim_reference_time=\\d{4}-\\d\\d-\\d\\dT\\d\\d:00:00Z$');

export function geometUrl(query: URLSearchParams): string | null {
  const pairs = [...query];
  if (WIND_QUERY.test(pairs.map((pair) => pair.join('=')).join('&'))) return `${GEOMET}?${query}`;
  const known = pairs.every(([name, value]) => Object.hasOwn(GEOMET_QUERY, name) && GEOMET_QUERY[name]?.test(value));
  // Sans couche, GetCapabilities rendrait 40 Mo.
  if (!known || new Set(query.keys()).size !== pairs.length || !(query.has('layer') || query.has('layers'))) return null;
  if (query.get('request') === 'GetCapabilities' && !query.has('layer')) return null;
  return `${GEOMET}?${query}`;
}

/** Transmet la réponse sans la garder : le serveur de l'app garde sa propre copie. */
async function relay(url: string, cf?: RequestInitCfProperties): Promise<Response> {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000), headers: { 'User-Agent': 'station-meteo/1.0' }, ...(cf ? { cf } : {}) });
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: `réponse ${response.status}` }, 502);
    }
    return new Response(response.body, {
      headers: {
        'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error(JSON.stringify({ message: 'source injoignable', url, error: message(error) }));
    return json({ error: 'source injoignable' }, 502);
  }
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function download(url: string, type: string, timeout: number, limit: number): Promise<Uint8Array> {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': USER_AGENT, Accept: type, 'Accept-Language': 'fr-CA,fr;q=0.9' },
  });
  const refuse = async (reason: string): Promise<never> => {
    await response.body?.cancel();
    throw new Error(reason);
  };
  if (!response.ok) return refuse(`réponse ${response.status}`);
  if (!response.headers.get('Content-Type')?.startsWith(type)) return refuse('type de contenu inattendu');
  if (!response.body) throw new Error('réponse vide');

  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as ReadableStream<Uint8Array>) {
    size += chunk.length;
    if (size > limit) throw new Error('réponse trop grosse');
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** N'écrit dans le KV qu'après une extraction valide : une panne laisse les dernières données en place. */
async function refreshStations(env: Env): Promise<HydroData> {
  const html = new TextDecoder().decode(await download(SOURCE_URL, 'text/html', PAGE_TIMEOUT, PAGE_LIMIT));
  const stations = parseStations(html);
  if (!stations.some(({ waterLevel }) => waterLevel.current !== null && waterLevel.updatedAt !== null)) {
    throw new Error(`aucun niveau lisible dans la page (${stations.length} station)`);
  }
  if (stations.length !== EXPECTED_STATIONS) {
    console.warn(JSON.stringify({ message: 'nombre de stations inattendu', found: stations.map(({ id }) => id) }));
  }
  const data: HydroData = { fetchedAt: new Date().toISOString(), sourceUrl: SOURCE_URL, stations };
  await env.HYDRO_KV.put(DATA_KEY, JSON.stringify(data));
  return data;
}

const imageKey = (id: number): string => `camera:${id}`;

async function refreshImage(env: Env, id: number): Promise<void> {
  const image = await download(`${SITE}/blanko/stations/camera/snapshot/${id}`, 'image/jpeg', IMAGE_TIMEOUT, IMAGE_LIMIT);
  if (image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) throw new Error("l'image n'est pas un JPEG");
  const metadata: ImageMetadata = { fetchedAt: new Date().toISOString() };
  await env.HYDRO_KV.put(imageKey(id), image, { metadata });
}

/** Chaque source est indépendante : une caméra en panne ne bloque ni les niveaux ni les autres caméras. */
async function refresh(env: Env): Promise<HydroData> {
  const [stations, ...images] = await Promise.allSettled([
    refreshStations(env),
    ...CAMERA_IDS.map((id) => refreshImage(env, id)),
  ]);
  images.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(JSON.stringify({ message: 'image non mise à jour', camera: CAMERA_IDS[index], error: message(result.reason) }));
    }
  });
  if (stations.status === 'rejected') {
    console.error(JSON.stringify({ message: 'niveaux non mis à jour', error: message(stations.reason) }));
    throw stations.reason;
  }
  return stations.value;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}

/** Le KV garde des chemins relatifs, car le cron ne connaît pas l'adresse publique du Worker. */
function publicView(data: HydroData, origin: string): HydroData {
  return {
    ...data,
    stations: data.stations.map((station) => (station.camera?.imageUrl
      ? { ...station, camera: { ...station.camera, imageUrl: origin + station.camera.imageUrl } }
      : station)),
  };
}

async function serveImage(env: Env, id: number): Promise<Response> {
  const { value, metadata } = await env.HYDRO_KV.getWithMetadata<ImageMetadata>(imageKey(id), 'stream');
  if (!value) return json({ error: 'image absente' }, 404);
  return new Response(value, {
    headers: {
      'Content-Type': 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'X-Fetched-At',
      'Cache-Control': 'public, max-age=60',
      ...(metadata ? { 'X-Fetched-At': metadata.fetchedAt } : {}),
    },
  });
}

async function mayRefresh(request: Request, env: Env): Promise<boolean> {
  if (!env.REFRESH_TOKEN) return true;
  // Comparer des empreintes de même longueur, en temps constant, ne révèle rien du secret.
  const digest = (value: string): Promise<ArrayBuffer> => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const [given, wanted] = await Promise.all([
    digest(request.headers.get('Authorization') ?? ''), digest(`Bearer ${env.REFRESH_TOKEN}`),
  ]);
  return crypto.subtle.timingSafeEqual(given, wanted);
}

export default {
  async fetch(request, env): Promise<Response> {
    const { origin, pathname, searchParams } = new URL(request.url);
    if (request.method !== 'GET') return json({ error: 'méthode refusée' }, 405);

    const camera = CAMERA_IDS.find((id) => pathname === `/camera/${id}`);
    if (camera !== undefined) return serveImage(env, camera);
    if (pathname === '/bulletin') return relay(BULLETIN);
    if (pathname === '/avis') return relay(ALERTS);
    // Deux minutes de cache : la Ville reçoit peu de demandes, même si cette adresse est très appelée.
    if (pathname === '/stations-meteo') return relay(WEATHER_URL, { cacheEverything: true, cacheTtlByStatus: { '200-299': 120, '300-599': 0 } });
    if (pathname === '/etats-des-sites') return relay(SITES_URL, { cacheEverything: true, cacheTtlByStatus: { '200-299': 600, '300-599': 0 } });
    const ice = ICE_PATH.exec(pathname);
    if (ice) return relay(ICE + (ice[1] ?? ''));
    if (pathname === '/geomet') {
      const url = geometUrl(searchParams);
      return url ? relay(url) : json({ error: 'demande refusée' }, 400);
    }
    if (pathname !== '/' && pathname !== '/refresh') return json({ error: 'adresse inconnue' }, 404);
    if (pathname === '/refresh' && !await mayRefresh(request, env)) return json({ error: 'accès refusé' }, 401);

    const cached = pathname === '/' ? await env.HYDRO_KV.get<HydroData>(DATA_KEY, 'json') : null;
    try {
      return json(publicView(cached ?? await refresh(env), origin));
    } catch (error) {
      return json({ error: `Extraction impossible : ${message(error)}` }, 502);
    }
  },

  async scheduled(_controller, env): Promise<void> {
    await refresh(env); // une erreur marque l'exécution du cron en échec dans le tableau de bord
  },
} satisfies ExportedHandler<Env>;
