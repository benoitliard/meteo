// Pannes simulées de chaque source. Aucun appel réseau.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { watching } from '../public/alert.js';
import { createAmounts } from '../public/amounts.js';
import { parseRivers, parseTides, parseWeather } from '../public/api.js';
import { parseAlerts, parseCity, parseMarine, parseTimes } from '../public/ec.js';
import { createSource, get } from '../public/source.js';
import { createAppServer } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/db.js';
import { createIngestServer } from '../src/ingest.js';
import { createRivers } from '../src/rivers.js';
import { createTides } from '../src/tides.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const servers = [];
after(() => servers.forEach((one) => { one.close(); one.closeAllConnections(); }));
const START = 1_800_000_000;
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** Horloge et minuteries simulées : une panne de plusieurs heures se teste tout de suite. */
function world({ storage = null } = {}) {
  let now = START;
  let last = 0;
  const timers = new Map();
  return {
    options: {
      storage, clock: () => now, random: () => 0.5,
      setTimer: (run, ms) => { timers.set(++last, { run, at: now + ms / 1000 }); return last; },
      clearTimer: (id) => timers.delete(id),
    },
    async advance(seconds) {
      const end = now + seconds;
      await settle();
      for (;;) {
        const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!timer || timer.at > end) break;
        timers.delete(id);
        now = Math.max(now, timer.at);
        timer.run();
        await settle();
      }
      now = end;
    },
  };
}
function memory() {
  const saved = new Map();
  return { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
}

const weather = JSON.stringify({
  station: { lastSeen: START, temp_c: -4 }, sky: null, day: { tempMax: 1 }, history: { from: START - 86400, to: START, points: [], rain: [] },
});
const SOURCES = {
  station: [parseWeather, weather],
  rivières: [parseRivers, '{"now":1,"levels":{"ok":1,"failing":false},"stations":[],"cameras":[]}'],
  marées: [parseTides, '{"now":1,"stations":[]}'],
  prévisions: [parseCity, fixture('ec-city.json')],
  avis: [parseAlerts, fixture('ec-alerts.json')],
  maritime: [parseMarine, fixture('ec-marine.json')],
  radar: [parseTimes, fixture('ec-radar.xml')],
};
const hang = () => new Promise(() => {}); // ignore même l'annulation
const FAILURES = {
  'hors connexion': () => Promise.reject(new TypeError('Failed to fetch')),
  'délai dépassé': hang,
  403: () => new Response('', { status: 403 }),
  429: () => new Response('', { status: 429 }),
  500: () => new Response('', { status: 500 }),
  'JSON invalide': () => new Response('{"stations":['),
  'HTML à la place du JSON': () => new Response('<!DOCTYPE html><title>Erreur</title>'),
  'réponse vide': () => new Response(''),
  null: () => new Response('null'),
  'champs absents': () => new Response('{}'),
  'champs nuls': () => new Response('{"station":{},"stations":null,"features":null,"properties":null}'),
};

for (const [name, [parse, good]] of Object.entries(SOURCES)) {
  test(`${name} : chaque panne reste une panne, puis la source se rétablit`, async () => {
    for (const [failure, answer] of Object.entries(FAILURES)) {
      const { options, advance } = world();
      let fetcher = answer;
      const source = createSource({ load: get('x', parse, (...args) => fetcher(...args)), every: 600 }, options);
      source.setActive(true);
      await advance(25);
      assert.deepEqual([source.state.failing, source.state.data, source.state.at], [true, null, null], failure);
      fetcher = () => new Response(good);
      await advance(600);
      assert.equal(source.state.failing, false, `${failure} : rétablie`);
      assert.notEqual(source.state.data, null);
      const known = source.state.data;
      fetcher = answer;
      await advance(700);
      assert.deepEqual([source.state.failing, source.state.data === known], [true, true], `${failure} : garde la dernière donnée`);
    }
  });
}

test('espace les essais de plus en plus, avec un plafond, et respecte Retry-After', async () => {
  const { options, advance } = world();
  const calls = [];
  let headers = {};
  const source = createSource({ load: get('x', JSON.parse, async () => { calls.push(options.clock() - START); return new Response('', { status: 429, headers }); }), every: 60 }, options);
  source.setActive(true);
  await advance(3600);
  assert.deepEqual(calls.slice(0, 7), [0, 15, 45, 105, 225, 465, 765]);
  headers = { 'retry-after': '1800' };
  await advance(300);
  const count = calls.length;
  source.retry(); // même demandé par la personne
  await advance(1400);
  assert.equal(calls.length, count);
  await advance(400);
  assert.equal(calls.length, count + 1);
});

test('se met en pause, puis reprend au retour du réseau ou de l’app', async () => {
  const { options, advance } = world();
  let calls = 0;
  let up = true;
  const source = createSource({ load: async () => { calls += 1; if (!up) throw new Error('réseau'); return [calls]; }, every: 60 }, options);
  source.setActive(true);
  await advance(1);
  source.pause(true);
  await advance(3600);
  assert.equal(calls, 1);
  up = false;
  source.pause(false);
  await advance(200);
  assert.equal(source.state.failing, true);
  up = true;
  const before = calls;
  source.pause(false);
  await advance(0);
  assert.equal(calls, before + 1);
  assert.equal(source.state.failing, false);
  source.setActive(false);
  await advance(3600);
  assert.equal(calls, before + 1);
});

test('lit d’avance une source inactive, une seule fois, sans annoncer de panne', async () => {
  const { options, advance } = world();
  let calls = 0;
  let up = false;
  const source = createSource({ load: async () => { calls += 1; if (!up) throw new Error('réseau'); return [calls]; }, every: 60 }, options);
  source.pause(true);
  await source.warm(); // app cachée : rien
  assert.equal(calls, 0);
  source.pause(false);
  await source.warm();
  assert.deepEqual([calls, source.state.failing, source.state.loading], [1, false, false]);
  await advance(600);
  assert.equal(calls, 1, 'pas de nouvel essai en arrière-plan');
  up = true;
  await Promise.all([source.warm(), source.warm()]);
  await source.warm();
  assert.equal(calls, 2, 'donnée fraîche : pas relue');
  source.setActive(true);
  await advance(30);
  assert.equal(calls, 2, 'l’onglet ouvert se sert de la lecture faite d’avance');
  await advance(31);
  assert.equal(calls, 3);
});

test('un onglet ouvert pendant la lecture d’avance reprend ses essais, et Retry-After est respecté', async () => {
  const { options, advance } = world();
  let calls = 0;
  let fail;
  const source = createSource({ load: () => { calls += 1; return new Promise((_, reject) => { fail = reject; }); }, every: 60 }, options);
  source.warm();
  source.setActive(true);
  await advance(1);
  assert.equal(calls, 1);
  fail(new Error('réseau'));
  await advance(0);
  assert.equal(source.state.failing, true);
  await advance(16);
  assert.equal(calls, 2);

  const limited = world();
  calls = 0;
  const other = createSource({ load: get('x', JSON.parse, async () => { calls += 1; return new Response('', { status: 429, headers: { 'retry-after': '1800' } }); }), every: 60 }, limited.options);
  await other.warm();
  other.setActive(true);
  await limited.advance(1700);
  assert.equal(calls, 1);
  await limited.advance(200);
  assert.equal(calls, 2);
});

test('une réponse lente ou plus ancienne ne remplace pas une plus récente', async () => {
  const { options, advance } = world();
  const waiting = [];
  const source = createSource({ load: () => new Promise((resolve) => { waiting.push(resolve); }), every: 60, stamp: ({ t }) => t }, options);
  source.setActive(true);
  await advance(1);
  source.reload(); // autre période demandée
  waiting[1]({ t: START });
  await advance(1);
  waiting[0]({ t: START + 1 });
  await advance(1);
  assert.equal(source.state.data.t, START);
  await advance(60);
  waiting[2]({ t: START - 500 });
  await advance(1);
  assert.equal(source.state.data.t, START);
});

test('marche avec un stockage plein, refusé ou abîmé', async () => {
  const load = async () => [1];
  const broken = {
    plein: { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } },
    refusé: { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('SecurityError'); } },
    abîmé: { getItem: () => '{oups', setItem: () => {} },
  };
  for (const [name, storage] of Object.entries(broken)) {
    const { options, advance } = world({ storage });
    const source = createSource({ key: 'x', load, every: 60 }, options);
    source.setActive(true);
    await advance(1);
    assert.deepEqual([source.state.data, source.state.failing], [[1], false], name);
  }
  // Page rouverte : la copie sert tout de suite, sans nouvelle lecture avant son heure.
  const storage = memory();
  const first = world({ storage });
  const source = createSource({ key: 'x', load, every: 600 }, first.options);
  source.setActive(true);
  await first.advance(1);
  let calls = 0;
  const second = world({ storage });
  const again = createSource({ key: 'x', load: async () => { calls += 1; return [2]; }, every: 600 }, second.options);
  assert.deepEqual(again.state.data, [1]);
  again.setActive(true);
  await second.advance(599);
  assert.equal(calls, 0);
  await second.advance(2);
  assert.equal(calls, 1);
});

test('une erreur d’affichage ne touche ni la lecture ni les autres vues', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { options, advance } = world();
  const source = createSource({ load: async () => [1], every: 60 }, options);
  let drawn = 0;
  source.subscribe(() => { throw new Error('rendu'); });
  source.subscribe(() => { drawn += 1; });
  source.setActive(true);
  await advance(61);
  assert.deepEqual([source.state.failing, drawn], [false, 4]);
});

test('un champ absent devient inconnu, jamais une bonne nouvelle', () => {
  const view = parseRivers('{"stations":[{"id":"a"},null,{"level":3}]}');
  assert.deepEqual(view.levels, { ok: null, failing: true });
  assert.deepEqual(view.stations.map(({ id, level, ts }) => [id, level, ts]), [['a', null, null]]);
  assert.equal(parseWeather(weather).day.pressureTrend, null);
  assert.equal(parseWeather('{"station":null}').station, null);
});

test('n’affirme la surveillance que si les niveaux sont lus', () => {
  const thresholds = [{ label: 'Seuil', value: 5, color: 'red', alert: true }];
  const view = (ok, station) => ({ levels: { ok, failing: false }, stations: station ? [{ level: 1, ts: START, tier: 0, thresholds, ...station }] : [] });
  assert.equal(watching(null, START), null);
  assert.equal(watching(view(null), START), false); // la Ville refuse la lecture
  assert.equal(watching(view(START, {}), START), true);
  assert.equal(watching(view(START - 3600, {}), START), false);
  assert.equal(watching(view(START, { ts: START - 4 * 3600 }), START), false);
  assert.equal(watching(view(START, { thresholds: [] }), START), false);
});

/** Vrai serveur d'app, vraie réception du hub, faux AcuRite ; seules les sources externes sont simulées. */
async function server(fetcher) {
  const quiet = { error() {} };
  const store = openStore(':memory:');
  const relayed = [];
  const acurite = http.createServer((req, res) => { relayed.push(req.url); res.end('{"timezone":"-05:00"}'); });
  const listen = async (one) => { servers.push(one); one.listen(0, '127.0.0.1'); await once(one, 'listening'); return `http://127.0.0.1:${one.address().port}`; };
  const config = { ...loadConfig({}), forward: true, forwardUrl: await listen(acurite) };
  const app = await listen(createAppServer(config, store, quiet));
  const hub = await listen(createIngestServer(config, store, quiet));
  return {
    app, relayed, rivers: createRivers(store, { fetcher, log: quiet }), tides: createTides(store, { fetcher, log: quiet }),
    send: () => fetch(`${hub}/weatherstation/updateweatherstation?dateutc=now&id=24C86EAAAAAA&mt=Atlas&sensor=00000001&tempf=50&humidity=60&baromin=30`, { method: 'POST' }),
  };
}

test('serveur : une source externe muette ne retarde ni l’app, ni le hub, ni le relais AcuRite', async () => {
  const { app, relayed, rivers, tides, send } = await server(hang);
  rivers.refresh();
  tides.refresh();
  const start = performance.now();
  assert.equal((await send()).status, 200);
  assert.equal(relayed.length, 1);
  const { station } = await (await fetch(`${app}/api/weather`)).json();
  assert.equal(station.temp_c, 10);
  for (const path of ['rivers', 'rivers/brief', 'tides']) assert.equal((await fetch(`${app}/api/${path}`)).status, 200);
  assert.ok(performance.now() - start < 1000);
});

test('serveur : chaque panne externe est notée, sans erreur non gérée', async () => {
  for (const [failure, answer] of Object.entries(FAILURES)) {
    if (answer === hang) continue; // coupé par AbortSignal.timeout dans le vrai fetch
    const { app, rivers, tides, send } = await server(async () => answer());
    await Promise.all([rivers.refresh(), tides.refresh()]);
    const view = await (await fetch(`${app}/api/rivers`)).json();
    assert.deepEqual([view.levels, view.cameras.every((camera) => camera.failing)], [{ ok: null, failing: true }, true], failure);
    assert.ok((await (await fetch(`${app}/api/tides`)).json()).stations.every((station) => station.failing), failure);
    assert.equal((await send()).status, 200, failure);
  }
});

test('quantités par heure : 3 lectures à la fois, rien de lu deux fois, puis reprise après une panne', async () => {
  const { options, advance } = world();
  const issued = START;
  let keys = Array.from({ length: 12 }, (_, i) => `rain ${START + i * 3600}`);
  const asked = [];
  let open = 0;
  let most = 0;
  let broken = false;
  const fetcher = async (url) => {
    asked.push(new URL(url).searchParams.get('time'));
    most = Math.max(most, ++open);
    await Promise.resolve();
    open -= 1;
    return broken && asked.length > 14 ? new Response('<html>') : new Response('{"features":[{"properties":{"value":0.001}}]}');
  };
  const source = createAmounts(() => ({ issued, groups: [keys] }), options, fetcher);
  source.setActive(true);
  await advance(1);
  assert.equal(asked.length, 12);
  assert.equal(most, 3);
  assert.equal(source.valuesFor(issued)[keys[0]], 1);
  assert.deepEqual(source.valuesFor(issued + 1), {}); // un autre bulletin ne réutilise pas ces parts
  source.want();
  await advance(1);
  assert.equal(asked.length, 12);
  broken = true;
  keys = Array.from({ length: 18 }, (_, i) => `rain ${START + i * 3600}`);
  source.want();
  await advance(1);
  assert.equal(source.state.failing, true);
  const tries = asked.length;
  source.want(); // le défilement ne contourne pas l'attente après un échec
  await advance(5);
  assert.equal(asked.length, tries);
  broken = false;
  await advance(20);
  assert.equal(source.state.failing, false);
  assert.equal(Object.keys(source.valuesFor(issued)).length, 18);
  assert.equal(new Set(asked).size, 18);
});

test('quantités par heure : un calcul pas encore publié laisse la place au précédent', async () => {
  const { options, advance } = world();
  const runs = new Set();
  const source = createAmounts(() => ({ issued: START, groups: [[`snow ${START}`, `snow ${START + 3600}`]] }), options, async (url) => {
    const run = new URL(url).searchParams.get('dim_reference_time');
    runs.add(run);
    return new Response(run === [...runs][0] ? '<ServiceException code="NoMatch"/>' : '{"features":[{"properties":{"value":0.01}}]}');
  });
  source.setActive(true);
  await advance(1);
  assert.equal(runs.size, 2);
  assert.deepEqual(source.valuesFor(START), { [`snow ${START}`]: 1, [`snow ${START + 3600}`]: 1 });
});

test('quantités par heure : la période visible s’affiche avant la suivante', async () => {
  const { options, advance } = world();
  const group = (from) => Array.from({ length: 4 }, (_, i) => `rain ${START + (from + i) * 3600}`);
  const seen = [];
  const source = createAmounts(() => ({ issued: START, groups: [group(0), group(0), group(4)] }), options,
    async () => new Response('{"features":[{"properties":{"value":0.001}}]}'));
  source.subscribe(() => { seen.push(Object.keys(source.valuesFor(START)).length); source.want(); });
  source.setActive(true);
  await advance(1);
  assert.deepEqual([...new Set(seen)], [0, 4, 8]);
});

test('au réveil, une vieille copie ne fait pas passer la station pour muette', async () => {
  const { isSilent } = await import('../public/readings.js');
  const now = START;
  const state = (seen, read, failures = 0) => ({ data: { station: { lastSeen: now - seen } }, at: now - read, failing: failures > 0, failures });
  assert.equal(isSilent(state(7200, 7000), now), false); // copie de deux heures, pas encore relue
  assert.equal(isSilent(state(7200, 7000, 1), now), false); // réseau absent un instant
  assert.equal(isSilent(state(7200, 7000, 2), now), true); // serveur vraiment injoignable
  assert.equal(isSilent(state(7200, 5), now), true); // le serveur confirme : plus de lecture du hub
  assert.equal(isSilent(state(300, 5, 3), now), false); // mesure encore récente
  assert.equal(isSilent({ data: null, at: null, failing: true, failures: 1 }, now), true); // rien à montrer
  assert.equal(isSilent({ data: null, at: null, failing: false, failures: 0 }, now), false);
});
