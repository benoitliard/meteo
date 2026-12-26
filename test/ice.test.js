// Aucun appel réseau : extraits de vrais bulletins de la Garde côtière (3 février 2018, 1er avril et 25 décembre 2026).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARABIC } from '../public/arabic.js';
import { ICE, ICE_LEVELS, ICE_TEXTS, NONE, SNOW, SNOW_LEVELS, coverAt, coverColors, coverUrl, iceWords, levelOf, packCover, parseCoverTimes, parseIceView } from '../public/cover.js';
import { TEXTS } from '../public/texts.js';
import { openStore } from '../src/db.js';
import { createIce, iceView, latestBulletin, parseIce } from '../src/ice.js';

const HEAD = 'SRCN01 CWIS 251400\nIce bulletin for the St. Lawrence River from Montreal to Les Escoumins including the Saguenay Fiord.\n\nGeneral ice conditions:\nMontreal to Les Escoumins: Open water\n\nEstimated ice conditions:\n\n';
const SAGUENAY = '\nSaguenay Fiord\n\nPort Alfred to Tadoussac\n5/10 to 8/10 nilas and new\n\nRemarks\nMariners are advised to navigate with extreme caution.\n';
const bulletin = (body) => HEAD + body + SAGUENAY;
const DECEMBER = bulletin('Montreal to Les Escoumins\nOpen water\n');
const APRIL = bulletin('Montreal to Portneuf\nOpen water\n\nPortneuf to Banc Brûlé\n1/10 to 2/10 thin first year\n\nBanc Brûlé to Les Escoumins\nTrace to 2/10 thin first year\nTrace to 1/10 nilas and new\n');
const FEBRUARY = bulletin('Ste-Pétronille to St-Laurent\n1/10 medium brash\n4/10 thin brash\n5/10 nilas and new\nSt-Laurent to Sault au Cochon\nTrace thin first year\n9+/10 nilas and new\nSault au Cochon to Cap aux Oies\n2/10 thin brash\nTrace thin first year\n8/10 nilas\nCap aux Oies to Île aux Lièvres\n2/10 grey\n');

test('bulletin : garde le secteur qui passe devant Baie-Saint-Paul', () => {
  assert.deepEqual(parseIce(DECEMBER), { from: 'Montreal', to: 'Les Escoumins', cover: 5, fast: false, kinds: {} });
  const april = parseIce(APRIL);
  assert.deepEqual([april.from, april.cover, Object.keys(april.kinds)], ['Banc Brûlé', 18, ['thick', 'new']]);
  const february = parseIce(FEBRUARY);
  assert.deepEqual([february.to, february.cover, february.kinds.new], ['Cap aux Oies', 100, 8]);
  // L'Isle-aux-Coudres finit un secteur et en commence un autre : le premier passe devant la baie.
  assert.equal(parseIce(bulletin('St-Laurent (IO) to Ile aux Coudres\n7/10 to 9/10 grey\nIle aux Coudres to Les Escoumins\nOpen water\n')).cover, 80);
});

test('bulletin : refuse un repère inconnu, un secteur vide ou une autre page', () => {
  assert.throws(() => parseIce(bulletin('Montreal to Atlantis\nOpen water\nAtlantis to Les Escoumins\n9/10 grey\n')), /secteur inconnu/);
  // Un titre aux deux repères inconnus termine quand même le secteur.
  assert.equal(parseIce(bulletin('Cap Gribane to Ile aux Coudres\nOpen water\nGoose Cape to Pointe Noire\n9/10 grey\n')).cover, 5);
  assert.throws(() => parseIce(bulletin('Montreal to Les Escoumins\n')), /illisible/);
  assert.throws(() => parseIce('<html>'), /absent/);
});

test('mots simples, présents dans les quatre langues', () => {
  assert.deepEqual(iceWords(parseIce(DECEMBER)), { level: 0, headline: 'Eau libre ou presque devant Baie-Saint-Paul', details: [] });
  assert.deepEqual(iceWords(parseIce(APRIL)), { level: 1, headline: 'Un peu de glace devant Baie-Saint-Paul', details: ['Surtout de la glace épaisse, de plus de 30 cm.'] });
  const { level, details } = iceWords(parseIce(FEBRUARY));
  assert.deepEqual([level, details.length], [4, 2]);
  for (const text of [...ICE_TEXTS, ...[...ICE_LEVELS, ...SNOW_LEVELS].map(([, words]) => words)]) assert.ok(text in TEXTS && text in ARABIC, text);
});

test('dossier : le bulletin le plus récent, lu une seule fois ; une panne garde le dernier', async () => {
  const names = ['20261224130425_SRCN01CWIS_0014376000.txt', '20261225130425_SRCN01CWIS_0014376930.txt'];
  const listing = names.toReversed().map((name) => `<a href="${name}">${name}</a>`).join('\n');
  assert.deepEqual(latestBulletin(listing), { name: names[1], issued: Date.parse('2026-12-25T13:04:25Z') / 1000 });
  const store = openStore(':memory:');
  const asked = [];
  let down = false;
  const fetcher = async (url) => {
    asked.push(url);
    if (down) return new Response('', { status: 503 });
    return url.endsWith('.txt') ? new Response(Buffer.from(APRIL, 'latin1'), { headers: { 'content-type': 'text/plain; charset=ISO-8859-1' } })
      : new Response(listing, { headers: { 'content-type': 'text/html' } });
  };
  const ice = createIce(store, { worker: 'https://relais.test', fetcher, log: { error() {} } });
  assert.deepEqual([iceView(store).bulletin, iceView(store).failing], [null, false]);
  await ice.refresh();
  await ice.refresh();
  assert.deepEqual(asked, ['https://relais.test/glaces/', `https://relais.test/glaces/${names[1]}`, 'https://relais.test/glaces/']);
  down = true;
  await ice.refresh();
  const view = parseIceView(JSON.stringify(iceView(store)));
  assert.deepEqual([view.failing, view.bulletin.from, view.bulletin.cover], [true, 'Banc Brûlé', 18]);
  assert.equal(parseIceView('{"now":1,"bulletin":{"cover":5}}').bulletin, null);
  assert.throws(() => parseIceView('{}'));
  store.close();
});

/** TIFF comme celui de la source : une bande par rangée. */
function tiff(cols, rows, value) {
  const entries = [[256, cols], [257, rows], [258, 32], [259, 1], [273, 0], [277, 1], [278, rows], [339, 3]];
  const start = 8 + 2 + entries.length * 12 + 4;
  const view = new DataView(new ArrayBuffer(start + cols * rows * 4));
  view.setUint32(0, 0x002a4949, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  entries.forEach(([tag, v], i) => {
    view.setUint16(10 + i * 12, tag, true); view.setUint16(12 + i * 12, 4, true); view.setUint32(14 + i * 12, 1, true); view.setUint32(18 + i * 12, tag === 273 ? start : v, true);
  });
  for (let i = 0; i < cols * rows; i++) view.setFloat32(start + i * 4, value(i % cols, Math.floor(i / cols)), true);
  return view.buffer;
}

test('grille : % ou cm, et rien sur la terre ni sur un sol nu', () => {
  const [west, , , north] = ICE.box;
  const water = tiff(ICE.cols, ICE.rows, (x) => (x < 80 ? 273 : 0)); // la terre vaut 0 dans les deux grilles
  const grid = packCover(ICE, tiff(ICE.cols, ICE.rows, (x) => (x < 80 ? 0.42 : 0)), water);
  assert.equal(coverAt(ICE, grid, west + 1, north - 1), 42);
  assert.deepEqual([grid[79], grid[82], grid[83]], [42, 42, NONE]); // la valeur déborde de trois cases sur la rive
  assert.equal(coverAt(ICE, grid, ICE.box[2] - 0.1, north - 1), null);
  assert.equal(coverAt(ICE, grid, west - 1, north - 1), null);
  assert.equal(packCover(ICE, tiff(ICE.cols, ICE.rows, () => 0), water)[0], 0); // eau sans glace
  assert.throws(() => packCover(ICE, tiff(ICE.cols, ICE.rows, () => 0), tiff(ICE.cols, ICE.rows, () => 0)), /vide/);
  assert.throws(() => packCover(ICE, tiff(10, 10, () => 0), water), /inattendue/);
  const pixels = coverColors(ICE, grid, 10, 10);
  assert.deepEqual([pixels[3], pixels[9 * 4 + 3]], [255, 0]);

  // Neige : un sol nu reste nu, même à côté d'une case enneigée ; seule l'eau prend la valeur de la rive.
  const ground = tiff(SNOW.cols, SNOW.rows, (x) => (x < 100 ? 0.2 : 1));
  const snow = packCover(SNOW, tiff(SNOW.cols, SNOW.rows, (x) => (x < 50 ? 4 : 0)), ground);
  assert.deepEqual([snow[49], snow[50], snow[102], snow[103]], [NONE - 1, 0, 0, NONE]); // la valeur plafonne sans devenir vide
  const shades = coverColors(SNOW, snow, 344, 10);
  assert.deepEqual([[...shades.slice(0, 4)], shades[80 * 4 + 3], shades[200 * 4 + 3]], [[...SNOW_LEVELS.at(-1)[2], 255], 0, 0]);
  assert.deepEqual([0, 9.9, 10, 100].map((v) => levelOf(ICE_LEVELS, v)), [0, 0, 1, 4]);
});

test('heures : maintenant puis une sur trois ; une analyse n’en a qu’une', () => {
  const at = (iso) => Date.parse(iso) / 1000;
  const xml = (range, run) => `<Dimension name="time" units="ISO8601">${range}</Dimension><Dimension name="reference_time" default="${run}">${run}</Dimension>`;
  const { run, times } = parseCoverTimes(xml('2026-12-26T06:00:00Z/2026-12-28T06:00:00Z/PT1H', '2026-12-26T06:00:00Z'), at('2026-12-26T13:10:00Z'));
  assert.deepEqual([run, times[0], times[1], times.at(-1), times.length], [at('2026-12-26T06:00:00Z'), at('2026-12-26T13:00:00Z'), at('2026-12-26T15:00:00Z'), at('2026-12-28T06:00:00Z'), 15]);
  assert.deepEqual(parseCoverTimes(xml('2026-12-26T06:00:00Z/2026-12-26T06:00:00Z/PT0H', '2026-12-26T06:00:00Z'), 0).times, [run]);
  assert.throws(() => parseCoverTimes('<xml/>', 0));
  assert.match(coverUrl(ICE, run, times[0]), /coverageid=CIOPS-East_2km_SeaIceAreaFraction.*time=2026-12-26T13:00:00Z&dim_reference_time=2026-12-26T06:00:00Z$/);
});
