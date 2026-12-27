// Aucun appel réseau : les réponses de la Ville sont enregistrées ou simulées.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { overview, riverState } from '../public/alert.js';
import { parseGaugeView } from '../public/gaugelist.js';
import { createAppServer } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/db.js';
import { createProvincial, parseGauges } from '../src/provincial.js';
import { CAMERAS, PAGE, createRivers, currentTier, measuredTime, parseStations, quebecTime, riversView } from '../src/rivers.js';

const HTML = readFileSync(join(import.meta.dirname, 'fixtures', 'stations.html'), 'utf8');
const NOW = quebecTime(2026, 12, 24, 7, 40);
const QUIET = { error() {} };
const servers = [];
after(() => servers.forEach((s) => { s.close(); s.closeAllConnections(); }));

const page = (html = HTML) => new Response(html, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
const jpeg = (...bytes) => new Response(Buffer.from([0xff, 0xd8, 0xff, ...bytes]), { headers: { 'content-type': 'image/jpeg' } });

/** Fausse Ville : `answers.page()` et `answers.camera(id)` peuvent changer entre deux lectures. */
function setup(answers = {}) {
  const state = { now: NOW, page, camera: (id) => jpeg(id), ...answers };
  const store = openStore(':memory:');
  const urls = [];
  const fetcher = async (url, options) => {
    urls.push([url, options]);
    return url === PAGE ? state.page() : state.camera(Number(url.split('/').at(-1)));
  };
  const rivers = createRivers(store, { fetcher, log: QUIET, clock: () => state.now });
  return { state, store, urls, rivers, view: () => riversView(store, state.now) };
}

test("convertit l'heure du Québec, été comme hiver", () => {
  assert.equal(quebecTime(2026, 12, 24, 4, 47), Date.parse('2026-12-24T09:47:00Z') / 1000);
  assert.equal(quebecTime(2026, 7, 1, 23, 30), Date.parse('2026-07-02T03:30:00Z') / 1000);
});

test("la Ville écrit ses heures sur 12 h : l'après-midi est reconnu, une sonde arrêtée ne rajeunit pas", async () => {
  const at = (hour, minute = 0, day = 24) => quebecTime(2026, 12, day, hour, minute);
  assert.equal(measuredTime(at(2, 19), at(14, 25)), at(14, 19));
  assert.equal(measuredTime(at(2, 19), at(2, 25)), at(2, 19));
  assert.equal(measuredTime(at(2, 19), at(14, 25), at(2, 19)), at(2, 19)); // déjà vue le matin
  assert.equal(measuredTime(at(2, 19), at(15), at(14, 19)), at(14, 19));
  assert.equal(measuredTime(at(12, 5), at(12, 10)), at(12, 5));
  assert.equal(measuredTime(at(12, 5, 25), at(0, 10, 25)), at(0, 5, 25)); // minuit écrit « 12H05 »
  assert.equal(measuredTime(at(11, 50), at(0, 5, 25)), at(23, 50)); // la veille au soir
  assert.equal(measuredTime(at(14, 19), at(14, 25)), at(14, 19)); // si la Ville passe un jour sur 24 h
  assert.equal(measuredTime(null, at(14, 25)), null);

  const shown = (label) => () => page(HTML.replaceAll(/à \d{1,2}H\d{2}/g, `à ${label}`));
  const { state, rivers, view } = setup();
  const read = async (label, now) => { Object.assign(state, { page: shown(label), now }); await rivers.refresh(); return view().stations[0].ts; };
  assert.equal(await read('12H57', at(13, 1)), at(12, 57));
  assert.equal(await read('01H25', at(13, 30)), at(13, 25));
  assert.equal(await read('01H25', at(16, 30)), at(13, 25)); // arrêtée : elle vieillit
});

test('lit les six stations et les seuils de la page enregistrée', () => {
  const stations = parseStations(HTML);
  assert.deepEqual(stations.map((s) => [s.title, s.level]), [
    ['Rivière Bras-Nord-Ouest – Centre-ville', 6.58],
    ['Rivière Bras Nord-Ouest – Saint-Placide', 1.28],
    ['Rivière du Gouffre – Nord', 26.44],
    ['Rivière du Gouffre – Centre-ville', 1.88],
    ['Rivière des Mares - Pont 138', 25.04],
    ['Embouchure Rivière du Gouffre', 2.88],
  ]);
  const [center, placide, , , mares, fleuve] = stations;
  assert.equal(center.ts, quebecTime(2026, 12, 24, 4, 47));
  assert.deepEqual(center.thresholds.map((t) => [t.label, t.value, t.color]), [
    ['Seuil de veille active', 7.5, 'green'], ['Seuil de surveillance accrue', 8, 'yellow'],
    ['Seuil de mobilisation', 9, 'orange'], ['Seuil de débordement', 10.3, 'red'],
  ]);
  assert.equal(center.daily.length, 31);
  assert.equal(placide.daily.length, 2); // la sonde muette donnait 0,0009 m
  assert.equal(mares.place, 'Sur le pont de la rivière, à l’intersection de la route 138');
  assert.equal(fleuve.river, 'Fleuve Saint-Laurent');
  // Les repères de marée ne sont pas des seuils d'alerte.
  assert.deepEqual(fleuve.thresholds.filter((t) => t.alert).map((t) => t.label), ['Niveau de débordement côtier']);
});

test('ne lit que des adresses fixes et garde chaque nouvelle mesure', async () => {
  const { state, rivers, view, urls } = setup();
  await rivers.refresh();
  assert.equal(urls.length, 1 + CAMERAS.length);
  for (const [url, options] of urls) {
    assert.equal(new URL(url).origin, 'https://www.baiesaintpaul.com');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
  }
  await rivers.refresh(); // même mesure : pas de doublon
  assert.equal(view().stations[0].readings.length, 1);
  state.page = () => page(HTML.replace('à 04H47', 'à 07H50').replace('<strong>6.58', '<strong>7.60'));
  state.now += 900;
  await rivers.refresh();
  assert.deepEqual(view().stations[0].readings.map((r) => r.level), [6.58, 7.6]);
});

test('garde le dernier résultat valide quand la Ville est en panne', async () => {
  const { state, rivers, view } = setup();
  await rivers.refresh();
  const failures = [
    () => { throw new Error('délai dépassé'); },
    () => new Response('', { status: 503 }),
    () => page('<html>La page a changé</html>'),
    () => page('x'.repeat(1_000_001)),
  ];
  for (const failure of failures) {
    state.now += 900;
    state.page = failure;
    await rivers.refresh();
    assert.deepEqual(view().levels, { ok: NOW, failing: true });
    assert.equal(view().stations.length, 6);
  }
  state.page = page;
  await rivers.refresh();
  assert.deepEqual(view().levels, { ok: state.now, failing: false });
});

test('prend les niveaux et les images chez le Worker, et voit quand sa copie vieillit', async () => {
  const WORKER = 'https://hydro.example.workers.dev';
  const store = openStore(':memory:');
  const iso = (seconds) => new Date(seconds * 1000).toISOString();
  const state = { now: NOW, fetchedAt: NOW - 600 };
  const data = () => ({
    fetchedAt: iso(state.fetchedAt),
    stations: parseStations(HTML).map(({ id, level, ts, place, ...details }) => ({
      id, location: place, waterLevel: { current: level, updatedAt: iso(ts) }, details: { ...details, surtitle: '' },
    })),
  });
  const urls = [];
  const fetcher = async (url) => {
    urls.push(url);
    if (url === `${WORKER}/`) return Response.json(data());
    return new Response(Buffer.from([0xff, 0xd8, 0xff]), { headers: { 'content-type': 'image/jpeg', 'x-fetched-at': iso(state.fetchedAt) } });
  };
  const rivers = createRivers(store, { worker: WORKER, fetcher, log: QUIET, clock: () => state.now });
  const view = () => riversView(store, state.now);
  await rivers.refresh();
  assert.deepEqual(urls.sort(), [`${WORKER}/`, ...CAMERAS.map(({ id }) => `${WORKER}/camera/${id}`)].sort());
  assert.deepEqual(store.rivers().stations, parseStations(HTML));
  assert.deepEqual([view().levels.failing, view().cameras.some((c) => c.failing)], [false, false]);

  state.now += 3600; // le Worker répond encore, mais il ne reçoit plus rien de la Ville
  await rivers.refresh();
  assert.deepEqual(view().levels, { ok: NOW, failing: true });
  assert.ok(view().cameras.every((c) => c.failing && c.since === NOW));
  assert.equal(view().stations.length, 6);
});

test('garde un temps la station qui disparaît de la page', async () => {
  const { state, rivers, view } = setup();
  await rivers.refresh();
  state.page = () => page(HTML.slice(0, HTML.indexOf('id="accordion-riviere-des-mares-pont-138"')));
  await rivers.refresh();
  assert.equal(view().stations.length, 6);
  state.now += 8 * 86400;
  await rivers.refresh();
  assert.equal(view().stations.length, 4);
});

test("repère une caméra figée et refuse ce qui n'est pas un JPEG", async () => {
  const { state, store, rivers, view } = setup();
  const camera = (id) => view().cameras.find((c) => c.id === id);
  await rivers.refresh();
  assert.deepEqual([camera(2).since, camera(2).renewed], [NOW, false]);

  state.now += 900;
  state.camera = (id) => jpeg(id === 2 ? 2 : 99); // le quai renvoie toujours la même image
  await rivers.refresh();
  assert.deepEqual([camera(2).since, camera(2).renewed], [NOW, false]);
  assert.deepEqual([camera(1).since, camera(1).renewed], [NOW + 900, true]);

  const before = store.image(1);
  for (const bad of [
    () => new Response('<script>', { headers: { 'content-type': 'image/jpeg' } }),
    () => new Response('<script>', { headers: { 'content-type': 'text/html' } }),
    () => new Response(Buffer.alloc(3_000_001, 0xff), { headers: { 'content-type': 'image/jpeg' } }),
  ]) {
    state.camera = bad;
    await rivers.refresh();
    assert.ok(camera(1).failing);
    assert.deepEqual(store.image(1), before);
  }
});

test("sert les rivières depuis la BD, sans attendre la Ville", async () => {
  const { rivers, store } = setup();
  const server = createAppServer(loadConfig({}), store, QUIET);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  const empty = await (await fetch(`${base}/api/rivers`)).json();
  assert.deepEqual([empty.stations, empty.levels], [[], { ok: null, failing: false }]);
  assert.equal((await fetch(`${base}/api/rivers/camera/1`)).status, 404);

  await rivers.refresh();
  assert.equal((await (await fetch(`${base}/api/rivers`)).json()).stations.length, 6);
  const image = await fetch(`${base}/api/rivers/camera/1`);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal((await image.arrayBuffer()).byteLength, 4);
  assert.equal((await fetch(`${base}/api/rivers/camera/4`)).status, 404);
  assert.equal((await fetch(`${base}/api/rivers/camera/https:%2f%2fexample.com`)).status, 404);
  assert.equal((await fetch(`${base}/api/rivers`, { method: 'POST' })).status, 404);
});

const TIERS = parseStations(HTML)[0].thresholds; // 7,5 · 8 · 9 · 10,3 m
const tierOf = (...levels) => currentTier(levels.map((level) => ({ level })), TIERS);

test('gradue le palier selon les seuils officiels, sans clignoter', () => {
  assert.deepEqual([7.49, 7.5, 8.2, 9, 12].map((level) => tierOf(level)), [0, 1, 2, 3, 4]);
  assert.equal(tierOf(7.52, 7.48, 7.51, 7.46), 1); // oscille autour du seuil : le palier tient
  assert.equal(tierOf(7.52, 7.44), 0);             // vraiment redescendu
  assert.equal(tierOf(7.48), 0);                   // la marge ne déclenche jamais une alerte
  assert.equal(tierOf(10.5, 8.5), 2);              // descend de plusieurs paliers
  assert.equal(currentTier([{ level: 99 }], []), 0);
});

test("ne conclut rien d'une mesure ancienne, absente ou sans seuil officiel", () => {
  const station = (fields) => ({ level: 8.2, ts: NOW - 600, tier: 2, thresholds: TIERS, ...fields });
  const kind = (fields) => riverState(station(fields), NOW).kind;
  assert.deepEqual(riverState(station(), NOW), { kind: 'alert', tier: 2, tiers: 4, threshold: TIERS[1] });
  assert.equal(kind({ level: 7, tier: 0 }), 'below');
  assert.equal(kind({ ts: NOW - 4 * 3600 }), 'unknown');
  assert.equal(kind({ level: 7, tier: 0, ts: NOW - 4 * 3600 }), 'unknown');
  assert.equal(kind({ ts: null }), 'unknown');
  assert.equal(kind({ level: null, tier: 0 }), 'unknown');
  assert.equal(kind({ thresholds: [], tier: 0 }), 'none');
  assert.equal(kind({ thresholds: TIERS.map((t) => ({ ...t, alert: false })), tier: 0 }), 'none');

  const { alerts, unknown, below } = overview(
    [station({ tier: 1 }), station({ tier: 4 }), station({ ts: null }), station({ level: 7, tier: 0 })], NOW);
  assert.deepEqual([alerts.map((a) => a.state.tier), unknown.length, below], [[4, 1], 1, 1]);
});

test("une panne garde l'alerte tant que la mesure est récente, puis l'état devient inconnu", async () => {
  const { state, rivers, store, view } = setup({
    page: () => page(HTML.replace('à 04H47', 'à 07H35').replace('<strong>6.58', '<strong>8.10')),
  });
  const kind = () => riverState(view().stations[0], state.now).kind;
  await rivers.refresh();
  assert.equal(kind(), 'alert');
  state.page = () => { throw new Error('délai dépassé'); };
  state.now += 3600;
  await rivers.refresh();
  assert.equal(kind(), 'alert');
  state.now += 3 * 3600;
  assert.equal(kind(), 'unknown');

  const [brief] = riversView(store, state.now, true).stations;
  assert.deepEqual([brief.tier, brief.readings, brief.daily], [2, undefined, undefined]);
});

test('une page mal formée ne bloque pas le processus', () => {
  const start = performance.now();
  for (const piece of ['<li>', '<p', '&', 'data-chart-datas="', 'c-rubric-card__title">', '<div class="water-level-table__cell">']) {
    const card = '<div class="c-rubric-card || js-accordion" id="accordion-a"><h2 class="c-rubric-card__title">A</h2><div class="water-level-table__row">';
    parseStations(card + piece.repeat(1_000_000 / piece.length));
  }
  assert.ok(performance.now() - start < 3000, `${performance.now() - start} ms`);
});

const FEATURE = (station, extra = {}) => ({ properties: { station, etat: 'État normal', dern_valeur_niv: 48.15, dern_valeur_deb: 19.27, dern_date_prise_valeur_utc: '2026/12/27 13:30:00', ...extra } });
const MEASURED = Date.parse('2026-12-27T13:30:00Z') / 1000;

test('stations du Québec : heure universelle, état inconnu et station muette', () => {
  const read = (...features) => parseGauges(JSON.stringify({ features }));
  assert.deepEqual(read(FEATURE('051305'), FEATURE('999999')), [{ id: '051305', ts: MEASURED, level: 48.15, flow: 19.27, state: 'État normal' }]);
  assert.equal(read(FEATURE('051502', { etat: 'Nouveau mot' }))[0].state, null); // jamais « normal » par défaut
  assert.throws(() => read(FEATURE('051305', { dern_valeur_niv: null, dern_valeur_deb: null })));
  assert.throws(() => read(FEATURE('051305', { dern_date_prise_valeur_utc: null })));
});

test('stations du Québec : la tendance vient des lectures gardées, à part de celles de la Ville', async () => {
  const store = openStore(':memory:');
  let [now, extra] = [MEASURED + 600, {}];
  const quebec = createProvincial(store, { log: { error() {} }, clock: () => now, fetcher: async () => {
    if (!extra) throw new Error('panne');
    return new Response(JSON.stringify({ features: [FEATURE('051305', extra)] }), { headers: { 'content-type': 'application/json' } });
  } });
  assert.equal(quebec.view(), null);
  await quebec.refresh();
  assert.equal(quebec.view().stations[0].before, null);
  now += 3 * 3600;
  extra = { dern_valeur_niv: 48.4, dern_date_prise_valeur_utc: '2026/12/27 16:30:00' };
  await quebec.refresh();
  assert.deepEqual(parseGaugeView(JSON.stringify(quebec.view())).stations[0].before, { t: MEASURED, level: 48.15 });
  extra = null; // panne : la dernière lecture reste, avec son heure
  await quebec.refresh();
  assert.equal(quebec.view().stations[0].level, 48.4);
  assert.equal(store.rivers(), null);
  store.close();
});
