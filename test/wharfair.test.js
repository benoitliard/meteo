// Aucun appel réseau : extrait réel de la page de la Ville, lu le 25 décembre 2026 (centre-ville muet, quai en service).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseWharfAir as parseView } from '../public/api.js';
import { openStore } from '../src/db.js';
import { AIR_PAGE, createWharfAir, parseWharfAir, wharfAirView } from '../src/wharfair.js';

const HTML = readFileSync(join(import.meta.dirname, 'fixtures/weather-stations.html'), 'utf8');
const AIR = { temp: 1, feels: -3, low: 1, high: 11, wind: 11, from: 242, humidity: 70 };
const QUIET = { error() {} };

test('lit la station du quai, et pas celle du centre-ville', () => {
  assert.deepEqual(parseWharfAir(HTML), AIR);
});

test('une valeur absente reste inconnue ; une station muette ou absente est refusée', () => {
  assert.equal(parseWharfAir(HTML.replace('Ressenti : -3 °C', 'Ressenti :')).feels, null);
  assert.equal(parseWharfAir(HTML.replace('WSW 242 °', '')).from, null);
  assert.throws(() => parseWharfAir(HTML.replace('70 %', '0 %')), /muette/);
  assert.throws(() => parseWharfAir(HTML.replace('11 km/h', '999 km/h')), /muette/);
  assert.throws(() => parseWharfAir(HTML.replace('accordion-station-quai', 'autre')), /absente/);
});

test('retient le dernier changement, même après un redémarrage, et garde la mesure pendant une panne', async () => {
  const store = openStore(':memory:');
  let now = 1000;
  let html = HTML;
  const urls = [];
  const fetcher = async (url) => { urls.push(url); return new Response(html, { status: html ? 200 : 500, headers: { 'content-type': 'text/html' } }); };
  const make = (worker) => createWharfAir(store, { worker, fetcher, log: QUIET, clock: () => now });
  assert.equal(wharfAirView(store, now).air, null);
  await make('').refresh();
  now = 1300;
  await make('https://relais.test').refresh();
  assert.deepEqual(urls, [AIR_PAGE, 'https://relais.test/stations-meteo']);
  assert.deepEqual(wharfAirView(store, now), { now, air: AIR, since: 1000, read: 1300, failing: false });
  now = 1600;
  html = HTML.replace('WSW 242 °', 'WSW 243 °');
  await make('').refresh();
  assert.equal(wharfAirView(store, now).since, 1600);
  now = 1900;
  html = '';
  await make('').refresh();
  assert.deepEqual(wharfAirView(store, now), { now, air: { ...AIR, from: 243 }, since: 1600, read: 1600, failing: true });
  store.close();
});

test("l'app refuse une réponse incomplète et ne devine aucune valeur", () => {
  const view = { now: 5, air: AIR, since: 1, read: 4 };
  assert.deepEqual(parseView(JSON.stringify(view)), view);
  assert.equal(parseView(JSON.stringify({ ...view, air: { ...AIR, wind: null } })).air, null);
  assert.equal(parseView(JSON.stringify({ ...view, air: null, since: null, read: null })).air, null);
  for (const text of ['{}', 'null', '<html>']) assert.throws(() => parseView(text), text);
});
