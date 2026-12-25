import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createAppServer } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { hourlyIncrease, openStore } from '../src/db.js';
import { createIngestServer } from '../src/ingest.js';
import { parseReading } from '../src/parse.js';
import { clearSkyLux, skyCondition, sunAltitude } from '../src/sky.js';

const NOW = Math.floor(Date.parse('2026-12-24T12:00:00Z') / 1000);
const QUIET = { error() {} };
const servers = [];
after(() => servers.forEach((s) => { s.close(); s.closeAllConnections(); }));

const atlas = (fields = {}) => new URLSearchParams({
  dateutc: '2026-12-24T12:00:00', id: '24C86EAAAAAA', mt: 'Atlas', sensor: '00000001',
  tempf: '50.0', humidity: '60', windspeedmph: '10', windgustmph: '20', winddir: '270',
  baromin: '30.00', dailyrainin: '0.10', uvindex: '3', strikecount: '7', sensorbattery: 'low', rssi: '4', ...fields,
});
const at = (ts, fields) => ({ ...parseReading(atlas(fields), NOW), ts });

async function listen(server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('convertit une lecture Atlas en unités métriques', () => {
  const r = parseReading(atlas(), NOW);
  assert.equal(r.ts, NOW);
  assert.equal(r.temp_c, 10);
  assert.equal(r.wind_kmh, 16.09);
  assert.equal(r.rain_day_mm, 2.54);
  assert.equal(r.pressure_hpa, 1015.92);
  assert.equal(r.battery, 'low');
});

test('rejette les lectures fantômes et inexploitables', () => {
  assert.equal(parseReading(atlas({ tempf: '-40.0', humidity: '1', dailyrainin: '0' }), NOW), null);
  assert.equal(parseReading(new URLSearchParams('mt=Atlas&tempf=50'), NOW), null);
  assert.equal(parseReading(atlas({ tempf: 'abc', humidity: '' }), NOW).temp_c, null);
});

test("remplace une heure implausible par l'heure du serveur", () => {
  assert.equal(parseReading(atlas({ dateutc: '1970-01-01T00:00:00' }), NOW).ts, NOW);
  assert.equal(parseReading(atlas({ dateutc: 'now' }), NOW).ts, NOW);
});

test('additionne la pluie malgré la remise à zéro de minuit', () => {
  const store = openStore(':memory:');
  store.saveMany([
    at(NOW - 25 * 3600, { dailyrainin: '0.50' }),  // avant la période : sert de référence
    at(NOW - 20 * 3600, { dailyrainin: '0.60' }),  // +0,10
    at(NOW - 10 * 3600, { dailyrainin: '0.00' }),  // minuit
    at(NOW - 10 * 3600 + 30, { dailyrainin: '0.00' }),
    at(NOW - 5 * 3600, { dailyrainin: '0.20' }),   // +0,20
    at(NOW, { dailyrainin: '0.20' }),
  ]);
  assert.ok(Math.abs(store.history(24, NOW).stats.rainTotal - 0.3 * 25.4) < 0.02);
  assert.equal(store.history(12, NOW), null);
  const two = store.history(48, NOW);
  assert.deepEqual([two.to - two.from, two.step], [48 * 3600, 1800]);
});

test('distingue remise à zéro, valeur aberrante et coupure pendant la nuit', () => {
  const sum = (values, gap = 30, daily = true) => {
    const start = new Date(2026, 5, 10, 20).getTime() / 1000;
    const rows = values.map((v, i) => ({ ts: start + i * gap, v }));
    return hourlyIncrease(rows, start - 1, daily).reduce((s, r) => s + r.amount, 0);
  };
  assert.equal(sum([10, 0, 10, 11]), 1);          // un seul faux zéro
  assert.equal(sum([10, 12, 11, 13]), 3);         // lectures dans le désordre
  assert.equal(sum([10, 0, 0, 2]), 2);            // vraie remise à zéro
  assert.equal(sum([10, 30], 10 * 3600), 30);     // 20 h -> 6 h : nouveau jour
  assert.equal(sum([10, 30], 10 * 3600, false), 20); // les éclairs ne repartent pas à minuit
});

test("n'affiche pas zéro quand la pluie n'est pas mesurée", () => {
  const store = openStore(':memory:');
  store.save({ ...at(NOW), rain_day_mm: null });
  assert.equal(store.lastDay(NOW).rainTotal, null);
});

test("déduit l'état du ciel des mesures", () => {
  const montreal = [45.5, -73.6];
  const at = (iso) => Date.parse(iso) / 1000;
  const noon = at('2026-06-21T17:00:00Z');
  // Midi solaire au solstice d'été : 90 - 45,5 + 23,44 = 67,9°
  assert.ok(Math.abs(sunAltitude(noon, ...montreal) - 67.9) < 0.3);
  // Lever du soleil à Montréal le 24 décembre 2026 : environ 7 h 33
  assert.ok(Math.abs(sunAltitude(at('2026-12-24T12:33:00Z'), ...montreal) + 0.8) < 0.5);

  const clear = clearSkyLux(67.9);
  const sky = (fields, ts = noon) => skyCondition({ lux: clear, temp: 20, rain: 0, strikes: 0, ...fields }, ts, ...montreal);
  assert.equal(sky({}), 'sunny');
  assert.equal(sky({ lux: clear * 0.45 }), 'partly');
  assert.equal(sky({ lux: clear * 0.15 }), 'cloudy');
  assert.equal(sky({ rain: 0.25 }), 'rain');
  assert.equal(sky({ rain: 0.25, temp: -3 }), 'snow');
  assert.equal(sky({ rain: 0.25, strikes: 2 }), 'storm');
  assert.equal(sky({}, at('2026-06-22T05:00:00Z')), 'night');
  assert.equal(sky({}, at('2026-06-21T09:30:00Z')), 'sunrise');
  assert.equal(sky({}, at('2026-06-22T00:20:00Z')), 'sunset');
  assert.equal(sky({ lux: null }), null);
  assert.equal(sky({ lux: null, temp: null, rain: null, strikes: null }), null);
  assert.equal(skyCondition({ lux: 9, temp: 20, rain: 0, strikes: 0 }, noon, null, null), null);
});

test('ignore les doublons et combine les messages partiels', () => {
  const store = openStore(':memory:');
  store.save(at(NOW));
  store.save(at(NOW));
  store.save({ ...at(NOW + 30), temp_c: null });
  assert.equal(store.current().temp_c, 10);
  assert.equal(store.current().lastSeen, NOW + 30);
});

test('regroupe les lectures par tranche de temps et conserve les extrêmes', () => {
  const store = openStore(':memory:');
  store.saveMany([at(NOW - 7200, { tempf: '32' }), at(NOW - 7170, { tempf: '50' }), at(NOW - 3600, { tempf: '68' })]);
  const { points } = store.history(168, NOW);
  assert.deepEqual(points.map((p) => [p.t, p.temp, p.tempMin, p.tempMax]), [[NOW - 7200, 5, 0, 10], [NOW - 3600, 20, 20, 20]]);
});

test('refuse de démarrer en production sans secrets', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /HUB_ID, LATITUDE, LONGITUDE, TZ/);
  assert.equal(loadConfig({}).forward, false);
});

test('retransmet à AcuRite la requête intacte et relaie sa réponse', async () => {
  const seen = [];
  let status = 200;
  const acurite = http.createServer((req, res) => {
    seen.push([req.method, req.url]);
    res.writeHead(status).end('{"timezone":"-03:30"}');
  });
  const forwardUrl = `http://127.0.0.1:${await listen(acurite)}`;
  const store = openStore(':memory:');
  const config = { ...loadConfig({}), forward: true, forwardUrl, hubId: '24C86EAAAAAA' };
  const base = `http://127.0.0.1:${await listen(createIngestServer(config, store, QUIET))}`;
  const path = `/weatherstation/updateweatherstation?&${atlas()}`;

  const res = await fetch(base + path, { method: 'POST' });
  assert.equal(await res.text(), '{"timezone":"-03:30"}');
  assert.deepEqual(seen, [['POST', path]]);
  assert.equal(store.current().temp_c, 10);

  const stranger = `/weatherstation/updateweatherstation?${atlas({ id: '24C86EBBBBBB' })}`;
  assert.equal((await fetch(base + stranger)).status, 403);
  assert.equal(seen.length, 1);

  status = 400;
  assert.equal((await fetch(base + path, { method: 'POST' })).status, 400);

  acurite.close(); acurite.closeAllConnections(); // AcuRite en panne : le hub reçoit quand même une réponse
  const offline = await fetch(base + path, { method: 'POST' });
  assert.equal(offline.status, 200);
  assert.equal((await offline.json()).timezone, '-03:30');
});

test('accepte une connexion TLS 1.1, comme celle du hub Access', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meteo-'));
  const [tlsKey, tlsCert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=test', '-days', '1',
    '-keyout', tlsKey, '-out', tlsCert], { stdio: 'ignore' });
  const store = openStore(':memory:');
  const port = await listen(createIngestServer({ ...loadConfig({}), tlsKey, tlsCert }, store, QUIET));
  const [protocol, headers] = await new Promise((resolve, reject) => {
    const req = https.request({
      port, host: '127.0.0.1', method: 'POST', path: `/weatherstation/updateweatherstation?${atlas()}`,
      rejectUnauthorized: false, minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0',
    }, (res) => { const p = res.socket.getProtocol(); res.resume().on('end', () => resolve([p, res.rawHeaders])); });
    req.on('error', reject).end();
  });
  assert.equal(protocol, 'TLSv1.1');
  // Le hub distingue les majuscules : même forme que la réponse d'AcuRite.
  assert.deepEqual(headers.filter((_, i) => i % 2 === 0), ['Date', 'Content-Type', 'Content-Length', 'Connection']);
  assert.equal(store.current().temp_c, 10);
});

test("sert l'app et l'API en lecture seule, sans mot de passe", async () => {
  const base = `http://127.0.0.1:${await listen(createAppServer(loadConfig({}), openStore(':memory:'), QUIET))}`;
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(`${base}/api/weather`)).status, 200);
  assert.equal((await fetch(`${base}/api/weather?hours=5`)).status, 400);
  assert.equal((await fetch(`${base}/api/weather`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  // La page porte la même version que le serveur : sinon l'app se rechargerait à chaque retour.
  const { version } = await (await fetch(`${base}/api/version`)).json();
  assert.match(version, /^[0-9a-f]{16}$/);
  assert.ok((await (await fetch(base)).text()).includes(`<meta name="version" content="${version}">`));
});

test('la page peut être trouvée et partagée, pas les données brutes', async () => {
  const base = `http://127.0.0.1:${await listen(createAppServer(loadConfig({}), openStore(':memory:'), QUIET))}`;
  const page = await fetch(base);
  assert.equal(page.headers.get('x-robots-tag'), null);
  assert.equal((await fetch(`${base}/api/weather`)).headers.get('x-robots-tag'), 'noindex');
  const html = await page.text();
  for (const name of ['og:title', 'og:description', 'og:image', 'og:url']) assert.match(html, new RegExp(`property="${name}" content="[^"]+"`));
  const image = html.match(/og:image" content="https:\/\/[^/]+(\/[^"]+)"/)[1];
  assert.equal((await fetch(base + image)).headers.get('content-type'), 'image/png');
  for (const file of ['robots.txt', 'sitemap.xml']) assert.equal((await fetch(`${base}/${file}`)).status, 200);
});

test('un fichier inchangé n’est pas envoyé de nouveau', async () => {
  const base = `http://127.0.0.1:${await listen(createAppServer(loadConfig({}), openStore(':memory:'), QUIET))}`;
  const etag = (await fetch(`${base}/style.css`)).headers.get('etag');
  const ask = async (value) => (await fetch(`${base}/style.css`, { headers: { 'if-none-match': value } })).status;
  assert.equal(await ask(etag), 304);
  assert.equal(await ask(`W/${etag}`), 304);
  assert.equal(await ask('"autre"'), 200);
});
