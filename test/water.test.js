// Aucun appel réseau : valeurs du modèle STLE200 lues le 24 décembre 2026 devant Cap-aux-Corbeaux.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseWater } from '../public/api.js';
import { currentState, parseWaterTemp, waterTempUrl } from '../public/current.js';
import { openStore } from '../src/db.js';
import { createWater, currentUrl, measureUrl, parseCurrent, parseMeasure, waterView } from '../src/water.js';

const at = (iso) => Date.parse(iso) / 1000;
const NOW = at('2026-12-24T21:00:00Z');
const HOUR = 3600;
const VALUES = [[-2.5, -1.86], [-2.0, -1.5], [-1.3, -0.72], [0.02, 0.03], [1.38, 2.01], [1.52, 1.82], [2.31, 3.81], [1.86, 3.28],
  [1.44, 1.97], [0.69, 1.33], [-0.1, 0.1], [-0.89, -1.14], [-1.62, -1.56], [-1.46, -1.67], [-1.4, -1.43], [-0.6, -0.4], [0.1, 0.31]];
const POINTS = VALUES.map(([x, y], i) => [NOW + (i - 1) * HOUR, x, y]);
const csv = (units = 'm s-1,m s-1') => `time,latitude,longitude,x_velocity,y_velocity\nUTC,degrees_north,degrees_east,${units}\n${
  POINTS.map(([t, x, y]) => `${new Date(t * 1000).toISOString().replace('.000', '')},47.42019,-70.43964,${x},${y}`).join('\n')}\n`;
const measure = JSON.stringify([{ eventDate: '2026-12-24T20:54:00Z', value: 2.86 }, { eventDate: '2026-12-24T20:55:00Z', value: 2.88 }]);

test('courant : sens, vitesse, étale et maximum suivants', () => {
  const state = currentState(POINTS, NOW);
  assert.equal(state.speed, 2.5);
  assert.equal(Math.round(state.direction), 233);
  assert.deepEqual([state.ebb, state.still], [false, false]);
  assert.ok(Math.abs(state.slack - at('2026-12-24T23:00:00Z')) < 600);
  assert.deepEqual([state.peak.t, state.peak.ebb], [at('2026-12-25T02:00:00Z'), true]);
  assert.equal(currentState(POINTS, at('2026-12-25T01:00:00Z')).ebb, true);
  assert.equal(currentState(POINTS, at('2026-12-24T23:00:00Z')).still, true);
});

test('courant : ne devine rien hors de la prévision, dans un trou, ni un maximum incomplet', () => {
  assert.equal(currentState([], NOW), null);
  assert.equal(currentState(POINTS, NOW - 2 * HOUR), null);
  assert.equal(currentState(POINTS, POINTS.at(-1)[0] + 1), null);
  assert.equal(currentState([POINTS[0], POINTS[4]], NOW), null);
  assert.equal(currentState(POINTS.slice(0, 7), NOW).peak, null); // la prévision s'arrête avant l'étale suivante
});

test('refuse une autre unité, une case sans eau ou une réponse inattendue', () => {
  assert.equal(parseCurrent(csv(), NOW).length, VALUES.length);
  for (const text of [csv('knots,knots'), '', '<html>', csv().replace(/-?[\d.]+,-?[\d.]+$/gm, 'NaN,NaN')]) assert.throws(() => parseCurrent(text, NOW));
  assert.deepEqual(parseMeasure(measure, NOW), [[at('2026-12-24T20:55:00Z'), 2.88]]);
  for (const text of ['[]', '{}', '[{"eventDate":"2026-12-24T20:55:00Z","value":null}]', '[{"eventDate":"2026-12-24T20:55:00Z","value":99}]']) assert.throws(() => parseMeasure(text, NOW), text);
  const answer = (value) => JSON.stringify({ features: [{ properties: { value, time: '2026-12-24T21:00:00Z' } }] });
  assert.deepEqual([parseWaterTemp(answer(274.25)).t, Math.round(parseWaterTemp(answer(274.25)).v * 10)], [NOW, 11]);
  for (const text of [answer(1e20), answer(null), '{"features":[]}', '{}']) assert.throws(() => parseWaterTemp(text), text);
});

test('adresses : bonnes sources, heure ronde', () => {
  assert.match(decodeURIComponent(currentUrl()), /mpoStle200Nautilo\.csv\?x_velocity\[0:1:last\]\[\(47\.42\)\]\[\(-70\.44\)\],y_velocity/);
  assert.match(measureUrl(NOW), /5cebf1de3d0f4a073c4bbad5.*wt2/);
  assert.equal(new URL(waterTempUrl(NOW + 1200)).searchParams.get('time'), '2026-12-24T21:00:00Z');
});

test('une panne garde la dernière lecture et se voit, sans toucher l’autre source', async () => {
  const store = openStore(':memory:');
  let down = false;
  const fetcher = async (url) => {
    if (!url.includes('erddap')) return new Response(measure, { headers: { 'content-type': 'application/json' } });
    return down ? new Response('', { status: 503 }) : new Response(csv(), { headers: { 'content-type': 'text/csv;charset=UTF-8' } });
  };
  const water = createWater(store, { fetcher, log: { error() {} }, clock: () => NOW });
  assert.deepEqual(waterView(store, NOW).current, { points: [], failing: false });
  await water.refresh();
  down = true;
  await water.refresh();
  const view = parseWater(JSON.stringify(waterView(store, NOW)));
  assert.deepEqual([view.current.failing, view.measured.failing], [true, false]);
  assert.equal(currentState(view.current.points, NOW).speed, 2.5);
  assert.equal(view.measured.point[1], 2.88);
  store.close();
});

test('réponse du serveur : un point abîmé est écarté', () => {
  const view = parseWater('{"now":1,"current":{"points":[[1,2],[1,2,3],null]},"measured":{"point":[1,null]}}');
  assert.deepEqual([view.current.points, view.measured.point], [[[1, 2, 3]], null]);
  assert.throws(() => parseWater('{}'));
});
