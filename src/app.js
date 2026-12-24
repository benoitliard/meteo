// App web : fichiers statiques, connexion et API JSON.
import http from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { skyCondition } from './sky.js';

const PUBLIC = join(import.meta.dirname, '..', 'public');
const SESSION_DAYS = 180;
const MAX_FAILURES = 10;
const FAILURE_WINDOW = 15 * 60 * 1000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export function createAppServer(config, store, log = console) {
  // Seuls les fichiers présents dans public/ sont servis : aucun chemin ne vient du client.
  const files = new Set(readdirSync(PUBLIC));
  const failures = new Map();

  const digest = (text) => createHash('sha256').update(text).digest();
  const sign = (text) => createHmac('sha256', config.sessionSecret + config.password).update(text).digest('hex');

  function isLoggedIn(req) {
    if (!config.password) return true; // développement seulement : exigé en production
    const token = /(?:^|;\s*)session=(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
    if (!token || Number(token[1]) < Date.now()) return false;
    return timingSafeEqual(Buffer.from(token[2]), Buffer.from(sign(token[1])));
  }

  function clientIp(req) {
    // Le dernier élément est ajouté par notre proxy ; les précédents viennent du client.
    const forwarded = config.trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim();
    return forwarded || req.socket.remoteAddress;
  }

  async function login(req, res) {
    // Lu en premier : aucun await entre la vérification et l'incrément du compteur.
    const { password } = await readJson(req);
    const now = Date.now();
    for (const [ip, entry] of failures) if (entry.until < now) failures.delete(ip);
    const ip = clientIp(req);
    const entry = failures.get(ip) || { count: 0, until: now + FAILURE_WINDOW };
    if (entry.count >= MAX_FAILURES) return json(res, 429, { error: 'Trop de tentatives. Réessaie dans 15 minutes.' });

    if (!config.password || !timingSafeEqual(digest(String(password ?? '')), digest(config.password))) {
      failures.set(ip, { ...entry, count: entry.count + 1 });
      return json(res, 401, { error: 'Mot de passe incorrect.' });
    }
    failures.delete(ip);
    const expires = String(now + SESSION_DAYS * 86400e3);
    const secure = config.production ? '; Secure' : '';
    res.setHeader('set-cookie',
      `session=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${secure}`);
    json(res, 200, { ok: true });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://app');
    const route = `${req.method} ${url.pathname}`;
    if (route === 'POST /api/login') return login(req, res);

    if (url.pathname.startsWith('/api/')) {
      if (!isLoggedIn(req)) return json(res, 401, { error: 'Connexion requise.' });
      if (route === 'GET /api/weather') {
        const history = store.history(Number(url.searchParams.get('hours') || 24));
        if (!history) return json(res, 400, { error: 'Période non prise en charge.' });
        const sky = skyCondition(store.recentSky(), Date.now() / 1000, config.latitude, config.longitude);
        return json(res, 200, { demo: config.demo, station: store.current(), sky, day: store.lastDay(), history });
      }
      return json(res, 404, { error: 'Route inconnue.' });
    }

    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!['GET', 'HEAD'].includes(req.method) || !files.has(name)) return json(res, 404, { error: 'Introuvable.' });
    res.writeHead(200, { 'content-type': TYPES[extname(name)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(join(PUBLIC, name)));
  }

  return http.createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((error) => {
      if (!(error instanceof BadRequest)) log.error('App :', error);
      if (res.headersSent) return res.end();
      json(res, error instanceof BadRequest ? 400 : 500, { error: 'Requête refusée.' });
    });
  });
}

class BadRequest extends Error {}

async function readJson(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 4096) throw new BadRequest();
  }
  try {
    return Object(JSON.parse(text));
  } catch {
    throw new BadRequest();
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
