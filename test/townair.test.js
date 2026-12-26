// Aucun appel réseau : extrait réel de la page de la Ville, lu le 25 décembre 2026 (centre-ville muet, quai en service).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { airState, parseMountain, parseWharfAir as parseView } from '../public/api.js';
import { openStore } from '../src/db.js';
import { AIR_PAGE, createTownAir, mountainView, parseStationAir, wharfAirView } from '../src/townair.js';

const HTML = readFileSync(join(import.meta.dirname, 'fixtures/weather-stations.html'), 'utf8');
const AIR = { temp: 1, feels: -3, low: 1, high: 11, wind: 11, from: 242, humidity: 70 };
const QUIET = { error() {} };

test('lit la station du quai, et pas celle du centre-ville', () => {
  assert.deepEqual(parseStationAir(HTML), AIR);
});

test('une valeur absente reste inconnue ; une station muette ou absente est refusée', () => {
  assert.equal(parseStationAir(HTML.replace('Ressenti : -3 °C', 'Ressenti :')).feels, null);
  assert.equal(parseStationAir(HTML.replace('WSW 242 °', '')).from, null);
  assert.throws(() => parseStationAir(HTML.replace('70 %', '0 %')), /muette/);
  assert.throws(() => parseStationAir(HTML.replace('11 km/h', '999 km/h')), /muette/);
  assert.throws(() => parseStationAir(HTML.replace('accordion-station-quai', 'autre')), /absente/);
});

test('retient le dernier changement, même après un redémarrage, et garde la mesure pendant une panne', async () => {
  const store = openStore(':memory:');
  let now = 1000;
  let html = HTML;
  const urls = [];
  const fetcher = async (url) => { urls.push(url); return new Response(html, { status: html ? 200 : 500, headers: { 'content-type': 'text/html' } }); };
  const make = (worker) => createTownAir(store, { worker, fetcher, log: QUIET, clock: () => now });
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

test('lit les trois stations en montagne ; une station muette n’arrête pas les autres', async () => {
  const store = openStore(':memory:');
  const html = HTML.replace('90 %', '0 %'); // Lac Double muet
  const fetcher = async () => new Response(html, { headers: { 'content-type': 'text/html' } });
  await createTownAir(store, { fetcher, log: QUIET, clock: () => 1000 }).refresh();
  const { stations } = parseMountain(JSON.stringify(mountainView(store, 1000)));
  assert.deepEqual(stations.map(({ id, air }) => [id, air]), [
    ['seminaire-lac-a-foin', { temp: -7, feels: -10, low: -7, high: 8, wind: 6, from: 160, humidity: 92 }],
    ['lac-double', null],
    ['grands-jardins', { temp: -3, feels: -5, low: -3, high: 1, wind: 4, from: 91, humidity: 75 }],
  ]);
  assert.equal(wharfAirView(store, 1000).failing, false);
  store.close();
});

test('dit quand une mesure est ancienne ou figée', () => {
  const now = 100_000;
  assert.equal(airState({ since: now - 3600, read: now - 300 }, now), null);
  assert.equal(airState({ since: now - 3600, read: now - 1500 }, now), 'late');
  assert.equal(airState({ since: now - 4 * 3600, read: now - 300 }, now), 'frozen');
});
