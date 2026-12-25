// Aucun appel réseau : le Worker est imité.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAmounts, createOutlook, keysFor, needed, planHour } from '../public/amounts.js';
import { parseCity } from '../public/ec.js';
import { createAppServer } from '../src/app.js';
import { createForecast } from '../src/forecast.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const NOW = Date.parse('2026-12-24T13:20:00Z') / 1000;
const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');
const CITY = parseCity(fixture('ec-city.json'));

const NEXT = '<Dimension name="time" default="2026-12-24T13:12:00Z">2026-12-24T13:12:00Z/2026-12-24T14:24:00Z/PT6M</Dimension>'
  + '<Dimension name="reference_time" units="ISO8601" default="2026-12-24T13:12:00Z" multipleValues="1">2026-12-24T10:12:00Z/2026-12-24T13:12:00Z/PT6M</Dimension>';
const value = (v, run) => new Response(JSON.stringify({ features: [{ properties: { value: v, dim_reference_time: run } }] }));

function world({ answer = () => null } = {}) {
  const asked = [];
  let now = NOW;
  const fetcher = async (url) => {
    if (url.includes('_Wind')) return new Response('', { status: 502 }); // le vent a ses propres tests : wind.test.js
    asked.push(url);
    const special = answer(url, asked);
    if (special) return special;
    if (url.endsWith('/bulletin')) return new Response(fixture('ec-city.json'));
    if (url.includes('GetCapabilities') && url.includes('Extrapolation')) return new Response(NEXT);
    if (url.includes('GetCapabilities')) return new Response(fixture('ec-radar.xml'));
    if (url.includes('GetMap')) return new Response(PNG, { headers: { 'content-type': 'image/png' } });
    return value(0.001, '2026-12-24T00:00:00Z');
  };
  const forecast = createForecast({ worker: 'https://pont.test', fetcher, log: { error() {} }, clock: () => now });
  return { forecast, asked, wait: (s) => { now += s; } };
}

test('lit tout par le Worker, une seule fois, puis le sert à l’app', async () => {
  const { forecast, asked } = world();
  assert.equal(forecast.amounts(), null);
  assert.equal(forecast.times(), null);
  await forecast.refresh();
  assert.ok(asked.every((url) => url.startsWith('https://pont.test/')));
  assert.equal(asked.filter((url) => url.includes('GetMap')).length, 66); // dix heures observées et douze prévues, trois zooms
  const before = asked.length;
  await forecast.refresh();
  assert.equal(asked.length, before + 3); // bulletin, heures du radar et de l'extrapolation seulement

  const app = createAppServer({}, {}, console, null, forecast).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}/api`;
  const times = await (await fetch(`${base}/radar`)).json();
  assert.equal(times.length, 10);
  const image = await fetch(`${base}/radar/2/${times[0]}.png`);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  assert.equal((await fetch(`${base}/radar/9/${times[0]}.png`)).status, 404);
  const next = await (await fetch(`${base}/radar/next`)).json();
  assert.equal(next.run, times.at(-1));
  assert.equal(next.times.length, 12);
  assert.equal(next.times[0], next.run + 360);
  assert.equal((await fetch(`${base}/radar/next/${next.run}/0/${next.times.at(-1)}.png`)).status, 200);
  assert.equal((await fetch(`${base}/radar/next/${next.run - 360}/0/${next.times[0]}.png`)).status, 404); // autre calcul
  const ready = await (await fetch(`${base}/forecast`)).json();
  app.close();

  // L'app n'a plus rien à lire à la source.
  const direct = async () => assert.fail('lecture directe');
  const groups = CITY.hours.map((hour) => keysFor(hour, planHour(hour, CITY.precipitation)));
  const amounts = createAmounts(() => ({ issued: CITY.issued, groups }), { storage: null }, direct, async () => ready);
  await amounts.warm();
  for (let i = 0; i < 40 && groups.flat().some((key) => !(key in amounts.valuesFor(CITY.issued))); i++) await amounts.reload();
  assert.ok(groups.flat().every((key) => key in amounts.valuesFor(CITY.issued)));
  const outlook = createOutlook(() => CITY, () => {}, { storage: null }, direct, async () => ready,
    async () => Object.fromEntries(needed(CITY).filter((key) => key.startsWith('amounts ')).map((key) => [key, null])));
  await outlook.warm();
  assert.equal(Object.keys(outlook.state.data).length, 9); // quatre probabilités, cinq journées de quantités
});

test('une extrapolation refusée laisse le radar intact, et un vieux calcul n’est plus servi', async () => {
  const refused = world({ answer: (url) => (url.includes('Extrapolation') ? new Response('', { status: 400 }) : null) });
  await refused.forecast.refresh();
  assert.equal(refused.forecast.times().length, 10);
  assert.equal(refused.forecast.next(), null);
  const { forecast, wait } = world();
  await forecast.refresh();
  assert.equal(forecast.next().times.length, 12);
  wait(1800);
  assert.equal(forecast.next(), null);
});

test('un calcul pas encore publié : le précédent sert pour tout', async () => {
  const { forecast, asked } = world({ answer: (url, list) => {
    const run = new URL(url).searchParams.get('dim_reference_time');
    return run && run === new URL(list.find((u) => u.includes('dim_reference_time'))).searchParams.get('dim_reference_time')
      ? new Response('<ServiceException code="NoMatch"/>') : null;
  } });
  await forecast.refresh();
  assert.equal(new Set(asked.map((url) => new URL(url).searchParams.get('dim_reference_time')).filter(Boolean)).size, 2);
  assert.ok(Object.values(forecast.amounts().values).every(Number.isFinite));
});

test('une panne : rien d’inventé, et l’app revient à la source', async () => {
  let down = false;
  const { forecast, wait } = world({ answer: () => (down ? new Response('', { status: 502 }) : null) });
  await forecast.refresh();
  down = true;
  wait(600);
  await forecast.refresh();
  assert.equal(forecast.times().length, 10);
  wait(600);
  await forecast.refresh();
  assert.equal(forecast.times(), null);

  const empty = createForecast({});
  empty.start(); // sans Worker : aucune lecture
  assert.equal(empty.amounts(), null);
  let direct = 0;
  const source = createOutlook(() => CITY, () => {}, { storage: null }, async () => { direct += 1; return new Response('{"features":[{"properties":{"value":2}}]}'); },
    async () => { throw new Error('404'); });
  await source.warm();
  assert.equal(direct, 4); // les probabilités ; les quantités passent par notre serveur
});

test('un nouveau calcul remplace l’ancien d’un coup, moins de 15 minutes après sa sortie', async () => {
  let run = '2026-12-24T00:00:00Z';
  let left = Infinity; // réponses avant une panne
  const { forecast, asked, wait } = world({ answer: (url) => {
    if (!/GEPS|GDPS/.test(url)) return null;
    if (left-- <= 0) return new Response('', { status: 502 });
    return value(run.includes('T12') ? 9 : 3, run);
  } });
  const values = () => new Set(Object.values(forecast.amounts().days));
  await forecast.refresh();
  assert.deepEqual(values(), new Set([3]));
  const models = () => asked.filter((url) => /GEPS|GDPS/.test(url)).length;
  const before = models();
  wait(120);
  await forecast.refresh();
  assert.equal(models(), before); // le cache sert

  run = '2026-12-24T12:00:00Z';
  wait(600);
  left = 2; // panne au milieu du nouveau calcul
  await forecast.refresh();
  assert.deepEqual(values(), new Set([3]));
  left = Infinity;
  await forecast.refresh();
  assert.deepEqual(values(), new Set([9]));
});

test('des quantités lentes ne retardent pas le radar', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { forecast, asked } = world({ answer: (url) => (url.endsWith('/bulletin') ? new Promise(() => {}) : null) });
  const settle = async () => { for (let i = 0; i < 400; i++) await new Promise(setImmediate); };
  const radar = () => asked.filter((url) => url.includes('GetCapabilities') && url.includes('SfcPrecipType')).length;
  forecast.start();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(forecast.times().length, 10);
  t.mock.timers.tick(120_000);
  await settle();
  assert.equal(radar(), 2);
  forecast.stop();
  t.mock.timers.tick(120_000);
  await settle();
  assert.equal(radar(), 2);
});
