// Aucun appel réseau : le Worker et la source sont imités.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { HOME, VIEWS, boxOf, latOf, levelFor, mercatorY } from '../public/map.js';
import {
  COLS, GRID_BYTES, ROWS, SCALE, WIND_BOX, colorAt, fromOf, packWind, parseTiff, parseWindTimes, windAt, windColors, windUrl,
} from '../public/wind.js';
import { createAppServer } from '../src/app.js';
import { createForecast } from '../src/forecast.js';

const NOW = Date.parse('2026-12-24T13:20:00Z') / 1000;
const HOUR = 3600;
const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
const capabilities = (run) => `<Dimension name="time" units="ISO8601" default="${iso(run + HOUR)}" nearestValue="0">${iso(run + HOUR)}/${iso(run + 48 * HOUR)}/PT1H</Dimension>
  <Dimension name="reference_time" units="ISO8601" default="${iso(run)}" multipleValues="1" nearestValue="0">${iso(run - 24 * HOUR)}/${iso(run)}/PT6H</Dimension>`;

/** TIFF comme celui de GeoMet : bandes de 11 rangées, nombres de 32 bits. */
function tiff(value, { cols = COLS } = {}) {
  const strips = Math.ceil(ROWS / 11);
  const start = 8 + 2 + 9 * 12 + 4 + strips * 4;
  const buffer = Buffer.alloc(start + COLS * ROWS * 4);
  buffer.write('II*\0', 0, 'latin1');
  buffer.writeUInt32LE(8, 4);
  buffer.writeUInt16LE(9, 8);
  const table = 8 + 2 + 9 * 12 + 4;
  [[256, 3, 1, cols], [257, 3, 1, ROWS], [258, 3, 1, 32], [259, 3, 1, 1], [273, 4, strips, table], [277, 3, 1, 1], [278, 3, 1, 11], [284, 3, 1, 1], [339, 3, 1, 3]]
    .forEach((entry, i) => {
      const at = 10 + i * 12;
      buffer.writeUInt16LE(entry[0], at); buffer.writeUInt16LE(entry[1], at + 2); buffer.writeUInt32LE(entry[2], at + 4); buffer.writeUInt32LE(entry[3], at + 8);
    });
  for (let i = 0; i < strips; i++) buffer.writeUInt32LE(start + i * 11 * COLS * 4, table + i * 4);
  for (let i = 0; i < COLS * ROWS; i++) buffer.writeFloatLE(typeof value === 'function' ? value(i % COLS, Math.floor(i / COLS)) : value, start + i * 4);
  return buffer;
}
const parse = (buffer) => parseTiff(new Uint8Array(buffer).buffer);
const near = (a, b, gap = 1) => assert.ok(Math.abs(a - b) <= gap, `${a} loin de ${b}`);

test('lit la grille : un vent du nord-ouest souffle vers le sud-est', () => {
  const grid = packWind(parse(tiff(10)), parse(tiff(315)));
  assert.equal(grid.length, GRID_BYTES);
  const [east, north] = windAt(grid, ...HOME);
  near(east, 25.5);
  near(north, -25.5);
  near(fromOf([east, north]), 315);
  near(windAt(packWind(parse(tiff(10)), parse(tiff(360.0002))), ...HOME)[1], -36); // arrondi vu dans la vraie source
  near(fromOf([0, -20]), 0, 0); // du nord
  near(fromOf([-20, 0]), 90, 0); // de l'est
});

test('place chaque case au bon endroit', () => {
  const [west, south, east, north] = WIND_BOX;
  // Vitesse de 0 m/s à l'ouest à 30 m/s à l'est ; vent d'ouest dans la moitié nord, d'est dans la moitié sud.
  const grid = packWind(parse(tiff((x) => (x / (COLS - 1)) * 30)), parse(tiff((x, y) => (y < ROWS / 2 ? 270 : 90))));
  near(windAt(grid, west, north)[0], 0);
  near(windAt(grid, east, north)[0], 108);
  near(windAt(grid, east, south)[0], -108);
  near(windAt(grid, (west + east) / 2, north - 1)[0], 54);
  near(windAt(grid, 0, 90)[0], 108); // hors de la région : le bord, jamais une erreur
});

test('refuse un fichier inattendu ou un vent impossible', () => {
  assert.throws(() => parse(Buffer.from('<?xml version="1.0"?>')), /illisible/);
  assert.throws(() => parse(tiff(1, { cols: 10 })), /inattendue/);
  assert.throws(() => packWind(parse(tiff(9999)), parse(tiff(0))), /impossible/);
  assert.throws(() => packWind(parse(tiff(NaN)), parse(tiff(0))), /impossible/);
  assert.throws(() => parseWindTimes('<ServiceExceptionReport/>'));
  const { run, times } = parseWindTimes(capabilities(NOW - 80 * 60));
  assert.deepEqual([run, times.length, times[0]], [NOW - 80 * 60, 48, NOW - 20 * 60]);
});

test('les couleurs suivent la vitesse et la projection de la carte', () => {
  assert.deepEqual(colorAt(0), SCALE[0][1]);
  assert.deepEqual(colorAt(500), SCALE.at(-1)[1]);
  const pixels = windColors(packWind(parse(tiff((x, y) => (y < ROWS / 2 ? 0 : 30))), parse(tiff(0))), 4, 200);
  const change = Array.from({ length: 200 }, (_, y) => pixels[y * 16]).findIndex((red) => red !== SCALE[0][1][0]);
  const [, south, , north] = WIND_BOX;
  const middle = (mercatorY(north) - mercatorY((north + south) / 2)) / (mercatorY(north) - mercatorY(south)) * 200;
  near(change, middle, 2);
  near(latOf(mercatorY(47.44)), 47.44, 1e-9);
});

test('choisit l’image radar qui couvre toute la vue, et le vent couvre toute la carte', () => {
  VIEWS.forEach((view, level) => {
    const [west, south, east, north] = boxOf(view);
    assert.equal(levelFor([west + 0.01, south + 0.01, east - 0.01, north - 0.01]), level);
  });
  assert.equal(levelFor([-66, 48.5, -64, 49.5]), 2); // Gaspésie : loin des images précises
  const [west, south, east, north] = boxOf(VIEWS.at(-1));
  assert.ok(WIND_BOX[0] <= west && WIND_BOX[1] <= south && WIND_BOX[2] >= east && WIND_BOX[3] >= north);
});

test('serveur : lit chaque heure une fois, la sert, et remplace le calcul d’un coup', async () => {
  let run = Date.parse('2026-12-24T06:00:00Z') / 1000;
  let left = Infinity;
  let now = NOW;
  const asked = [];
  const forecast = createForecast({
    worker: 'https://pont.test', log: { error() {} }, clock: () => now,
    fetcher: async (url) => {
      asked.push(url);
      if (url.includes('GetCapabilities') && url.includes('Wind')) return new Response(capabilities(run));
      if (url.includes('GetCoverage') && left-- > 0) return new Response(tiff(url.includes('WindDir') ? 270 : 10), { headers: { 'content-type': 'image/tiff' } });
      return new Response('', { status: 502 });
    },
  });
  const grids = () => asked.filter((url) => url.includes('GetCoverage')).length;
  assert.equal(forecast.wind(), null);
  await forecast.refresh();
  const first = run;
  const { times } = forecast.wind();
  assert.equal(times[0], Date.parse('2026-12-24T13:00:00Z') / 1000); // les heures passées ne sont pas lues
  assert.equal(grids(), times.length * 2);
  assert.ok(asked.every((url) => url.startsWith('https://pont.test/')));
  await forecast.refresh();
  assert.equal(grids(), times.length * 2);

  const app = createAppServer({}, {}, console, null, forecast).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}`;
  assert.deepEqual(await (await fetch(`${base}/api/wind`)).json(), { run: first, times });
  const grid = new Int8Array(await (await fetch(`${base}/api/wind/${first}/${times[0]}.bin`)).arrayBuffer());
  assert.deepEqual(windAt(grid, ...HOME).map(Math.round), [36, 0]);
  assert.equal((await fetch(`${base}/api/wind/${first - HOUR}/${times[0]}.bin`)).status, 404);
  assert.match((await fetch(`${base}/maplibre-gl.mjs`)).headers.get('content-type'), /^text\/javascript/);
  app.close();

  run += 6 * HOUR;
  now += 700;
  left = 7; // panne au milieu du nouveau calcul
  await forecast.refresh();
  assert.equal(forecast.wind().run, first);
  left = Infinity;
  await forecast.refresh();
  assert.equal(forecast.wind().run, run);
  now += 25 * HOUR;
  assert.equal(forecast.wind(), null); // trop vieux : l'app lit elle-même
});

test('le Worker accepte la même région que l’app', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'worker', 'src', 'index.ts'), 'utf8').replaceAll('\\\\', '');
  const { searchParams } = new URL(windUrl('Dir', NOW, NOW));
  for (const name of ['subset', 'size']) for (const value of searchParams.getAll(name)) assert.ok(source.includes(`${name}=${value}`), value);
});
