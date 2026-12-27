// Aucun appel réseau. Marées inventées, dans le format du Service hydrographique du Canada : ses données ne sont pas copiées ici.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayWord, heightAt, tideState } from '../public/tide.js';
import { openStore } from '../src/db.js';
import { TIDE_STATIONS, classify, createTides, parseSeries, tidesView } from '../src/tides.js';

const at = (iso) => Date.parse(iso) / 1000;
const NOW = at('2026-12-24T13:00:00Z');
const HOUR = 3600;
const START = at('2026-12-24T00:00:00Z');
const HALF = 6.2 * HOUR; // de la basse mer à la pleine mer
const event = (t, value) => ({ eventDate: new Date(t * 1000).toISOString().replace('.000', ''), value: Math.round(value * 1000) / 1000 });
/** Vague régulière de 1 à 6 m ; `low` : heure d'une basse mer. */
function wave(low) {
  const height = (t) => 3.5 - 2.5 * Math.cos((Math.PI * (t - low)) / HALF);
  const every = (count, more = 0) => Array.from({ length: count }, (_, i) => event(START + i * 900, height(START + i * 900) + more));
  return { wlp: every(193), hilo: Array.from({ length: 8 }, (_, i) => event(low + (i - 2) * HALF, i % 2 ? 6 : 1)), wlo: every(53, 0.25) };
}
const DATA = { cap: wave(at('2026-12-24T15:00:00Z')), joseph: wave(at('2026-12-24T14:50:00Z')) };

function setup() {
  const state = { now: NOW, down: () => false };
  const urls = [];
  const fetcher = async (url) => {
    urls.push(url);
    const { pathname, searchParams } = new URL(url);
    const station = pathname.includes(TIDE_STATIONS[0].api) ? 'cap' : 'joseph';
    const series = searchParams.get('time-series-code').replace('wlp-hilo', 'hilo');
    if (state.down(series)) return new Response('', { status: 503 });
    return new Response(JSON.stringify(DATA[station][series]), { headers: { 'content-type': 'application/json' } });
  };
  const store = openStore(':memory:');
  const tides = createTides(store, { fetcher, log: { error() {} }, clock: () => state.now });
  return { state, urls, tides, store, view: () => tidesView(store, state.now).stations };
}

test('lit les deux stations et ne demande aucune mesure à Cap-aux-Corbeaux', async () => {
  const { urls, tides, view } = setup();
  await tides.refresh();
  const [cap, joseph] = view();
  assert.equal(urls.length, 5);
  assert.ok(urls.every((url) => url.startsWith('https://api-iwls.dfo-mpo.gc.ca/')));
  assert.ok(!urls.some((url) => url.includes(TIDE_STATIONS[0].api) && url.includes('=wlo')));
  assert.deepEqual(cap.measured, []);
  assert.ok(joseph.measured.length > 40);
  assert.equal(cap.failing || joseph.failing || joseph.measureFailing, false);
});

test('trouve le sens, la prochaine pleine mer et la prochaine basse mer', async () => {
  const { tides, view } = setup();
  await tides.refresh();
  const falling = tideState(view()[0], NOW);
  assert.equal(falling.rising, false);
  assert.deepEqual(falling.next.map(({ t, v, high }) => [t, v, high]), [
    [at('2026-12-24T15:00:00Z'), 1, false], [at('2026-12-24T21:12:00Z'), 6, true]]);
  assert.equal(tideState(view()[0], at('2026-12-24T15:15:00Z')).rising, true);
});

test("calcule l'écart entre la mesure et la prédiction de la même heure", async () => {
  const { tides, view } = setup();
  await tides.refresh();
  const { measure } = tideState(view()[1], NOW + 300);
  assert.equal(measure.t, NOW);
  assert.equal(Math.round(measure.gap * 1000), 250); // mesure inventée 25 cm au-dessus de la prédiction
  assert.equal(measure.old, false);
  assert.equal(tideState(view()[1], NOW + HOUR).measure.old, true);
});

test('garde les prédictions pendant une panne, sans arrêter les autres lectures', async () => {
  const { state, tides, view } = setup();
  await tides.refresh();
  state.down = (series) => series === 'wlo';
  await tides.refresh();
  assert.deepEqual([view()[1].failing, view()[1].measureFailing], [false, true]);
  state.down = () => true;
  state.now += 12 * HOUR;
  await tides.refresh();
  assert.equal(view()[0].failing, true);
  assert.equal(tideState(view()[0], state.now).rising, false); // 01:00 UTC, avant la basse mer de 03:24
});

test('sans donnée, ne dit rien plutôt que de deviner', async () => {
  const { state, tides, view } = setup();
  state.down = () => true;
  await tides.refresh();
  assert.deepEqual(tideState(view()[1], NOW), { rising: null, height: null, next: [], measure: null });
});

test('refuse une réponse vide ou inattendue', () => {
  for (const text of ['[]', '{}', '[{"eventDate":"x","value":1}]', `[{"eventDate":"2026-12-24T13:00:00Z","value":null}]`, '<html>']) {
    assert.throws(() => parseSeries(text, NOW), text);
  }
  assert.deepEqual(classify([[1, 5]]), []);
});

test("n'invente pas de hauteur dans un trou ni hors de la courbe", () => {
  const points = [[0, 1], [900, 2], [9000, 5]];
  assert.equal(heightAt(points, 450), 1.5);
  assert.equal(heightAt(points, 5000), null);
  assert.equal(heightAt(points, -1), null);
  assert.equal(heightAt(points, 9001), null);
});

test('nomme le jour selon la date locale, même au changement d’heure', () => {
  const zone = 'America/Toronto';
  const evening = at('2026-12-25T04:30:00Z'); // 23 h 30 le 24
  assert.equal(dayWord(at('2026-12-25T04:50:00Z'), evening, zone), "aujourd'hui");
  assert.equal(dayWord(at('2026-12-25T05:10:00Z'), evening, zone), 'demain');
  // 14 mars 2027 : journée de 23 h ; 1er novembre 2026 : journée de 25 h.
  assert.equal(dayWord(at('2027-03-15T04:10:00Z'), at('2027-03-14T05:10:00Z'), zone), 'demain');
  assert.equal(dayWord(at('2026-11-02T04:50:00Z'), at('2026-11-01T04:10:00Z'), zone), "aujourd'hui");
  assert.equal(dayWord(at('2026-12-26T17:00:00Z'), evening, zone), 'samedi');
});
