// Réception des lectures du hub AcuRite Access, puis retransmission à AcuRite.
import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { normalizeHubId } from './config.js';
import { parseReading } from './parse.js';

const MAX_BODY = 16 * 1024;

export function createIngestServer(config, store, log = console) {
  const state = { timezone: null }; // dernier fuseau reçu d'AcuRite, réutilisé si AcuRite ne répond plus
  const handler = (req, res) => handle(req, res, config, store, state, log).catch((error) => {
    log.error('Réception :', error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  if (!config.tlsCert) return http.createServer(handler);
  return https.createServer({
    cert: readFileSync(config.tlsCert),
    key: readFileSync(config.tlsKey),
    // L'Access ne va pas au-delà de TLS 1.1, qu'OpenSSL 3 n'accepte qu'au niveau de sécurité 0.
    minVersion: 'TLSv1.1',
    ciphers: 'DEFAULT@SECLEVEL=0',
  }, handler);
}

async function handle(req, res, config, store, state, log) {
  const url = new URL(req.url, 'http://hub');
  if (!url.pathname.startsWith('/weatherstation/updateweatherstation')) return reply(res, 404, '');
  if (config.hubId && normalizeHubId(url.searchParams.get('id')) !== config.hubId) return reply(res, 403, '');

  const body = await readBody(req);
  const reading = parseReading(url.searchParams);
  if (reading) {
    // Une erreur de BD ne doit pas empêcher la retransmission.
    try { store.save(reading); } catch (error) { log.error('BD :', error.message); }
  }

  if (config.forward) {
    try {
      const upstream = await forward(req, body, config);
      if (upstream.status !== 200) log.error('AcuRite a répondu', upstream.status);
      state.timezone = /"timezone"\s*:\s*"(-?\d\d:\d\d)"/.exec(upstream.body)?.[1] || state.timezone;
      return reply(res, upstream.status, upstream.body, upstream.type);
    } catch (error) {
      log.error('Retransmission à AcuRite :', error.message);
    }
  }
  reply(res, 200, JSON.stringify({ timezone: state.timezone || timezoneOffset() }));
}

async function forward(req, body, config) {
  // req.url reste intact : AcuRite reçoit exactement ce que le hub a envoyé.
  const response = await fetch(config.forwardUrl + req.url, {
    method: req.method,
    headers: {
      'user-agent': req.headers['user-agent'] || '',
      'content-type': req.headers['content-type'] || 'application/x-www-form-urlencoded',
    },
    body: req.method === 'POST' ? body : undefined,
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.text(), type: response.headers.get('content-type') };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('corps trop volumineux');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function reply(res, status, body, type = 'application/json') {
  // Mêmes en-têtes qu'AcuRite, majuscules comprises : le hub répète sa lecture si la réponse diffère.
  res.sendDate = false;
  res.writeHead(status, {
    Date: new Date().toUTCString(),
    'Content-Type': type || 'application/json',
    'Content-Length': Buffer.byteLength(body),
    Connection: 'keep-alive',
  });
  res.end(body);
}

function timezoneOffset() {
  const minutes = -new Date().getTimezoneOffset();
  const pad = (n) => String(n).padStart(2, '0');
  const abs = Math.abs(minutes);
  return `${minutes < 0 ? '-' : ''}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
