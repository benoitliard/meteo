// Aucun appel réseau : réponse d'Open-Meteo imitée.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createAppServer } from '../src/app.js';
import { MODELS_URL, createModels, parseModels } from '../src/models.js';

const START = Date.parse('2026-12-27T00:00:00Z') / 1000;
const END = Date.parse('2026-12-29T12:00:00Z') / 1000;
const NAMES = ['gem_global', 'ecmwf_ifs025', 'gfs_global', 'icon_global'];
/** Par heure et par modèle : la pluie donnée, et deux fois moins de neige. */
function answer(rates, change = () => {}) {
  const time = Array.from({ length: 72 }, (_, i) => START + i * 3600);
  const data = { hourly: { time }, hourly_units: {} };
  NAMES.forEach((name, k) => {
    data.hourly[`rain_${name}`] = time.map(() => rates[k]);
    data.hourly[`snowfall_${name}`] = time.map(() => rates[k] / 2);
    data.hourly_units[`rain_${name}`] = 'mm';
    data.hourly_units[`snowfall_${name}`] = 'cm';
  });
  change(data);
  return JSON.stringify(data);
}

test('modèles : le plus bas et le plus haut, de 12 h UTC à 12 h UTC', () => {
  const days = parseModels(answer([2, 1, 0, 1.5]));
  assert.deepEqual(days[`amounts ${END}`], { rain: [0, 48], snow: [0, 24] });
  assert.deepEqual(Object.keys(days).map((key) => (Number(key.split(' ')[1]) - END) / 86400), [-1, 0]); // journées complètes seulement
  // L'heure de 12 h appartient à la journée qui finit.
  const edge = parseModels(answer([0, 0, 0, 0], ({ hourly }) => { hourly.rain_gem_global[60] = 5; }));
  assert.deepEqual(edge[`amounts ${END}`].rain, [0, 5]);
  assert.match(MODELS_URL, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=47\.44/);
});

test('modèles : une heure absente écarte le modèle, et deux modèles ne suffisent pas', () => {
  const hole = (...names) => ({ hourly }) => names.forEach((name) => { hourly[`rain_${name}`][40] = null; });
  assert.deepEqual(parseModels(answer([2, 1, 0, 1], hole('gem_global')))[`amounts ${END}`].rain, [0, 24]);
  assert.equal(parseModels(answer([2, 1, 0, 1], hole('gem_global', 'gfs_global')))[`amounts ${END}`], null);
  assert.throws(() => parseModels(answer([1, 1, 1, 1], (data) => { data.hourly_units.snowfall_gfs_global = 'inch'; })));
  for (const text of ['{}', 'null', '{"error":true}']) assert.throws(() => parseModels(text), text);
});

test('modèles : une panne garde la dernière lecture, 12 h au plus', async () => {
  let now = START;
  let down = true;
  const models = createModels({ log: { error() {} }, clock: () => now,
    fetcher: async () => (down ? new Response('', { status: 502 }) : new Response(answer([1, 1, 1, 1]), { headers: { 'content-type': 'application/json; charset=utf-8' } })) });
  const app = createAppServer({}, {}, console, null, null, null, null, models).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const url = `http://127.0.0.1:${app.address().port}/api/models`;
  try {
    await models.refresh();
    assert.equal((await fetch(url)).status, 404);
    down = false;
    await models.refresh();
    assert.deepEqual((await (await fetch(url)).json())[`amounts ${END}`], { rain: [24, 24], snow: [12, 12] });
    down = true;
    now += 11 * 3600;
    await models.refresh();
    assert.ok(models.view());
    now += 3600;
    assert.equal(models.view(), null);
  } finally { app.close(); }
});
