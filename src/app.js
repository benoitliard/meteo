// App web publique, en lecture seule : fichiers statiques et API JSON.
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { CAMERAS, riversView } from './rivers.js';
import { skyCondition } from './sky.js';

const PUBLIC = join(import.meta.dirname, '..', 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
const CAMERA_ROUTES = new Map(CAMERAS.map(({ id }) => [`GET /api/rivers/camera/${id}`, id]));
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
};

export function createAppServer(config, store, log = console) {
  // Seuls les fichiers présents dans public/ sont servis : aucun chemin ne vient du client.
  const files = new Set(readdirSync(PUBLIC));

  async function handle(req, res) {
    const url = new URL(req.url, 'http://app');
    const route = `${req.method} ${url.pathname}`;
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
    if (CAMERA_ROUTES.has(route)) {
      const image = store.image(CAMERA_ROUTES.get(route));
      if (!image) return json(res, 404, { error: 'Aucune image pour le moment.' });
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=900' });
      return res.end(image);
    }

    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!['GET', 'HEAD'].includes(req.method) || !files.has(name)) return json(res, 404, { error: 'Introuvable.' });
    res.writeHead(200, { 'content-type': TYPES[extname(name)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(join(PUBLIC, name)));
  }

  return http.createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((error) => {
      log.error('App :', error);
      if (res.headersSent) return res.end();
      json(res, 500, { error: 'Erreur du serveur.' });
    });
  });
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
