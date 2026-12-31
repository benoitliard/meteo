// App web publique : fichiers statiques et API JSON et serveur MCP. Seule écriture possible : s'abonner aux alertes.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CAMERAS, riversView } from './rivers.js';
import { iceView } from './ice.js';
import { skyCondition } from './sky.js';
import { tidesView } from './tides.js';
import { waterView } from './water.js';
import { mountainView, wharfAirView } from './townair.js';

const PUBLIC = join(import.meta.dirname, '..', 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};
const CAMERA_ROUTES = new Map(CAMERAS.map(({ id }) => [`GET /api/rivers/camera/${id}`, id]));
const SECURITY_HEADERS = {
  // Le navigateur du visiteur lit lui-même Environnement Canada, Séismes Canada et, au toucher d'une caméra, la vidéo de Québec 511. Rien d'autre d'externe.
  // geo.weather.gc.ca donne les heures du radar (connect-src) et ses images (img-src).
  'content-security-policy': "default-src 'self'; connect-src 'self' https://api.weather.gc.ca https://geo.weather.gc.ca https://www.earthquakescanada.nrcan.gc.ca https://erddap.ogsl.ca; img-src 'self' https://geo.weather.gc.ca; media-src https://www.quebec511.info; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export function createAppServer(config, store, log = console, push = null, forecast = null, currents = null, roads = null, models = null, air = null, mcp = null, curious = null, energy = null, ski = null, bans = null, outages = null, aurora = null, provincial = null, fallen = null, fortnight = null, quakes = null) {
  // Seuls les fichiers présents dans public/ sont servis : aucun chemin ne vient du client.
  const files = new Set(readdirSync(PUBLIC));
  // Empreinte des fichiers au démarrage. La page garde la sienne : une app restée ouverte sait qu'elle est dépassée.
  const hash = createHash('sha256');
  for (const name of [...files].sort()) hash.update(`${name}\0`).update(readFileSync(join(PUBLIC, name)));
  const version = hash.digest('hex').slice(0, 16);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://app');
    const route = `${req.method} ${url.pathname}`;
    // Les moteurs de recherche montrent la page, pas les données brutes ni les photos de la Ville.
    if (url.pathname.startsWith('/api/')) res.setHeader('x-robots-tag', 'noindex');
    if (mcp && url.pathname === '/mcp') {
      res.setHeader('x-robots-tag', 'noindex');
      if (!['GET', 'POST', 'DELETE'].includes(req.method)) return json(res, 405, { error: 'Méthode refusée.' });
      return mcp.handle(req, res);
    }
    if (route === 'GET /api/weather') {
      const history = store.history(Number(url.searchParams.get('hours') || 24));
      if (!history) return json(res, 400, { error: 'Période non prise en charge.' });
      const sky = skyCondition(store.recentSky(), Date.now() / 1000, config.latitude, config.longitude);
      return json(res, 200, { demo: config.demo, station: store.current(), sky, day: store.lastDay(), history });
    }
    if (route === 'GET /api/rivers' || route === 'GET /api/rivers/brief') {
      const view = riversView(store, undefined, route.endsWith('/brief'));
      return json(res, 200, { ...view, simulated: config.demo && !config.rivers });
    }
    if (route === 'GET /api/version') return json(res, 200, { version });
    if (['GET /api/forecast', 'GET /api/radar', 'GET /api/radar/next', 'GET /api/wind'].includes(route)) {
      // Absent : l'app lit elle-même Environnement Canada.
      const view = { forecast: forecast?.amounts, radar: forecast?.times, next: forecast?.next, wind: forecast?.wind }[route.split('/').at(-1)]?.();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune copie pour le moment.' });
    }
    if (route === 'GET /api/current') {
      const view = currents?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune prévision pour le moment.' });
    }
    if (route === 'GET /api/models') {
      const days = models?.view();
      return days ? json(res, 200, days) : json(res, 404, { error: 'Aucune quantité des modèles pour le moment.' });
    }
    if (route === 'GET /api/curious') {
      const view = curious?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune donnée pour le moment.' });
    }
    if (route === 'GET /api/energy') {
      const view = energy?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucun prix ni borne pour le moment.' });
    }
    if (route === 'GET /api/ski') {
      const view = ski?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune météo des montagnes pour le moment.' });
    }
    if (route === 'GET /api/fallen') {
      const view = fallen?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune mesure de neige pour le moment.' });
    }
    if (route === 'GET /api/fortnight') {
      const view = fortnight?.view(url.searchParams.get('lang') ?? 'fr');
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune tendance pour le moment.' });
    }
    if (route === 'GET /api/quakes') {
      const view = quakes?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune copie des séismes pour le moment.' });
    }
    if (route === 'GET /api/bans') {
      const view = bans?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Impossible de vérifier les interdictions pour le moment.' });
    }
    if (route === 'GET /api/aurora') {
      const view = aurora?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune carte des aurores pour le moment.' });
    }
    if (route === 'GET /api/gauges') {
      const view = provincial?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucune station du Québec pour le moment.' });
    }
    if (route === 'GET /api/outages') {
      const view = outages?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Impossible de vérifier les pannes pour le moment.' });
    }
    if (route === 'GET /api/air') {
      const view = air?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: "Aucune donnée sur la qualité de l'air pour le moment." });
    }
    if (route === 'GET /api/roads') {
      const view = roads?.view();
      return view ? json(res, 200, view) : json(res, 404, { error: 'Aucun état des routes pour le moment.' });
    }
    const [, radarRun, level, time] = /^GET \/api\/radar\/(?:next\/(\d{10})\/)?(\d)\/(\d{10})\.png$/.exec(route) ?? [];
    if (time) {
      const image = radarRun ? forecast?.nextImage(Number(radarRun), Number(level), Number(time)) : forecast?.image(Number(level), Number(time));
      if (!image) return json(res, 404, { error: 'Aucune image pour le moment.' });
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600, immutable' });
      return res.end(image);
    }
    const [, run, hour] = /^GET \/api\/wind\/(\d{10})\/(\d{10})\.bin$/.exec(route) ?? [];
    if (hour) {
      const grid = forecast?.windGrid(Number(run), Number(hour));
      if (!grid) return json(res, 404, { error: 'Aucune grille pour le moment.' });
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=21600, immutable' });
      return res.end(grid);
    }
    const [, flowRun, flowHour] = /^GET \/api\/current\/(\d{10})\/(\d{10})\.bin$/.exec(route) ?? [];
    if (flowHour) {
      const grid = currents?.grid(Number(flowRun), Number(flowHour));
      if (!grid) return json(res, 404, { error: 'Aucune grille pour le moment.' });
      const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=21600, immutable', vary: 'accept-encoding', ...(gzip ? { 'content-encoding': 'gzip' } : {}) });
      return res.end(gzip ? grid : gunzipSync(grid));
    }
    if (route === 'GET /api/tides') return json(res, 200, tidesView(store));
    if (route === 'GET /api/water') return json(res, 200, waterView(store));
    if (route === 'GET /api/ice') return json(res, 200, iceView(store));
    if (route === 'GET /api/wharf') return json(res, 200, wharfAirView(store));
    if (route === 'GET /api/mountain') return json(res, 200, mountainView(store));
    if (push && route === 'GET /api/push/key') return json(res, 200, { key: push.publicKey });
    if (push && (route === 'POST /api/push/subscribe' || route === 'POST /api/push/unsubscribe')) {
      const body = await readJson(req);
      if (!body) return json(res, 400, { error: 'Demande invalide.' });
      if (route.endsWith('/unsubscribe')) { push.unsubscribe(body.endpoint); return json(res, 200, {}); }
      const status = await push.subscribe(body);
      return json(res, status, status < 300 ? {} : { error: 'Abonnement impossible.' });
    }
    if (CAMERA_ROUTES.has(route)) {
      const image = store.image(CAMERA_ROUTES.get(route));
      if (!image) return json(res, 404, { error: 'Aucune image pour le moment.' });
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=900' });
      return res.end(image);
    }

    const installing = url.pathname === '/installer'; // adresse à envoyer : la même app, ouverte sur les étapes d'installation
    const name = url.pathname === '/' || installing ? 'index.html' : url.pathname.slice(1);
    if (!['GET', 'HEAD'].includes(req.method) || !files.has(name)) return json(res, 404, { error: 'Introuvable.' });
    let content = readFileSync(join(PUBLIC, name));
    if (name === 'index.html') content = content.toString().replace('<meta name="version" content="">', `<meta name="version" content="${version}">`);
    if (installing) content = content.replace(/(<meta property="og:title" content=")[^"]*/, '$1Installer Météo BSP sur ton téléphone').replace(/(<meta property="og:description" content=")[^"]*/, '$1Les étapes pour iPhone et Android. Gratuit, sans compte.');
    // Le navigateur vérifie chaque fichier, mais ne le télécharge de nouveau que s'il a changé.
    const tag = `"${createHash('sha256').update(content).digest('hex').slice(0, 16)}"`;
    const headers = { 'cache-control': 'no-cache', etag: tag };
    // Nginx affaiblit l'empreinte (W/) quand il compresse.
    if (req.headers['if-none-match']?.split(',').some((known) => known.trim().replace(/^W\//, '') === tag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, 'content-type': TYPES[extname(name)] || 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : content);
  }

  // Un visiteur trop lent ne garde pas sa connexion.
  return http.createServer({ requestTimeout: 30_000, headersTimeout: 15_000 }, (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((error) => {
      log.error('App :', error);
      if (res.headersSent) return res.end();
      json(res, 500, { error: 'Erreur du serveur.' });
    });
  });
}

/** Petit objet JSON du même site, ou null. */
async function readJson(req) {
  if (req.headers['content-type'] !== 'application/json') return null; // un autre site ne peut pas l'envoyer sans accord CORS
  let text = '';
  for await (const chunk of req.setEncoding('utf8')) {
    text += chunk;
    if (text.length > 4000) return null;
  }
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
