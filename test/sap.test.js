// Coulée des érables : les seuils et la bonne nuit pour chaque jour. Aucun appel réseau.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAP_WORDS, lastNight, sapOf, sapWeek, tooCold } from '../public/sap.js';
import { TEXTS } from '../public/texts.js';

const at = (text) => Date.parse(text) / 1000;

test('seuils', () => {
  assert.deepEqual([[-1, 2], [-8, 9], [0, 5], [-5, 1], [-10, 0], [4, 12], [1, 1]].map(([low, high]) => sapOf(low, high)), ['likely', 'likely', 'maybe', 'maybe', 'cold', 'warm', 'maybe']);
  for (const [low, high] of [[null, 5], [-5, null], [undefined, 3]]) assert.equal(sapOf(low, high), null);
  for (const word of Object.values(SAP_WORDS)) assert.ok(TEXTS[word], word);
});
test('chaque jour va avec la nuit qui le précède ; la nuit passée vient de la station', () => {
  const part = (temp) => ({ temp });
  const days = [{ day: part(4), night: part(-9) }, { day: part(6), night: part(2) }, { day: part(7), night: part(-3) }, { day: part(-2) }];
  const today = at('2027-03-10T00:00:00Z');
  const seen = (issued, list, date = today, measured = -4) => sapWeek({ issued: at(issued), days: list }, date, measured).map(({ t, sap }) => `${new Date(t * 1000).toISOString().slice(8, 10)} ${sap}`);
  assert.deepEqual(seen('2027-03-10T10:00:00Z', days), ['10 likely', '11 likely', '12 warm', '13 cold']);
  assert.deepEqual(seen('2027-03-10T10:00:00Z', days, today, null), ['11 likely', '12 warm', '13 cold']); // station muette : aujourd'hui reste inconnu
  assert.deepEqual(seen('2027-03-10T20:30:00Z', [{ night: part(-9) }, ...days.slice(1)]), ['11 likely', '12 warm', '13 cold']); // bulletin du soir
  assert.deepEqual(seen('2027-03-10T10:00:00Z', days, today + 86400), ['11 likely', '12 warm', '13 cold'].map((one, i) => (i ? one : '11 likely'))); // le lendemain, avant le nouveau bulletin
});
test('nuit passée : de 18 h à 10 h, sans l’après-midi', () => {
  const midnight = at('2027-03-10T05:00:00Z');
  const points = [[-8, -20], [-5, -3], [2, -6.4], [6, null], [14, -12]].map(([hour, tempMin]) => ({ t: midnight + hour * 3600, tempMin }));
  assert.equal(lastNight(points, midnight), -6.4);
  assert.equal(lastNight([], midnight), null);
  assert.equal(lastNight(undefined, midnight), null);
});
test('grand froid : la section se cache seulement si aucun jour du bulletin n’atteint 1 °C', () => {
  const days = (...highs) => highs.map((temp) => ({ day: temp === null ? undefined : { temp }, night: { temp: -12 } }));
  assert.ok(tooCold(days(-2, -3, -6, -6, -8, -7, 0)));
  assert.ok(tooCold(days(null, -3, -6, -6, -8, -7))); // bulletin du soir
  assert.ok(!tooCold(days(-2, -3, -6, -6, -8, -7, 1)));
  assert.ok(!tooCold(days(14, 15, 18, 20, 17, 16, 15))); // l'été n'est pas le froid
  assert.ok(!tooCold(days(-2, -3, -6))); // trop court
  assert.ok(!tooCold([]));
});
