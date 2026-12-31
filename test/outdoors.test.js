// Ciel ce soir, ski, neige à venir, vagues, fumée et feux. Aucun appel réseau.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SMOKE, airAt, packAir } from '../public/airmap.js';
import { FALLEN_LIFE, currentFallen, parseFallen, riseOf } from '../public/fallen.js';
import { ICE } from '../public/cover.js';
import { bansAt, nearestFire, parseFires } from '../public/fires.js';
import { MOUNTAINS, hillFeatures, isSkiSeason, parseHills } from '../public/hills.js';
import { HOME } from '../public/map.js';
import { currentOutages, customers, outagesNear, provinceTone } from '../public/outages.js';
import { WATER, WAVES, packSea, seaAt } from '../public/sea.js';
import { FINE, WIDE, addSnow, planSnow, snowParts, snowTimes } from '../public/snowfall.js';
import { COLS, ROWS } from '../public/wind.js';
import { createBans, parseBans } from '../src/bans.js';
import { FALLEN_URL, createFallen } from '../src/fallen.js';
import { rainfalls } from '../src/curious.js';
import { nightAt, planetsOf } from '../src/night.js';
import { QUAKES_LONGEST, currentQuakes, nearHome, parseQuakeCopy, parseQuakes, quakesEnd, quakesOld } from '../public/quakes.js';
import { FEED_URL, createQuakeFeed, quakeRows } from '../src/quakes.js';
import { VERSION_URL, createOutages, parseOutages, parseVersion } from '../src/outages.js';
import { AMOUNTS_URL, parseAmounts, SITES, believable, createSki, parseSki, runsIn, skiHour, snowWithin, stateIn } from '../src/ski.js';

const at = (text) => Date.parse(text) / 1000;
const NOW = at('2026-12-26T15:00:00Z');
const HOUR = 3600;
const quiet = { error() {} };

/** GeoTIFF minimal : une bande de nombres à virgule, comme GeoMet l'écrit. */
function tiff(cols, rows, valueAt) {
  const tags = [[256, 3, 1, cols], [257, 3, 1, rows], [258, 3, 1, 32], [259, 3, 1, 1], [273, 4, 1, 200], [277, 3, 1, 1], [278, 3, 1, rows], [279, 4, 1, cols * rows * 4], [339, 3, 1, 3]];
  const view = new DataView(new ArrayBuffer(200 + cols * rows * 4));
  view.setUint16(0, 0x4949); view.setUint16(2, 42, true); view.setUint32(4, 8, true); view.setUint16(8, tags.length, true);
  tags.forEach(([tag, type, count, value], i) => { const o = 10 + i * 12; view.setUint16(o, tag, true); view.setUint16(o + 2, type, true); view.setUint32(o + 4, count, true); view.setUint32(o + 8, value, true); });
  for (let i = 0; i < cols * rows; i++) view.setFloat32(200 + i * 4, valueAt(i), true);
  return view.buffer;
}

test('planètes : la nuit va du coucher au lever, et les ciels connus ressortent', () => {
  const night = nightAt(NOW);
  assert.ok(Math.abs(night.from - at('2026-12-26T20:57:00Z')) < 600 && Math.abs(night.to - at('2026-12-27T12:29:00Z')) < 600);
  for (const later of [60, HOUR, 14 * HOUR]) assert.ok(Math.abs(nightAt(night.from + later).from - night.from) < 5); // déjà commencée, elle reste entière
  for (const month of [3, 6, 9]) { const { from } = nightAt(at(`2026-0${month}-20T16:00:00Z`)); assert.ok(Math.abs(nightAt(from + 60).from - from) < 5); }
  // À 7 h, Mars et Jupiter sont passées : elles étaient visibles cette nuit.
  const dawn = planetsOf(night, at('2026-12-27T12:00:00Z'));
  assert.deepEqual([dawn.seen, dawn.hidden, [...dawn.gone].sort()], [[], ['Mercure'], ['Jupiter', 'Mars', 'Saturne', 'Vénus']]);
  // 16 janvier 2025 : Mars à l'opposition, au plus haut vers minuit, plein sud.
  const mars = planetsOf(nightAt(at('2025-01-16T17:00:00Z'))).seen.find(({ name }) => name === 'Mars');
  assert.ok(Math.abs(mars.best - at('2025-01-17T04:50:00Z')) < 2 * HOUR && Math.abs(mars.towards - 180) < 15 && mars.height > 55);
  // 21 décembre 2020 : Jupiter et Saturne se touchent, bas vers le sud-ouest.
  const pair = planetsOf(nightAt(at('2020-12-21T17:00:00Z'))).seen.filter(({ name }) => ['Jupiter', 'Saturne'].includes(name));
  assert.ok(pair.length === 2 && Math.abs(pair[0].towards - pair[1].towards) < 8 && pair.every(({ height }) => height < 20));
});

test('précipitations : un total de 24 heures, et jamais zéro pour une heure absente', () => {
  const day = at('2026-12-27T18:00:00Z');
  const time = Array.from({ length: 48 }, (_, i) => day - 12 * HOUR + i * HOUR);
  assert.deepEqual(rainfalls({ time, rains: [time.map(() => 0.5), time.map((_, i) => (i === 20 ? null : 1)), null] }, [day]), [[12], [null], [null]]);
  // De 12 h à 12 h, temps universel : l'heure qui finit à 12 h appartient à la veille.
  assert.deepEqual(rainfalls({ time, rains: [time.map((t) => (t === day - 6 * HOUR ? 9 : t === day - 5 * HOUR ? 2 : 0))] }, [day]), [[2]]);
});

test('ski : la saison, les distances et l’heure montrée', () => {
  assert.deepEqual(['2026-11-14T17:00:00Z', '2026-11-15T17:00:00Z', '2027-04-30T17:00:00Z', '2027-05-01T17:00:00Z'].map((t) => isSkiSeason(at(t))), [false, true, true, false]);
  assert.equal(MOUNTAINS[0].name, 'Le Massif de Charlevoix');
  assert.ok(MOUNTAINS.every(({ away }) => away < 120));
  assert.ok(SITES.every(({ mountain }) => MOUNTAINS.some(({ name }) => name === mountain)));
  assert.equal(skiHour(NOW), at('2026-12-26T18:00:00Z'));
  assert.equal(skiHour(at('2026-12-26T21:30:00Z')), at('2026-12-27T18:00:00Z'));
});

const [massif, fonds] = SITES;
const PAGE = `<div>Pistes ouvertes</div><!-- 1/99 --><b>12</b> / <b>53</b><p>Dernier 24h : 4,5 cm</p><p>Couverture : Très bonne</p>`;
test('ski : un compte douteux ou une page changée ne donne rien', () => {
  assert.deepEqual(runsIn(PAGE, massif), { open: 12, total: 53 });
  assert.deepEqual(stateIn(PAGE, massif), { snow: 4.5, cover: 'très bonne' });
  assert.deepEqual(stateIn('<p>Prochaines 24 h : 12 cm</p>', massif), { snow: null, cover: null });
  for (const body of ['', '<div>Pistes ouvertes</div> 60 / 53', '<div>Pistes ouvertes</div> 1 / 2']) assert.equal(runsIn(body, massif), null);
  assert.deepEqual(runsIn('Ski Alpin <i>Remontées (1/4)</i> Pistes (6/27)', fonds), { open: 6, total: 27 });
});

const forecast = (snow = 0.35, unit = 'cm') => ({ hourly_units: { temperature_2m: '°C', wind_speed_10m: 'km/h', snowfall: unit },
  hourly: { time: Array.from({ length: 216 }, (_, i) => at('2026-12-26T00:00:00Z') + i * HOUR), temperature_2m: Array(216).fill(-8), wind_speed_10m: Array(216).fill(12), snowfall: Array(216).fill(snow) } });
test('ski : trois jours et sept jours de neige, et la météo reste quand un site se tait', async () => {
  const [place] = parseSki(JSON.stringify(MOUNTAINS.map(() => forecast())));
  assert.deepEqual([snowWithin(place, NOW, 3), snowWithin(place, NOW, 7), snowWithin(place, NOW, 30)], [36, 84, null]);
  assert.throws(() => parseSki(JSON.stringify(MOUNTAINS.map(() => forecast(1, 'inch')))));
  assert.throws(() => parseSki(JSON.stringify([forecast()])));
  let now = NOW;
  const ski = createSki({ log: quiet, clock: () => now, fetcher: async (url) => {
    if (url.includes('open-meteo')) return new Response(JSON.stringify(MOUNTAINS.map(() => forecast())), { headers: { 'content-type': 'application/json' } });
    if (url === massif.url) return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    throw new Error('panne');
  } });
  assert.equal(ski.view(), null);
  await ski.refresh();
  const { hills } = parseHills(JSON.stringify(ski.view()));
  assert.deepEqual([hills[0].runs.open, hills[0].temp, hills[0].later, hills[1].runs], [12, -8, 84, null]);
  assert.deepEqual(hillFeatures(hills, String, ['a', 'b', 'c']).features[0].properties.rows, [['a', '4.5'], ['b', '36'], ['c', '84']]);
  assert.equal(hills[0].ground, null);
  now += 13 * HOUR; // la météo est trop vieille ; les pistes aussi
  assert.equal(ski.view(), null);
  const runsOnly = createSki({ log: quiet, clock: () => NOW, fetcher: async (url) => { if (url === massif.url) return new Response(PAGE, { headers: { 'content-type': 'text/html' } }); throw new Error('panne'); } });
  await runsOnly.refresh();
  assert.deepEqual([runsOnly.view().weather, runsOnly.view().hills[0].runs.open], [false, 12]);
  now = at('2027-06-01T15:00:00Z');
  assert.equal(parseHills(JSON.stringify(ski.view())).hills, null);
});

test('ski : une neige annoncée que la station voisine contredit ne s’affiche pas', async () => {
  const near = (water, rise = null) => ({ name: 'Charlevoix', snow: { values: [rise, null], left: 13, top: null }, water: water === null ? null : { values: [water, null], mostly: 'snow' } });
  assert.equal(believable(27, near(1.3, 1)), false); // le soir du 30 décembre 2026, un jour après la tempête
  assert.equal(believable(3, near(1.3, 1)), true);
  assert.equal(believable(27, near(29.8, 24)), true); // pendant la tempête
  assert.equal(believable(27, near(0, 24)), true); // pluviomètre bouché, mais la couche monte
  for (const station of [undefined, near(null)]) assert.equal(believable(27, station), true);
  const page = PAGE.replace('4,5 cm', '27 cm');
  const runsWith = async (station) => {
    const ski = createSki({ log: quiet, clock: () => NOW, fallen: { view: () => station && { stations: [station] } }, fetcher: async (url) => {
      if (url === massif.url) return new Response(page, { headers: { 'content-type': 'text/html' } });
      throw new Error('panne');
    } });
    await ski.refresh();
    const { open, snow, cover } = ski.view().hills[0].runs;
    return [open, snow, cover];
  };
  assert.deepEqual(await runsWith(near(1.3, 1)), [12, null, 'très bonne']);
  assert.deepEqual(await runsWith(near(29.8, 24)), [12, 27, 'très bonne']);
  assert.deepEqual(await runsWith(null), [12, 27, 'très bonne']);
});

test('ski : les quantités de meteosimple.org passent devant, et un texte inconnu ne donne rien', async () => {
  const one = (head, soon, later, more) => ({ properties: { head, rows: [['Dern. 24 h', '–'], ['D’ici 3 jours', soon], ['D’ici 7 jours', later]], more } });
  const body = JSON.stringify({ marks: { features: [one('Le Massif de Charlevoix', '35 cm', '37 cm', 'Neige au sol : 12 cm, mesurée à 25 km'), one('Mont Grand-Fonds', 'moins de 1 cm', '–')] } });
  const found = parseAmounts(body);
  assert.deepEqual([...found.values()], [{ soon: 35, later: 37, ground: { cm: 12, km: 25 } }, { soon: 0.5, later: null, ground: null }]);
  for (const text of ['{}', '{"marks":{"features":[]}}']) assert.throws(() => parseAmounts(text));
  let now = NOW;
  const ski = createSki({ log: quiet, clock: () => now, fetcher: async (url) => {
    if (url === AMOUNTS_URL) return new Response(body, { headers: { 'content-type': 'application/json' } });
    if (url.includes('open-meteo')) return new Response(JSON.stringify(MOUNTAINS.map(() => forecast())), { headers: { 'content-type': 'application/json' } });
    throw new Error('panne');
  } });
  await ski.refresh();
  const amounts = () => ski.view().hills.slice(0, 3).map(({ soon, later }) => [soon, later]);
  assert.deepEqual(amounts(), [[35, 37], [0.5, 84], [36, 84]]);
  now += 4 * HOUR; // trop vieilles : la prévision d'Open-Meteo prend le relais
  assert.deepEqual(amounts()[0], [36, 84]);
});

const area = [[[-71, 47], [-70, 47], [-70, 48], [-71, 48], [-71, 47]]];
const ban = (mes_prev, geometry = { type: 'Polygon', coordinates: area }) => JSON.stringify({ features: [{ properties: { mes_prev }, geometry }] });
test('interdictions : « AUCUNE » n’en est pas une, et une seule liste ne suffit pas', async () => {
  assert.deepEqual(parseBans(ban('AUCUNE - Interdiction de faire des feux à ciel ouvert'), 'open'), []);
  const found = parseBans(ban('Interdiction de faire des feux à ciel ouvert'), 'open');
  assert.deepEqual([bansAt(found, HOME), bansAt(found, [-73, 47.5])], [['open'], []]);
  const tiny = [[[-70.507, 47.44], [-70.503, 47.44], [-70.503, 47.443], [-70.507, 47.443], [-70.507, 47.44]]];
  assert.deepEqual(bansAt(parseBans(ban('Interdiction', { type: 'MultiPolygon', coordinates: [area.map((ring) => ring.map(([x, y]) => [x - 5, y])), tiny] }), 'open'), HOME), ['open']); // une très petite zone compte
  assert.throws(() => parseBans('{"features":[]}', 'open'));
  assert.throws(() => parseBans(ban('Interdiction', { type: 'Point', coordinates: [0, 0] }), 'open'));
  let broken = true;
  const bans = createBans({ log: quiet, clock: () => NOW, fetcher: async (url) => {
    if (broken && url.includes('icaf')) throw new Error('panne');
    return new Response(ban('AUCUNE'), { headers: { 'content-type': 'application/json; subtype=geojson' } });
  } });
  await bans.refresh();
  assert.equal(bans.view(), null);
  broken = false;
  await bans.refresh();
  assert.deepEqual(bans.view(), { at: NOW, bans: [] });
});

const points = (...rows) => JSON.stringify({ features: rows.map(([rep_date, ...coordinates]) => ({ properties: { rep_date }, geometry: { type: 'Point', coordinates } })) });
test('foyers : un feu, un repère ; une liste arrêtée est refusée', () => {
  const oldest = points(['2026-12-24 06:30:00', -90, 31]);
  const fires = parseFires(points(['2026-12-25 06:00:00', -70.5, 48.4], ['2026-12-26 07:00:00', -70.51, 48.41], ['2026-12-26 07:00:00', -69, 48], ['2026-12-20 07:00:00', -72, 48]), oldest, NOW);
  assert.deepEqual(fires.map(({ count }) => count), [2, 1]);
  assert.ok(nearestFire(fires, HOME) > 90 && nearestFire(fires, HOME) < 125);
  assert.deepEqual([parseFires('', oldest, NOW), nearestFire([], HOME)], [[], null]);
  assert.throws(() => parseFires('', '', NOW));
  assert.throws(() => parseFires('', points(['2026-12-10 06:30:00', -90, 31]), NOW));
});

test('fumée : des kilogrammes de la source aux microgrammes de la carte', () => {
  assert.ok(Math.abs(airAt(packAir(SMOKE, tiff(COLS, ROWS, () => 35e-9)), ...HOME) - 35) < 0.1);
  assert.throws(() => packAir(SMOKE, tiff(COLS, ROWS, () => 5)));
});

test('vagues et eau : la terre n’a pas de valeur, et la rive prend celle de ses voisines', () => {
  const half = (value, land) => tiff(ICE.cols, ICE.rows, (i) => (i % ICE.cols < 80 ? land : value));
  const grid = packSea(WAVES, half(1.2, 0));
  const east = (column) => ICE.box[0] + (column + 0.5) / ICE.cols * (ICE.box[2] - ICE.box[0]);
  assert.ok(Math.abs(seaAt(grid, east(120), 48) - 1.2) < 0.001);
  assert.ok(Math.abs(seaAt(grid, east(78), 48) - 1.2) < 0.001);
  assert.equal(seaAt(grid, east(70), 48), null);
  assert.ok(Math.abs(seaAt(packSea(WATER, half(274.15, 0)), east(120), 48) - 1) < 0.01);
  assert.throws(() => packSea(WAVES, half(0, 0)));
});

test('neige à venir : le modèle fin d’abord, puis ce que le modèle mondial ajoute', () => {
  const run = at('2026-12-26T12:00:00Z');
  const plan = planSnow(run, run, NOW + HOUR);
  assert.equal(plan.from, at('2026-12-26T15:00:00Z'));
  const times = snowTimes(plan);
  assert.deepEqual([times[0], times.at(-1)], [at('2026-12-27T00:00:00Z'), run + 240 * HOUR]);
  assert.deepEqual(snowParts(plan, run + 24 * HOUR).map(({ spec, sign }) => [spec, sign]), [[FINE, 1], [FINE, -1]]);
  // Le total d'une heure H vaut H dans les deux modèles : l'ajout doit donner la durée exacte.
  const total = (t) => addSnow(snowParts(plan, t).map((part) => ({ sign: part.sign, values: new Float32Array(COLS * ROWS).fill((part.t - part.run) / HOUR) })))[0];
  assert.deepEqual([total(run + 24 * HOUR), total(run + 120 * HOUR)], [21, 117]);
  assert.equal(snowTimes(planSnow(run, null, NOW)).at(-1), run + FINE.reach);
  assert.equal(planSnow(run, run - 40 * HOUR, NOW).wide, null);
  assert.throws(() => planSnow(run - 30 * HOUR, run, NOW));
  assert.ok(WIDE.reach > FINE.reach);
});

// Lignes réelles d'Hydro-Québec, le 26 décembre 2026. Les codes « N » et « 99 » ne sont pas documentés.
const OUTAGES = [
  [2, '2026-12-24 15:25:39', '2026-12-27 12:15:00', 'P', '[-70.69132986910662, 46.75251819433738]', 'N', '', '', '7710', ''],
  [4, '2026-12-26 09:36:32', '', 'P', '[-70.52, 47.45]', 'L', '1', '11', '2261', ''],
  [35, '2026-12-26 09:50:00', '2026-12-27 00:00:00', 'P', '[-70.45, 47.40]', 'R', '5', '99', '1149', ''],
];
test('pannes : heures du Québec, codes inconnus laissés inconnus', () => {
  assert.equal(parseVersion('"20261226100000"').t, NOW);
  assert.equal(parseVersion('"20260726100000"').t, at('2026-07-26T14:00:00Z'));
  assert.throws(() => parseVersion('"erreur"'));
  const list = parseOutages(JSON.stringify({ pannes: OUTAGES }));
  assert.deepEqual(list.map(({ clients, until, state, cause }) => [clients, until, state, cause]), [
    [2, at('2026-12-27T17:15:00Z'), null, null], [4, null, 'équipe au travail', 'bris d’équipement'], [35, at('2026-12-27T05:00:00Z'), 'équipe en route', null]]);
  const near = outagesNear(list, HOME);
  assert.deepEqual([near.map(({ key }) => key), customers(near)], [[1, 2], 39]);
});
test('pannes : une liste illisible ou vieille ne devient jamais « aucune panne »', async () => {
  assert.throws(() => parseOutages('{}'));
  assert.throws(() => parseOutages(JSON.stringify({ pannes: [['?'], ['?']] })));
  assert.deepEqual(parseOutages('{"pannes":[]}'), []);
  let now = NOW + 300;
  let broken = false;
  const fetcher = async (url) => (broken ? new Response('', { status: 503 }) : Response.json(url === VERSION_URL ? '20261226100000' : { pannes: OUTAGES }));
  const outages = createOutages({ fetcher, log: quiet, clock: () => now });
  assert.equal(outages.view(), null);
  await outages.refresh();
  assert.equal(outages.view().list.length, 3);
  broken = true;
  await outages.refresh();
  assert.equal(outages.view().t, NOW);
  now = NOW + 3700;
  assert.equal(outages.view(), null);
  assert.equal(currentOutages({ t: NOW, list: [] }, now), null);
});

// Lignes réelles de Séismes Canada.
const TREMORS = [
  'ca2026zcza|2026-12-20T12:38:58.000Z|47.7365|-70.111|10.38|MwN|1.51|10 km NNE of La Malbaie, QC/10 km NNE de La Malbaie, QC',
  'ca2026yxtc|2026-12-17T16:43:28.000Z|47.2771|-70.7472|0|MwN|1.38|Quarry blast, 19 km NNE of Saint-Ferréol-les-Neiges, QC/Dynamitage de carrière, 19 km NNE de Saint-Ferréol-les-Neiges, QC',
  'ca2026nbel|2026-07-03T15:12:20.000Z|47.8091|-69.9619|16.18|MwN|2.66|6 km WSW of Saint-Siméon, QC, felt/6 km OSO de Saint-Siméon, QC, ressenti',
  'ca2026gzzz|2026-04-09T16:49:00.000Z|47.508|-70.5643|0|MwN|1.22|Blast, 8 km NW of Baie-Saint-Paul, QC/Dynamitage, 8 km NO de Baie-Saint-Paul, QC',
  'ca2026lqkn|2026-06-15T12:23:10.000Z|48.5321|-71.157|0.5|MwN|2.8|Mining event, Niobec Mine, QC, felt/Événement minier, Mine Niobec, QC, ressenti',
];
test('séismes : les dynamitages sont comptés à part', () => {
  const data = parseQuakes(TREMORS.join('\n'), NOW);
  assert.equal(data.list.length, 4); // Niobec : trop loin et trop vieux
  const { recent, strongest, felt, blasts } = nearHome(data.list, NOW);
  assert.deepEqual([recent.length, strongest.town, felt.town, blasts.map(({ town, km, away }) => [town, km, away])], [1, 'La Malbaie', 'Saint-Siméon', [['Saint-Ferréol-les-Neiges', 19, 26], ['Baie-Saint-Paul', 8, 9]]]);
});
test('séismes : une réponse vide, illisible ou vieille ne devient jamais « aucun séisme »', () => {
  for (const body of ['', '#EventID|Time', '<html></html>']) assert.throws(() => parseQuakes(body, NOW));
  const old = { t: NOW - 13 * 3600, list: [] };
  assert.deepEqual([quakesOld(old, NOW), quakesEnd(old, NOW)], [true, old.t]); // la page dit alors la date d'arrêt
  assert.deepEqual([quakesOld({ t: NOW - 3600 }, NOW), quakesEnd({ t: NOW - 3600 }, NOW)], [false, NOW]);
  assert.equal(currentQuakes({ t: NOW - QUAKES_LONGEST, list: [] }, NOW), null);
});
test('séismes : la copie de secours garde la date du flux et se dit sans dynamitages', async () => {
  const xml = readFileSync(new URL('./fixtures/quakes.xml', import.meta.url), 'utf8');
  const stopped = Date.parse('2026-12-28T03:40:03Z') / 1000;
  let now = stopped + 4 * 86400;
  let headers = { 'content-type': 'text/xml', 'last-modified': 'Mon, 28 Dec 2026 03:40:03 GMT' };
  const feed = createQuakeFeed({ log: quiet, clock: () => now, fetcher: async (url) => { assert.equal(url, FEED_URL); return new Response(xml, { headers }); } });
  assert.equal(feed.view(), null);
  await feed.refresh();
  const data = parseQuakeCopy(JSON.stringify(feed.view()));
  assert.deepEqual([data.t, data.partial, quakesOld(data, now)], [stopped, true, true]);
  const malbaie = data.list.find(({ t }) => t === Date.parse('2026-12-20T12:38:58Z') / 1000);
  assert.deepEqual([malbaie.town, malbaie.km, malbaie.magnitude, malbaie.human], ['La Malbaie', 10, 1.51, null]);
  assert.ok(data.list.every(({ at: [lon] }) => lon > -81)); // le Yukon et l'Alberta restent dehors
  for (const bad of ['', '<html></html>', xml.replaceAll('<latitude>', '<x>')]) assert.throws(() => quakeRows(bad));
  headers = { 'content-type': 'text/xml' }; // sans date, la nouvelle lecture est refusée
  await feed.refresh();
  assert.equal(feed.view().t, stopped);
  now = stopped + QUAKES_LONGEST;
  assert.equal(feed.view(), null);
});
test('pannes : un signal pour tout le Québec, seulement quand il y en a beaucoup', () => {
  assert.deepEqual([0, 9999, 10000, 49999, 50000, 199999, 200000, 1100000].map(provinceTone), [null, null, 'yellow', 'yellow', 'orange', 'orange', 'red', 'red']);
});

test('ce qui est tombé : noms, altitude, valeurs folles écartées, et rien de trop vieux', async () => {
  const good = { name: 'Foret Montmorency Rcs', away: 50.2, end: NOW - 600, snow: { values: [12, 14], left: 22, top: { t: NOW - HOUR, v: 24 } }, water: { values: [22.7, 30], mostly: 'snow' } };
  const body = JSON.stringify({ stations: [good, { name: 'Folle', away: 10, end: NOW, snow: null, water: { values: [9000, 1], mostly: 'snow' } }, { name: 'Vide', away: 5, end: NOW }, null] });
  const list = parseFallen(body);
  assert.deepEqual(list.map(({ name, height }) => [name, height]), [['Forêt Montmorency', 670]]);
  assert.deepEqual(parseFallen(JSON.stringify({ stations: list })), list); // la page relit ce que le serveur a lu
  assert.deepEqual([{ values: [2, 2], left: 2, top: { t: NOW, v: 24 } }, { values: [-5, -5], left: 40, top: { t: NOW, v: 45 } }, { values: [1, null], left: 3, top: null }].map(riseOf), [24, 0, null]);
  assert.throws(() => parseFallen('{}'));
  assert.equal(currentFallen(list, NOW - 600 + FALLEN_LIFE).length, 0);

  let now = NOW;
  let broken = false;
  const fallen = createFallen({ log: quiet, clock: () => now, fetcher: async (url) => { assert.equal(url, FALLEN_URL); return broken ? new Response('', { status: 500 }) : new Response(body, { headers: { 'content-type': 'application/json' } }); } });
  assert.equal(fallen.view(), null);
  await fallen.refresh();
  broken = true;
  await fallen.refresh();
  assert.equal(fallen.view().stations.length, 1); // une panne garde la dernière lecture
  now += FALLEN_LIFE;
  assert.equal(fallen.view(), null);
});
