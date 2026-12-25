// Station du quai : vraies mesures des 24 et 25 décembre 2026, quand la sonde est tombée en panne. Aucun appel réseau.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overview, riverState } from '../public/alert.js';
import { measureAt, tideState } from '../public/tide.js';
import { openStore } from '../src/db.js';
import { riversView } from '../src/rivers.js';
import { tidesView } from '../src/tides.js';
import { REMOVED, WHARF, judge, outOfService } from '../src/wharf.js';

const HOUR = 3600;
const START = Date.parse('2026-12-24T18:55:00Z') / 1000; // 13 h 55, marée montante
/** Marée simplifiée : haute de 6,7 m à START + 2,2 h, basse de 0,9 m environ 6,2 h plus tard. */
const tideAt = (t) => 3.8 + 2.9 * Math.cos(((t - START) / HOUR - 2.2) * (Math.PI / 6.2));
const TIDE = Array.from({ length: 160 }, (_, i) => START - 6 * HOUR + i * 900).map((t) => [t, tideAt(t)]);
const flags = (rows) => judge(rows.map(([hours, level]) => ({ t: START + hours * HOUR, level })), TIDE).map((r) => r.doubtful);

test('suit la marée : aucune mesure douteuse, même une onde de tempête', () => {
  const following = (extra) => Array.from({ length: 40 }, (_, i) => [i / 2, tideAt(START + (i / 2) * HOUR) + extra]);
  for (const extra of [0, 0.4, 2, -0.7]) assert.ok(flags(following(extra)).every((doubt) => !doubt), String(extra));
});

test('sonde figée en haut, puis bloquée en bas : douteuse, y compris à marée basse', () => {
  assert.deepEqual(flags([[2.5, 6.89], [3.3, 6.59], [3.6, 6.59], [4.6, 6.59], [5.1, 0.59], [8.4, 0.59], [9, 0.52], [14.6, 0.59]]),
    [false, false, false, true, true, true, true, true]);
  // La reprise doit être plausible et nettement différente.
  assert.deepEqual(flags([[5.1, 0.59], [8.4, 0.7], [11, tideAt(START + 11 * HOUR)]]), [true, true, false]);
  assert.equal(judge([{ t: START, level: 0.5 }], [])[0].doubtful, false); // sans prédiction, rien ne prouve la panne
});

function view(rows, now) {
  const store = openStore(':memory:');
  store.saveTide('tide-cap-aux-corbeaux-wlp', TIDE);
  const thresholds = [{ label: 'Débordement côtier', value: 7.14, color: 'red', alert: true }];
  for (const [hours, level] of rows) {
    store.saveRivers([{ id: WHARF, river: null, title: 'Embouchure', place: '', level, ts: START + hours * HOUR, min: 2, max: 7.5, thresholds, notes: [], daily: [] }]);
  }
  return { station: riversView(store, now).stations[0], tide: tidesView(store, now).stations[0] };
}

test('une sonde en panne donne un état inconnu, jamais « sous le seuil »', () => {
  const now = START + 5.2 * HOUR;
  const { station, tide } = view([[2.5, 6.89], [5.1, 0.59]], now);
  assert.equal(station.doubtful, true);
  assert.ok(Math.abs(station.tide - tideAt(START + 5.1 * HOUR)) < 0.05);
  assert.equal(riverState(station, now).kind, 'unknown');
  assert.equal(overview([station], now).below, 0);
  assert.deepEqual([tide.city, tide.doubtful, tide.measured.map(([, v]) => v)], [true, true, [6.89]]);
});

test('un débordement reste une alerte, même figé', () => {
  const now = START + 5 * HOUR;
  const { station } = view([[2, 7.3], [3.5, 7.3], [4.9, 7.3]], now);
  assert.equal(station.doubtful, undefined);
  assert.equal(riverState(station, now).kind, 'alert');
});

test('la mesure du quai se compare à la prédiction de Cap-aux-Corbeaux', () => {
  const now = START + HOUR;
  const { tide } = view([[0, tideAt(START) + 0.3]], now);
  const { measure } = tideState(tide, now);
  assert.deepEqual([Math.round(measure.gap * 100), measure.old], [30, false]);
  assert.equal(measureAt([[1000, 5]], 1400), 5);
  assert.equal(measureAt([[1000, 5]], 1500), null);
});

test('sonde retirée : hors service, puis de retour quand les mesures suivent la marée', () => {
  const rows = (...list) => list.map(([minutes, level, doubtful = false]) => ({ t: REMOVED + minutes * 60, level, tide: level, doubtful }));
  const later = REMOVED + 5 * HOUR;
  assert.equal(outOfService(rows([-30, 5], [-10, 3]), later), true); // vieilles mesures
  assert.equal(outOfService([], later), true);
  assert.equal(outOfService(rows([60, 0.5]), later), true);
  assert.equal(outOfService(rows([60, 2], [120, 3.4]), later), false);
  assert.equal(outOfService(rows([60, 2], [120, 3.4], [180, 0, true]), later), true);

  const now = REMOVED + 60;
  const { station, tide } = view([[(REMOVED - START) / HOUR - 0.5, -1.07]], now);
  assert.deepEqual([station.out, station.level, station.doubtful], [true, null, false]);
  assert.equal(tide.city, undefined);
  const { unknown, out, below } = overview([station], now);
  assert.deepEqual([unknown.length, out, below], [0, 1, 0]); // ni bandeau d'état inconnu, ni bonne nouvelle
});
