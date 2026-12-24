// Aucun appel réseau : réponses d'Environnement Canada enregistrées le 24 décembre 2026.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  FORECAST_LIFE, MARINE_CHECK, activeAlerts, createReader, marineState, parseAlerts, parseCity, parseMarine, parseTimes,
  radarUrl, skyOf, upcoming,
} from '../public/ec.js';
import { createAppServer } from '../src/app.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const at = (iso) => Date.parse(iso) / 1000;
const NOW = at('2026-12-24T13:20:00Z');

test('la CSP ne permet que les sources prévues', async () => {
  const app = createAppServer({}, {}).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const response = await fetch(`http://127.0.0.1:${app.address().port}/`);
  app.close();
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /^default-src 'self';/);
  assert.deepEqual(csp.match(/https?:[^ ;]+/g).filter((source) => !source.endsWith('.weather.gc.ca')), []);
  assert.doesNotMatch(csp, /unsafe|\*/);
});

test('regroupe jour et nuit, et garde les textes officiels', () => {
  const city = parseCity(fixture('ec-city.json'));
  assert.equal(city.issued, at('2026-12-24T10:00:00Z'));
  assert.equal(city.days.length, 7);
  assert.deepEqual([city.days[0].day.name, city.days[0].day.temp, city.days[0].night.temp], ["Aujourd'hui", 9, 1]);
  assert.match(city.days[0].day.text, /20 à 30 mm/);
  assert.equal(city.days[6].night, undefined);
  assert.equal(city.hours.length, 24);
  assert.deepEqual(city.hours[0], { t: at('2026-12-24T14:00:00Z'), temp: 3, sky: 'rain', condition: 'Pluie parfois forte', chance: 100 });
});

test('un bulletin de soirée commence par la nuit', () => {
  const raw = JSON.parse(fixture('ec-city.json'));
  raw.properties.forecastGroup.forecasts.shift();
  const { days } = parseCity(JSON.stringify(raw));
  assert.equal(days[0].day, undefined);
  assert.equal(days[0].night.name, 'Ce soir et cette nuit');
  assert.equal(days[1].day.name, 'Vendredi');
});

test('retire les heures passées et un bulletin trop vieux', () => {
  const city = parseCity(fixture('ec-city.json'));
  assert.equal(upcoming(city, at('2026-12-24T20:30:00Z')).hours[0].t, at('2026-12-24T21:00:00Z'));
  assert.equal(upcoming(city, city.issued + FORECAST_LIFE), null);
  assert.equal(upcoming(null, NOW), null);
});

test('montre les avis en vigueur, tels quels, puis les retire à leur expiration', () => {
  const raw = JSON.parse(fixture('ec-alerts.json'));
  const alerts = parseAlerts(fixture('ec-alerts.json'));
  assert.deepEqual(activeAlerts(alerts, NOW).map(({ name }) => name), ['avertissement de pluie', 'avertissement de pluie verglaçante']);
  assert.equal(alerts[0].text, raw.features[0].properties.alert_text_fr);
  assert.equal(activeAlerts(alerts, at('2026-12-24T17:01:28Z')).length, 1);
  assert.equal(activeAlerts(alerts, at('2026-12-25T01:03:00Z')).length, 0);
  raw.features[0].properties.status_en = 'ended';
  assert.equal(activeAlerts(parseAlerts(JSON.stringify(raw)), NOW).length, 1);
});

test('un code d’icône inconnu ne donne aucune icône', () => {
  assert.equal(skyOf(14), 'snow');
  assert.equal(skyOf(29), null);
  assert.equal(skyOf(undefined), null);
});

test('garde la dernière réponse pendant une panne et espace les lectures', async () => {
  const saved = new Map();
  const storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  let now = NOW;
  let calls = 0;
  let answer = () => new Response('[1]');
  const options = { storage, clock: () => now, fetcher: async () => { calls += 1; return answer(); } };
  const reader = createReader('x', 'https://api.weather.gc.ca/', JSON.parse, 600, options);
  assert.equal(await reader.refresh(), true);
  now += 599;
  assert.equal(await reader.refresh(), false);
  answer = () => new Response('', { status: 503 });
  now += 1;
  await reader.refresh();
  assert.deepEqual(reader.state, { at: NOW, data: [1], failing: true });
  now += 60;
  await reader.refresh();
  assert.equal(calls, 2);
  answer = () => new Response('[2]');
  now += 60;
  await reader.refresh();
  assert.deepEqual([reader.state.data, reader.state.failing], [[2], false]);
  // Page rouverte : la copie sert tout de suite, sans nouvelle lecture.
  const again = createReader('x', 'https://api.weather.gc.ca/', JSON.parse, 600, options);
  assert.equal(await again.refresh(), false);
  assert.deepEqual(again.state.data, [2]);
});

test('lit le bulletin maritime de la zone, sans inventer de vagues', () => {
  const marine = parseMarine(fixture('ec-marine.json'));
  assert.equal(marine.zone, "Beauport à L'Isle-aux-Coudres");
  assert.equal(marine.issued, at('2026-12-24T08:00:00Z'));
  assert.match(marine.wind, /20 à 30 noeuds/);
  assert.deepEqual(marine.next.map(({ name }) => name), ['Samedi', 'Dimanche', 'Lundi']);
  assert.deepEqual(marine.warnings, [{ name: 'Avertissement de coups de vent', status: 'EN VIGUEUR' }]);
  assert.equal('waves' in marine, false);
});

test("n'affirme plus un avertissement maritime sans lecture récente", () => {
  const data = parseMarine(fixture('ec-marine.json'));
  assert.equal(marineState({ data, at: NOW }, NOW + 60).verified, true);
  assert.equal(marineState({ data, at: NOW }, NOW + MARINE_CHECK).verified, false);
  assert.equal(marineState({ data, at: NOW }, data.issued + 86401), null);
  assert.equal(marineState({ data: null, at: null }, NOW), null);
});

test('ne demande au radar que les heures qu’il offre', () => {
  const times = parseTimes(fixture('ec-radar.xml'));
  assert.equal(times.length, 10);
  assert.equal(times.at(-1), at('2026-12-24T13:12:00Z'));
  assert.equal(times[0], at('2026-12-24T12:18:00Z'));
  const url = new URL(radarUrl(times[0], '0,0,1,1'));
  assert.equal(url.origin, 'https://geo.weather.gc.ca');
  assert.equal(url.searchParams.get('time'), '2026-12-24T12:18:00Z');
  assert.throws(() => parseTimes('<ServiceExceptionReport/>'));
});

test('le service worker laisse passer les autres sites : les images radar ne s’accumulent pas', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8');
  const listeners = {};
  new Function('self', 'location', source)({ addEventListener: (name, listener) => { listeners[name] = listener; } }, { origin: 'https://exemple.test' });
  let answered = false;
  listeners.fetch({ request: { method: 'GET', url: radarUrl(NOW, '0,0,1,1') }, respondWith: () => { answered = true; } });
  assert.equal(answered, false);
});
