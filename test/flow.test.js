// Aucun appel réseau : l'Observatoire global du Saint-Laurent est imité.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { POINT } from '../public/current.js';
import { DRY, FLOW_BOX, FLOW_BYTES, FLOW_COLS, FLOW_ROWS, FLOW_SCALE, flowAt, flowColors, towardOf } from '../public/flow.js';
import { createAppServer } from '../src/app.js';
import { createCurrents, flowUrl, packFlow, parseFlowTimes } from '../src/currents.js';

const HOUR = 3600;
const RUN = Date.parse('2026-12-24T01:00:00Z') / 1000;
const NOW = RUN + 19.5 * HOUR;
const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
const [WEST, SOUTH, EAST, NORTH] = FLOW_BOX;
const [DX, DY] = [(EAST - WEST) / FLOW_COLS, (NORTH - SOUTH) / FLOW_ROWS];
const home = POINT.toReversed();
const near = (a, b, gap = 0.1) => assert.ok(Math.abs(a - b) <= gap, `${a} loin de ${b}`);

/** Réponse OPeNDAP comme celle d'ERDDAP. value(colonne, rangée) -> [est, nord] en m/s, NaN sur la terre. */
function dods(t, value, west = WEST) {
  const parts = [Buffer.from('Dataset {\n} mpoStle200Nautilo;\nData:\n')];
  const array = (count, size, read) => {
    const part = Buffer.alloc(8 + count * size);
    part.writeUInt32BE(count, 0);
    part.writeUInt32BE(count, 4);
    for (let i = 0; i < count; i++) if (size === 4) part.writeFloatBE(read(i), 8 + i * 4); else part.writeDoubleBE(read(i), 8 + i * 8);
    parts.push(part);
  };
  for (const k of [0, 1]) {
    array(FLOW_COLS * FLOW_ROWS, 4, (i) => value(i % FLOW_COLS, Math.floor(i / FLOW_COLS))[k]);
    array(1, 8, () => t);
    array(FLOW_ROWS, 8, (i) => NORTH - (i + 0.5) * DY);
    array(FLOW_COLS, 8, (i) => west + (i + 0.5) * DX);
  }
  return Buffer.concat(parts);
}
const lon = (column) => WEST + (column + 0.5) * DX;
const lat = (row) => NORTH - (row + 0.5) * DY;

test('lit la grille : sens, vitesse et place de chaque case', () => {
  const grid = packFlow(dods(RUN, (x, y) => (x < 100 ? [NaN, NaN] : y < 200 ? [2, 0] : [-1, -1])), RUN);
  assert.equal(grid.length, FLOW_BYTES);
  near(flowAt(grid, lon(300), lat(10))[0], 7.2);
  near(towardOf(flowAt(grid, lon(300), lat(10))), 90);
  near(towardOf(flowAt(grid, lon(300), lat(400))), 225);
  near(flowAt(grid, lon(300), lat(199.5))[0], (7.2 - 3.6) / 2);
  assert.equal(flowAt(grid, lon(50), lat(10)), null); // terre
  near(flowAt(grid, lon(99.8), lat(10))[0], 7.2); // la rive ne ralentit pas le courant
  assert.equal(flowAt(grid, -60, 47), null); // hors du modèle
  assert.equal(flowAt(grid, WEST - 0.1, 47), null);
});

test('refuse une grille coupée, d’une autre heure, d’un autre endroit, sans eau ou impossible', () => {
  const water = () => [1, 1];
  const whole = dods(RUN, water);
  assert.throws(() => packFlow(whole.subarray(0, -8), RUN), /inattendue/);
  assert.throws(() => packFlow(Buffer.from('Error {\n code=404;\n}'), RUN), /inattendue/);
  assert.throws(() => packFlow(whole, RUN + HOUR), /autre heure/);
  assert.throws(() => packFlow(dods(RUN, water, WEST + 0.1), RUN), /autre endroit/);
  assert.throws(() => packFlow(dods(RUN, () => [NaN, NaN]), RUN), /sans eau/);
  assert.throws(() => packFlow(dods(RUN, () => [1e20, 0]), RUN), /impossible/);
  assert.equal(packFlow(dods(RUN, () => [9, 0]), RUN)[0], 127); // plafonne, sans changer de sens
  assert.deepEqual(parseFlowTimes(`time\nUTC\n${iso(RUN)}\n${iso(RUN + HOUR)}\n`), [RUN, RUN + HOUR]);
  for (const text of ['', '<html>', 'time\nUTC\n', 'time\nUTC\nhier\n']) assert.throws(() => parseFlowTimes(text), text);
});

test('les couleurs laissent la terre transparente', () => {
  const grid = new Int8Array(FLOW_BYTES).fill(DRY);
  for (let i = 0; i < FLOW_BYTES; i += 2) if ((i / 2) % FLOW_COLS >= FLOW_COLS / 2) grid.fill(0, i, i + 2);
  const pixels = flowColors(grid, 4, 4);
  assert.deepEqual([...pixels.subarray(0, 4)], [0, 0, 0, 0]);
  assert.deepEqual([...pixels.subarray(12, 16)], [...FLOW_SCALE[0][1], 255]);
});

test('serveur : lit chaque heure à venir une fois, la sert compressée, remplace le calcul d’un coup', async () => {
  let [run, now, left] = [RUN, NOW, Infinity];
  const asked = [];
  const currents = createCurrents({
    clock: () => now, log: { error() {} },
    fetcher: async (url) => {
      if (url.endsWith('?time')) return new Response(`time\nUTC\n${[17, 18, 19, 20].map((i) => iso(run + i * HOUR)).join('\n')}\n`, { headers: { 'content-type': 'text/csv;charset=UTF-8' } });
      asked.push(url);
      if (left-- <= 0) return new Response('', { status: 503 });
      const t = Date.parse(/\(([^)]+Z)\)/.exec(decodeURIComponent(url))[1]) / 1000;
      return new Response(dods(t, () => [2, 0]), { headers: { 'content-type': 'application/octet-stream;charset=ISO-8859-1' } });
    },
  });
  assert.equal(currents.view(), null);
  await currents.refresh();
  const first = currents.view();
  assert.deepEqual(first, { run: RUN + 17 * HOUR, times: [19, 20].map((i) => RUN + i * HOUR) }); // les heures passées ne sont pas lues
  await currents.refresh();
  assert.deepEqual(asked, first.times.map(flowUrl));

  const app = createAppServer({}, {}, console, null, null, currents).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}`;
  assert.deepEqual(await (await fetch(`${base}/api/current`)).json(), first);
  const response = await fetch(`${base}/api/current/${first.run}/${first.times[0]}.bin`);
  assert.equal(response.headers.get('content-encoding'), 'gzip');
  near(flowAt(new Int8Array(await response.arrayBuffer()), ...home)[0], 7.2);
  const [plain] = await once(http.get(`${base}/api/current/${first.run}/${first.times[0]}.bin`), 'response');
  let size = 0;
  for await (const chunk of plain) size += chunk.length;
  assert.deepEqual([plain.headers['content-encoding'], size], [undefined, FLOW_BYTES]);
  assert.equal((await fetch(`${base}/api/current/${first.run + 1}/${first.times[0]}.bin`)).status, 404);
  app.close();

  run += HOUR;
  left = 1; // panne au milieu du nouveau calcul
  await currents.refresh();
  assert.equal(currents.view().run, first.run);
  left = Infinity;
  await currents.refresh();
  assert.equal(currents.view().run, first.run + HOUR);
  now += 30 * HOUR;
  assert.equal(currents.view(), null);
});
