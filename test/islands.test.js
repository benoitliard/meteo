// Îles du Saint-Laurent : chaque nom tombe sur son île, ou tout près d'une île trop petite pour la carte.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ISLANDS, VIEWS, boxOf } from '../public/map.js';

const { features } = JSON.parse(readFileSync(new URL('../public/land.json', import.meta.url), 'utf8'));
const land = features.find(({ properties }) => properties.kind === 'land').geometry.coordinates;
const inside = ([x, y], ring) => ring.reduce((found, [x1, y1], i) => {
  const [x0, y0] = ring.at(i - 1);
  return (y1 > y) !== (y0 > y) && x < (x0 - x1) * (y - y1) / (y0 - y1) + x1 ? !found : found;
}, false);
const SMALL = ['Îles du Pot à l’Eau-de-Vie', 'Île Rouge'];

test('îles : chaque nom est sur une île, et dans la carte', () => {
  const [west, south, east, north] = boxOf(VIEWS.at(-1));
  assert.equal(new Set(ISLANDS.map(([name]) => name)).size, ISLANDS.length);
  for (const [name, lon, lat, from] of ISLANDS) {
    assert.ok(lon > west && lon < east && lat > south && lat < north, name);
    assert.ok(from >= 5 && from <= 10, name);
    const rings = land.filter(([shore]) => inside([lon, lat], shore)).map(([shore]) => shore);
    assert.ok(SMALL.includes(name) || rings.length, name);
    if (rings.length) { const widths = rings.map((ring) => Math.max(...ring.map(([x]) => x)) - Math.min(...ring.map(([x]) => x))); assert.ok(Math.min(...widths) < 0.5, `${name} : sur le continent`); }
  }
});
