// Aucun appel réseau. Phases de référence : éclipses de 2026 et 2027 (une éclipse a lieu à la nouvelle ou à la pleine lune).
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { airNow, airRisk, moonAngle, moonAt, moonEvents, moonPath, parseAirView } from '../public/sky.js';
import { AIR_URL, airIndex, createAir, parseAir } from '../src/air.js';
import { createAppServer } from '../src/app.js';

const at = (iso) => Date.parse(iso) / 1000;
const START = at('2026-12-25T00:00:00Z');

test('lune : nouvelle aux éclipses de Soleil, pleine aux éclipses de Lune', () => {
  for (const eclipse of ['2026-08-12T17:37:00Z', '2027-02-06T15:56:00Z', '2027-08-02T10:05:00Z']) {
    const angle = moonAngle(at(eclipse));
    assert.ok(Math.min(angle, 360 - angle) < 0.6, `${eclipse} : ${angle}`);
    assert.equal(moonAt(at(eclipse)).phase, 'Nouvelle lune');
  }
  assert.ok(Math.abs(moonAngle(at('2026-08-28T04:18:00Z')) - 180) < 0.6);
  assert.ok(Math.abs(moonAt(at('2027-01-25T00:00:00Z')).dark - at('2027-02-06T15:56:00Z')) < 3600);
  assert.ok(Math.abs(moonAt(at('2026-08-15T00:00:00Z')).full - at('2026-08-28T04:18:00Z')) < 3600);
});

test('lune : phase, part éclairée et prochaine pleine lune toujours à venir', () => {
  for (let day = 0; day < 60; day++) {
    const t = START + day * 86400;
    const { full, lit, angle } = moonAt(t);
    assert.ok(full >= t - 3600 && full - t < 30 * 86400, String(day));
    assert.ok(Math.abs(moonAngle(full) - 180) < 0.01);
    assert.ok(lit >= 0 && lit <= 1);
    assert.doesNotMatch(moonPath(angle), /NaN/);
  }
  const now = moonAt(at('2026-12-25T12:00:00Z'));
  assert.equal(now.phase, 'Gibbeuse décroissante');
  assert.ok(now.lit > 0.95);
  // Croissant : le bord éclairé est à droite quand la lune croît, à gauche quand elle décroît.
  assert.match(moonPath(45), /0 0 1 12 21\.5A6\.72 9\.5 0 0 0 /);
  assert.match(moonPath(315), /0 0 0 12 21\.5A6\.72 9\.5 0 0 1 /);
  assert.match(moonPath(135), /0 0 1 12 21\.5A6\.72 9\.5 0 0 1 /);
});

test('lune : lever et coucher, à deux minutes près de l’Observatoire naval américain', () => {
  // Heures UTC pour 47,44° N, 70,50° O, publiées par aa.usno.navy.mil.
  for (const [from, rise, set] of [
    ['2026-12-25T00:00', '2026-12-25T22:58', '2026-12-25T14:08'], ['2026-12-31T00:00', '2026-12-31T05:35', '2026-12-31T16:16'],
    ['2027-01-08T00:00', '2027-01-08T13:14', null], ['2027-06-15T03:00', '2027-06-15T21:54', '2027-06-15T06:01'],
    ['2027-06-22T00:00', '2027-06-22T02:42', '2027-06-22T12:00']]) {
    const events = moonEvents(at(`${from}:00Z`), 47.44, -70.5);
    assert.equal(events.length, 2);
    assert.ok(events[0].t < events[1].t);
    for (const [expected, rises] of [[rise, true], [set, false]]) {
      if (!expected) continue;
      const { t } = events.find((event) => event.rises === rises);
      assert.ok(Math.abs(t - at(`${expected}:00Z`)) <= 120, `${expected} : ${new Date(t * 1000).toISOString()}`);
    }
  }
  for (let day = 0; day < 60; day++) assert.equal(moonEvents(START + day * 86400, 47.44, -70.5).length, 2);
});

const answer = (change = () => {}) => {
  const time = Array.from({ length: 48 }, (_, i) => START + i * 3600);
  const units = Object.fromEntries(['ozone', 'nitrogen_dioxide', 'pm2_5'].map((name) => [name, 'μg/m³']));
  const data = { hourly_units: units, hourly: { time, ozone: time.map(() => 71), nitrogen_dioxide: time.map(() => 2.9), pm2_5: time.map(() => 0.3) } };
  change(data);
  return JSON.stringify(data);
};

test('air : la formule canadienne, sur trois heures, et rien sans mesure complète', () => {
  // 40 ppb d'ozone, 20 ppb de dioxyde d'azote et 10 µg/m³ de particules : 2,09 + 1,69 + 0,47
  assert.ok(Math.abs(airIndex(40 * 1.96, 20 * 1.88, 10) - 4.25) < 0.02);
  assert.deepEqual(parseAir(answer())[0], [START + 2 * 3600, 2]);
  assert.equal(parseAir(answer(({ hourly }) => { hourly.pm2_5.fill(0); hourly.ozone.fill(0); hourly.nitrogen_dioxide.fill(0); }))[0][1], 1); // jamais zéro
  assert.ok(!parseAir(answer(({ hourly }) => { hourly.ozone[10] = null; })).some(([t]) => [10, 11, 12].includes((t - START) / 3600)));
  assert.throws(() => parseAir(answer(({ hourly_units: units }) => { units.ozone = 'ppb'; })));
  for (const text of ['{}', 'null', '{"error":true}']) assert.throws(() => parseAir(text), text);
  assert.match(AIR_URL, /^https:\/\/air-quality-api\.open-meteo\.com\/v1\/air-quality\?latitude=47\.44/);
  assert.deepEqual([1, 3, 4, 6, 7, 10, 11].map(airRisk), ['risque faible', 'risque faible', 'risque modéré', 'risque modéré', 'risque élevé', 'risque élevé', 'risque très élevé']);
});

test('air : API, puis cote de l’heure en cours, inconnue après 12 h', async () => {
  let now = START + 5 * 3600 + 60;
  const air = createAir({ clock: () => now, log: { error() {} }, fetcher: async () => new Response(answer(), { headers: { 'content-type': 'application/json' } }) });
  const app = createAppServer({}, {}, console, null, null, null, null, null, air).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const url = `http://127.0.0.1:${app.address().port}/api/air`;
  try {
    assert.equal((await fetch(url)).status, 404);
    await air.refresh();
    const data = parseAirView(await (await fetch(url)).text());
    assert.equal(data.hours[0][0], START + 5 * 3600);
    assert.equal(airNow(data, now), 2);
    assert.equal(airNow(data, now + 14 * 3600), null); // vieille copie de l'appareil
    assert.equal(airNow(null, now), null);
    now += 12 * 3600;
    assert.equal(air.view(), null);
  } finally { app.close(); }
  for (const text of ['{}', 'null', '{"hours":[["x",1]]}']) assert.throws(() => parseAirView(text), text);
});
