// Température et nuages de la carte. Aucun appel réseau.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLOUDS, TEMPERATURE, airAt, airColors, packAir, shadeAt } from '../public/airmap.js';
import { coverUrl } from '../public/cover.js';
import { HOME } from '../public/map.js';
import { COLS, ROWS } from '../public/wind.js';

function tiff(value) {
  const entries = [[256, COLS], [257, ROWS], [258, 32], [259, 1], [273, 0], [277, 1], [278, ROWS], [339, 3]];
  const start = 14 + entries.length * 12;
  const view = new DataView(new ArrayBuffer(start + COLS * ROWS * 4));
  view.setUint32(0, 0x002a4949, true); view.setUint32(4, 8, true); view.setUint16(8, entries.length, true);
  entries.forEach(([tag, v], i) => { view.setUint16(10 + i * 12, tag, true); view.setUint16(12 + i * 12, 4, true); view.setUint32(14 + i * 12, 1, true); view.setUint32(18 + i * 12, tag === 273 ? start : v, true); });
  for (let i = 0; i < COLS * ROWS; i++) view.setFloat32(start + i * 4, value(i % COLS, Math.floor(i / COLS)), true);
  return view.buffer;
}

test('température : lue au point, froide à l’ouest et douce à l’est', () => {
  const grid = packAir(TEMPERATURE, tiff((x) => (x < COLS / 2 ? -20 : 10)));
  assert.equal(airAt(grid, -76, 47), -20);
  assert.equal(airAt(grid, -65, 47), 10);
  const pixels = airColors(TEMPERATURE, grid, 4, 4);
  assert.deepEqual([[...pixels.slice(0, 4)], [...pixels.slice(12, 16)]], [[84, 92, 190, 255], [128, 184, 84, 255]]);
});

test('nuages : un ciel dégagé laisse la carte nue', () => {
  assert.equal(airColors(CLOUDS, packAir(CLOUDS, tiff(() => 0)), 2, 2)[3], 0);
  assert.equal(shadeAt(CLOUDS.scale, 100)[3], 245);
  assert.equal(airAt(packAir(CLOUDS, tiff(() => 60)), ...HOME), 60);
});

test('une valeur impossible refuse la grille', () => {
  for (const wrong of [NaN, 9999, -9999]) for (const spec of [TEMPERATURE, CLOUDS]) assert.throws(() => packAir(spec, tiff((x) => (x === 3 ? wrong : 0))), /impossible/);
  assert.match(coverUrl(TEMPERATURE, 0, 3600), /coverageid=HRDPS\.CONTINENTAL_TT&.*size=x\(172\)&size=y\(168\)/);
});
