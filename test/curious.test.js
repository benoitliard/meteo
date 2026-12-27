// Records, neige au sol, aurores, modèles, essence, bornes et foudre. Aucun appel réseau.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { parseGround, parseRecords, recordsUrl, today } from '../public/climate.js';
import { cheapest, energyFeatures, nearestFast, parseEnergy, routeTo } from '../public/energy.js';
import { HOME } from '../public/map.js';
import { nearestFlash, satelliteTimes } from '../public/satellite.js';
import { createAppServer } from '../src/app.js';
import { auroraAt, auroraColors, parseAuroraView } from '../public/aurora.js';
import { createAurora, parseAurora } from '../src/aurora.js';
import { KP_NEEDED, afternoons, chanceOf, createCurious, nightsOf, parseKp, parseTemps, sunAltitude } from '../src/curious.js';
import { createEnergy, parseChargers, parseGas } from '../src/energy.js';

const NOW = Date.parse('2026-12-26T15:00:00Z') / 1000;
const quiet = { error() {} };
const collection = (...rows) => JSON.stringify({ features: rows.map(([at, properties]) => ({ properties, geometry: { type: 'Point', coordinates: at } })) });
const HERE = [-70.5, 47.45];
const TEMPERATURE = collection([[-71.2, 46.8], { RECORD_HIGH_MAX_TEMP: 12, RECORD_HIGH_MAX_TEMP_YR: 1900 }], [HERE, { RECORD_HIGH_MAX_TEMP: 8.9, RECORD_HIGH_MAX_TEMP_YR: 1964, RECORD_LOW_MIN_TEMP: null, MAX_TEMP_RECORD_BEGIN: '1957-01-01' }]);
const SNOW = collection([HERE, { RECORD_SNOWFALL: 58.4, RECORD_SNOWFALL_YR: 1969 }]);
const depth = (at, cm, quality = 100) => [at, { avg_snw_dpth_pst5mts: cm, 'avg_snw_dpth_pst5mts-qa': quality }];
const kps = (value) => JSON.stringify(Array.from({ length: 24 }, (_, i) => ({ time_tag: new Date((NOW + i * 10800) * 1000).toISOString().slice(0, 19), kp: value(i) })));
const NAMES = ['gem_global', 'ecmwf_ifs025', 'gfs_global', 'icon_global'];
const temps = (unit = '°C') => {
  const time = Array.from({ length: 168 }, (_, i) => NOW - 15 * 3600 + i * 3600);
  return JSON.stringify({ hourly: { time, ...Object.fromEntries(NAMES.flatMap((name, k) => [[`temperature_2m_${name}`, time.map(() => k - 5)], [`cloud_cover_${name}`, time.map(() => 40)]])) }, hourly_units: Object.fromEntries(NAMES.map((name) => [`temperature_2m_${name}`, unit])) });
};

test('records : la station la plus proche, et aucune si elles sont loin', () => {
  assert.deepEqual(parseRecords(TEMPERATURE, SNOW), { away: 1, since: 1957, high: { value: 8.9, year: 1964 }, low: null, snow: { value: 58.4, year: 1969 } });
  assert.equal(parseRecords(collection([[-79, 48], { RECORD_HIGH_MAX_TEMP: 1, RECORD_HIGH_MAX_TEMP_YR: 1950 }]), SNOW), null);
  for (const text of ['{}', collection()]) assert.throws(() => parseRecords(text, SNOW));
});

test('records : le jour du Québec, pas celui de Greenwich', () => {
  assert.equal(today(Date.parse('2026-12-27T03:00:00Z') / 1000), '12-26');
  assert.equal(new URL(recordsUrl('temperature', '01-05')).searchParams.get('LOCAL_DAY'), '5');
});

test('neige au sol : une mauvaise mesure est écartée, et le changement demande deux relevés', () => {
  const far = [-70.9, 47.3];
  assert.deepEqual([parseGround(collection(depth(far, 20), depth(HERE, 9, 0)), collection(depth(far, 8)))].map(({ cm, change }) => [cm, change]), [[20, 12]]);
  assert.equal(parseGround(collection(depth(HERE, 5)), collection()).change, null);
  assert.throws(() => parseGround(collection(depth([-79, 48], 5)), collection()));
});

test('aurores : trois nuits, la nuit seulement, et le meilleur moment de chacune', () => {
  assert.ok(Math.abs(sunAltitude(Date.parse('2026-12-26T16:41:00Z') / 1000) - (90 - HOME[1] - 23.36)) < 0.3); // midi solaire
  assert.equal(KP_NEEDED, 4);
  assert.deepEqual([1, 4, 9].map(chanceOf), ['none', 'low', 'high']);
  const nights = nightsOf(parseKp(kps((i) => (i === 3 ? 6 : 2))), NOW);
  assert.deepEqual([nights.length, nights[0].kp], [3, 6]);
  assert.ok(nights.every(({ t }) => sunAltitude(t) < -8));
  for (const text of ['[]', '{}']) assert.throws(() => parseKp(text));
});

test('modèles : cinq après-midis à venir, et une unité imprévue est refusée', () => {
  const { days, models } = afternoons(parseTemps(temps()), NOW);
  assert.ok(days.length === 5 && days[0] >= NOW && days.every((t) => t % 86400 === 18 * 3600));
  assert.deepEqual(models.map(([first]) => first), [-5, -4, -3, -2]);
  assert.throws(() => parseTemps(temps('°F')));
});

test('curieux : une source en panne reste inconnue, et un vieil état aussi', async () => {
  let now = NOW;
  const fetcher = async (url) => {
    if (url.includes('noaa')) throw new Error('panne');
    return new Response(temps(), { headers: { 'content-type': 'application/json' } });
  };
  const curious = createCurious({ fetcher, log: quiet, clock: () => now });
  assert.equal(curious.view(), null);
  await curious.refresh();
  assert.deepEqual([curious.view().nights, curious.view().models.days.length], [null, 5]);
  now += 86400;
  // Les planètes se calculent ici : elles restent connues quand toutes les sources se taisent.
  const { nights, models, tonight } = curious.view();
  assert.deepEqual([nights, models, tonight.clouds, tonight.seen.length + tonight.gone.length + tonight.hidden.length], [null, null, null, 5]);
});

const gasRow = (i, more = {}) => ({ nom_station: 'x@exemple.test', banniere: 'Esso', adresse: `${i} rue A`, longitude: -70.5, latitude: 47.4 + i / 1e4, prix_regulier: 150 - i / 100, prix_super: null, prix_diesel: 1, ...more });
const gasBody = (...rows) => JSON.stringify({ result: { records: [...Array.from({ length: 600 }, (_, i) => gasRow(i)), ...rows] } });
const HEAD = '"Nom de la borne de recharge","Nom du parc","Rue","Ville","Niveau de recharge","Latitude","Longitude","Coût","Puissance (kW)"';
const plug = (i, level, power) => `"C-${i}","BRCC - Aréna ""${i}""","9, rue Forget",Québec,"${level}",${(47 + i / 1e3).toFixed(3)},-70.5,3,${power}`;
const CSV = [HEAD, ...Array.from({ length: 1000 }, (_, i) => plug(i % 500, 'Niveau 2', 7.2)), plug(3, 'BRCC', 180), ''].join('\n');

test('essence : prix absurdes, stations lointaines et listes courtes refusés, jamais de courriel', () => {
  const gas = parseGas(gasBody(gasRow(0, { latitude: null }), gasRow(0, { prix_regulier: 0 }), gasRow(0, { longitude: -79 })));
  assert.equal(gas.length, 600);
  assert.deepEqual(gas[0], [-70.5, 47.4, 'Esso', '0 rue A', 150, null, null]);
  assert.ok(!JSON.stringify(gas).includes('@'));
  assert.throws(() => parseGas(JSON.stringify({ result: { records: [gasRow(1)] } })));
  const known = parseEnergy(JSON.stringify({ date: '2026-12-26', gas, sites: null }));
  assert.equal(cheapest(known.gas, HOME)[0].address, '599 rue A');
  assert.equal(energyFeatures(known, String).features.length, 600);
  assert.throws(() => parseEnergy('{}'));
});

test('bornes : réunies par lieu, guillemets et virgules compris', () => {
  const sites = parseChargers(CSV);
  assert.equal(sites.length, 500);
  assert.deepEqual(sites[3], [-70.5, 47.003, 'Aréna "3"', '9, rue Forget, Québec', 1, 2, 180]);
  assert.equal(nearestFast(parseEnergy(JSON.stringify({ sites })).sites, HOME).power, 180);
  assert.throws(() => parseChargers('a,b\n1,2'));
});

test('essence : les prix de la veille servent le matin, un vieux prix disparaît, et le serveur les rend', async () => {
  let now = NOW;
  const energy = createEnergy({ log: quiet, clock: () => now, fetcher: async (url) => {
    if (url.includes('lecircuit')) return new Response(CSV, { headers: { 'content-type': 'application/csv' } });
    return new Response(url.includes('2026-12-25') ? gasBody() : '{"result":{"records":[]}}', { headers: { 'content-type': 'application/json;charset=utf-8' } });
  } });
  await energy.refresh();
  assert.equal(energy.view().date, '2026-12-25');
  const server = createAppServer({ demo: false }, null, quiet, null, null, null, null, null, null, null, null, energy).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const at = `http://127.0.0.1:${server.address().port}/api`;
  assert.equal((await (await fetch(`${at}/energy`)).json()).gas.length, 600);
  assert.equal((await fetch(`${at}/curious`)).status, 404);
  server.close();
  now += 4 * 86400;
  assert.deepEqual([energy.view().gas, energy.view().sites.length], [null, 500]);
});

test('foudre : distance de l’éclair le plus proche, et six images au plus', () => {
  const pixels = new Uint8ClampedArray(100 * 100 * 4);
  assert.equal(nearestFlash(pixels, 100, 100), null);
  pixels[(50 * 100 + 60) * 4 + 3] = 255; // dix cases à l'est du centre
  assert.ok(Math.abs(nearestFlash(pixels, 100, 100) - 108) < 8);
  const latest = Math.floor(NOW / 1800) * 1800 + 600;
  assert.deepEqual([satelliteTimes(latest, latest + 600).at(-1), satelliteTimes(latest, latest).length], [latest, 6]);
});

test('itinéraire : Plans chez Apple, Google Maps ailleurs, latitude en premier', () => {
  assert.equal(routeTo([-70.5, 47.44], 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)'), 'https://maps.apple.com/?daddr=47.44000,-70.50000');
  assert.equal(routeTo([-70.5, 47.44], 'Mozilla/5.0 (Linux; Android 15)'), 'https://www.google.com/maps/dir/?api=1&destination=47.44000%2C-70.50000');
});

test('carte des aurores : chaque degré à sa place, et rien d’inventé', async () => {
  const world = (skip) => JSON.stringify({ 'Forecast Time': '2026-12-27T14:34:00Z', coordinates: Array.from({ length: 360 * 181 }, (_, i) => [Math.floor(i / 181), i % 181 - 90, i % 181 - 90 === 50 && Math.floor(i / 181) === 290 ? 40 : 0]).filter(([lon]) => lon !== skip) });
  const { t, grid } = parseAuroraView(JSON.stringify(parseAurora(world())));
  assert.equal(auroraAt(grid, -70, 50), 40);
  assert.equal(auroraAt(grid, -70.5, 50), 20);
  assert.equal(auroraAt(grid, ...HOME), 0);
  assert.equal(auroraColors(grid, 4, 4).length, 64);
  assert.throws(() => parseAurora(world(290)));
  assert.throws(() => parseAurora('{}'));
  let now = t;
  const aurora = createAurora({ clock: () => now, log: { error() {} }, fetcher: async () => new Response(world(), { headers: { 'content-type': 'application/json' } }) });
  assert.equal(aurora.view(), null);
  assert.ok(await aurora.refresh());
  assert.equal(aurora.view().t, t);
  now += 3600; // trop vieille : inconnue, et non zéro
  assert.equal(aurora.view(), null);
});
