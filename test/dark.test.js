// Ciel noir : le fichier publié, les lieux connus, et les distances écrites dans la page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DARK_GRID, NEAREST, darkAt, darkColors, levelOf, parseDark } from '../public/dark.js';
import { HOME } from '../public/map.js';
import { TEXTS } from '../public/texts.js';

const data = JSON.parse(readFileSync(new URL('../public/ciel.json', import.meta.url), 'utf8'));
const grid = parseDark(data);
const wordAt = (...at) => levelOf(darkAt(grid, ...at))[1];
/** Le ciel le plus noir à cette distance et dans cette direction, à une case près. */
const around = ({ km, towards }) => Math.min(...[-22, -11, 0, 11, 22].flatMap((turn) => [km - 1, km, km + 1].map((far) => {
  const angle = (towards * 45 + turn) * Math.PI / 180;
  return darkAt(grid, HOME[0] + far * Math.sin(angle) / (111.2 * Math.cos(HOME[1] * Math.PI / 180)), HOME[1] + far * Math.cos(angle) / 111.2);
})));

test('ciel noir : les lieux connus', () => {
  assert.equal(wordAt(-73.57, 45.5), 'ciel de ville'); // Montréal
  assert.equal(wordAt(-71.21, 46.81), 'ciel de ville'); // Québec
  assert.equal(wordAt(-71.15, 45.45), 'ciel très sombre'); // réserve de ciel étoilé du Mont-Mégantic
  assert.equal(wordAt(-70.85, 47.68), 'ciel très sombre'); // Grands-Jardins
});

test('ciel noir : ce que dit « Ciel ce soir » suit la carte', () => {
  assert.equal(wordAt(...HOME), 'Voie lactée cachée');
  assert.ok(around(NEAREST.dark) < 300, String(around(NEAREST.dark)));
  assert.ok(around(NEAREST.darkest) < 87, String(around(NEAREST.darkest)));
});

test('ciel noir : paliers traduits, couleurs, et un fichier abîmé est refusé', () => {
  for (const value of [0, 20, 100, 400, 1000, 5000]) assert.ok(TEXTS[levelOf(value)[1]], String(value));
  assert.equal(darkColors(grid, 40, 50).length, 40 * 50 * 4);
  assert.throws(() => parseDark({}));
  assert.throws(() => parseDark({ rows: [...data.rows.slice(1), '~'.repeat(DARK_GRID.cols)] }));
});
