// Aucun appel réseau : `fetch` rejoue la page enregistrée de la Ville. Lancer avec `npm test`, qui compile d'abord le Worker.
import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { amountUrl, outlookUrl } from '../../public/amounts.js';
import { NEXT_TIMES_URL, TIMES_URL, nextUrl, radarUrl } from '../../public/ec.js';
import { WIND_TIMES_URL, windUrl } from '../../public/wind.js';
import worker, { geometUrl, parseStations } from '../dist/index.js';

// Existe dans Workers, pas dans Node.
crypto.subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));

const HTML = readFileSync(join(import.meta.dirname, '../../test/fixtures/stations.html'), 'utf8');
const page = (html = HTML) => new Response(html, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
const jpeg = (...bytes) => new Response(Buffer.from([0xff, 0xd8, 0xff, ...bytes]), { headers: { 'content-type': 'image/jpeg' } });

let env;
let city;
beforeEach(() => {
  const values = new Map();
  env = {
    HYDRO_KV: {
      values,
      put: async (key, value, { metadata = null } = {}) => { values.set(key, { value, metadata }); },
      get: async (key) => (values.has(key) ? JSON.parse(values.get(key).value) : null),
      getWithMetadata: async (key) => {
        const entry = values.get(key);
        return { value: entry ? new Blob([entry.value]).stream() : null, metadata: entry?.metadata ?? null };
      },
    },
  };
  city = { calls: 0, page, camera: (id) => jpeg(id) };
  globalThis.fetch = async (url) => {
    city.calls++;
    assert.equal(new URL(url).origin, 'https://www.baiesaintpaul.com');
    return url.includes('/snapshot/') ? city.camera(Number(url.split('/').at(-1))) : city.page();
  };
  console.error = () => {};
  console.warn = () => {};
});
const get = (path, init) => worker.fetch(new Request(`https://hydro.test${path}`, init), env);

test('extrait les six stations', () => {
  const stations = parseStations(HTML);
  assert.deepEqual(stations.map((s) => [s.id, s.name, s.waterLevel.current, s.waterLevel.reference, s.camera?.name ?? null]), [
    ['bras-nord-ouest-centre-ville', 'Rivière Bras-Nord-Ouest – Centre-ville', 6.58, null, 'Caméra - Rivière Bras-Nord-Ouest - Caserne'],
    ['riviere-bno-saint-placide', 'Rivière Bras Nord-Ouest – Saint-Placide', 1.28, 'Relatif', 'Caméra - Rivière Bras-Nord-Ouest - Léo Cauchon 2'],
    ['riviere-du-gouffre-nord', 'Rivière du Gouffre – Nord', 26.44, 'CGVD28', null],
    ['riviere-du-gouffre-pont-362', 'Rivière du Gouffre – Centre-ville', 1.88, 'CGVD28', 'Caméra - Pont leclerc'],
    ['riviere-des-mares-pont-138', 'Rivière des Mares - Pont 138', 25.04, 'CGVD28', null],
    ['fleuve-saint-laurent-embouchure-riviere-du-gouffre', 'Fleuve Saint-Laurent – Embouchure Rivière du Gouffre', 2.88, 'Cap-aux-Corbeaux 03060', 'Caméra - Quai'],
  ]);
  const [center, , , gouffre, , fleuve] = stations;
  assert.deepEqual([center.waterLevel.status, center.waterLevel.updatedAt], ['Niveau normal', '2026-12-24T09:47:00.000Z']);
  assert.deepEqual(center.thresholds, { veilleActive: 7.5, surveillanceAccrue: 8, mobilisation: 9, debordement: 10.3 });
  assert.deepEqual([gouffre.thresholds.debordement, gouffre.thresholds.ouvragesSollicites], [null, 5.5]);
  assert.deepEqual(fleuve.thresholds, {
    veilleActive: null, surveillanceAccrue: null, mobilisation: null, debordement: null,
    niveauMoyen: 3.49, pleineMerMoyenne: 5.1, pleineMerSuperieure: 6.51, debordementCotier: 7.14,
  });
  assert.equal(center.location, 'Sur le pont de la rivière, à l’intersection de la rue St‑Jean‑Baptiste');
  assert.equal(fleuve.location, null);
});

test('signale une caméra hors service, avec ou sans galerie', () => {
  const mention = '<p>Temporairement&nbsp;hors service</p>';
  const [withGallery] = parseStations(HTML.replace('Image relev&eacute;e toutes les 15 minutes.', mention));
  assert.deepEqual(withGallery.camera, { id: 3, name: 'Caméra - Rivière Bras-Nord-Ouest - Caserne', status: 'offline', imageUrl: null });
  const nord = parseStations(HTML.replace(/(data-rubric="riviere-du-gouffre-nord")/, `$1>${mention}<button `))[2];
  assert.deepEqual(nord.camera, { id: null, name: 'Caméra', status: 'offline', imageUrl: null });
});

test('extrait au premier appel, puis sert le KV sans relire la Ville', async () => {
  const response = await get('/');
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const data = await response.json();
  assert.equal(data.stations.length, 6);
  assert.equal(data.stations[0].camera.imageUrl, 'https://hydro.test/camera/3');
  assert.deepEqual([...env.HYDRO_KV.values.keys()].sort(), ['camera:1', 'camera:2', 'camera:3', 'camera:7', 'latest_hydro_data']);
  const { calls } = city;
  assert.deepEqual(await (await get('/')).json(), data);
  assert.equal(city.calls, calls);

  const image = await get('/camera/3');
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.ok(Date.parse(image.headers.get('x-fetched-at')));
  assert.deepEqual([...await image.bytes()], [0xff, 0xd8, 0xff, 3]);
});

test('une panne de la Ville garde les dernières données valides', async () => {
  await get('/refresh');
  const before = new Map(env.HYDRO_KV.values);
  city.camera = () => new Response('<html>', { headers: { 'content-type': 'image/jpeg' } });
  for (const failure of [
    () => { throw new Error('délai dépassé'); },
    () => new Response('', { status: 503 }),
    () => Response.redirect('https://www.baiesaintpaul.com/ailleurs'),
    () => page('<html>La page a changé</html>'),
    () => page('x'.repeat(1_000_001)),
    () => page(HTML.replaceAll('Dernière mise à jour', '').replaceAll(' 2026 ', ' ')),
  ]) {
    city.page = failure;
    assert.equal((await get('/refresh')).status, 502);
    await assert.rejects(worker.scheduled({}, env));
    assert.deepEqual(env.HYDRO_KV.values, before);
    assert.equal((await get('/')).status, 200);
  }
});

test("une caméra en panne ne bloque ni les niveaux ni les autres images", async () => {
  await get('/refresh');
  city.camera = (id) => (id === 2 ? new Response('', { status: 500 }) : jpeg(id, 9));
  assert.equal((await get('/refresh')).status, 200);
  assert.deepEqual([...env.HYDRO_KV.values.get('camera:2').value], [0xff, 0xd8, 0xff, 2]);
  assert.deepEqual([...env.HYDRO_KV.values.get('camera:1').value], [0xff, 0xd8, 0xff, 1, 9]);
});

test('refuse les autres adresses et protège /refresh si un secret existe', async () => {
  assert.equal((await get('/camera/4')).status, 404);
  assert.equal((await get('/camera/1')).status, 404); // pas encore d'image
  assert.equal((await get('/', { method: 'POST' })).status, 405);
  env.REFRESH_TOKEN = 'secret';
  assert.equal((await get('/refresh')).status, 401);
  assert.equal((await get('/refresh', { headers: { authorization: 'Bearer autre' } })).status, 401);
  assert.equal(city.calls, 0);
  assert.equal((await get('/refresh', { headers: { authorization: 'Bearer secret' } })).status, 200);
});

test('relaie la page des stations météo de la Ville', async () => {
  const asked = [];
  globalThis.fetch = async (url, init) => { asked.push([url, init.cf.cacheTtlByStatus['200-299']]); return page('<p>quai</p>'); };
  const response = await get('/stations-meteo');
  assert.equal(await response.text(), '<p>quai</p>');
  assert.match(response.headers.get('content-type'), /^text\/html/);
  assert.deepEqual(asked, [['https://www.baiesaintpaul.com/securite/surveillance-hydrometeo/stations-meteorologiques', 120]]);
});

test('relaie l’état des sites de la Ville, avec dix minutes de cache', async () => {
  const asked = [];
  globalThis.fetch = async (url, init) => { asked.push([url, init.cf.cacheTtlByStatus['200-299']]); return page('<p>sentiers</p>'); };
  assert.equal(await (await get('/etats-des-sites')).text(), '<p>sentiers</p>');
  assert.deepEqual(asked, [['https://www.baiesaintpaul.com/loisirs-culture-et-vie-collective/installations-recreatives-et-plein-air/etats-des-sites', 600]]);
});

test('le pont vers GeoMet accepte les demandes de l’app, et rien d’autre', async () => {
  const t = Date.parse('2026-12-28T12:00:00Z') / 1000;
  const urls = [TIMES_URL, radarUrl(t, '-8039137,5824191,-7659137,6204191'), NEXT_TIMES_URL, nextUrl(t - 360, t, '-8039137,5824191,-7659137,6204191'), outlookUrl(`chance ${t}`),
    ...['rain', 'snow', 'freezing'].map((kind) => amountUrl(`${kind} ${t}`, t - 86400)),
    WIND_TIMES_URL, ...['Speed', 'Dir'].map((kind) => windUrl(kind, t - 21600, t))];
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return new Response('ok', { headers: { 'content-type': 'image/png' } }); };
  for (const url of urls) {
    const response = await get(url.replace('https://geo.weather.gc.ca', ''));
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.deepEqual([...new URL(asked.at(-1)).searchParams], [...new URL(url).searchParams]);
    assert.equal(new URL(asked.at(-1)).origin, 'https://geo.weather.gc.ca');
  }
  const base = new URL(urls[1]).search;
  const grid = new URL(windUrl('Dir', t, t)).search;
  for (const bad of ['', '?request=GetCapabilities', `${base}&layers=Autre`, `${base}&url=https://exemple.test`, base.replace('width=700', 'width=9000'),
    base.replace('Radar_1km_SfcPrecipType', 'Autre'), `${base}&constructor=1`,
    `${grid}&url=https://exemple.test`, grid.replace('size=x(172)', 'size=x(9000)'), grid.replace('WindDir', 'WindGust'), grid.replace('time=', 'time=x')]) {
    assert.equal(geometUrl(new URLSearchParams(bad)), null, bad);
    assert.equal((await get(`/geomet${bad}`)).status, 400, bad);
  }
  assert.equal(asked.length, urls.length);
  globalThis.fetch = async () => new Response('', { status: 503 });
  for (const path of ['/bulletin', '/avis']) assert.equal((await get(path)).status, 502, path);
  globalThis.fetch = async (url) => { asked.push(url); return new Response('{}', { headers: { 'content-type': 'application/geo+json' } }); };
  assert.equal((await get('/avis')).status, 200);
  assert.match(asked.at(-1), /^https:\/\/api\.weather\.gc\.ca\/collections\/weather-alerts\//);
});

test('glaces : relaie la liste et un bulletin, rien d’autre du site', async () => {
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return new Response('ok', { headers: { 'content-type': 'text/plain; charset=ISO-8859-1' } }); };
  const name = '20261225130425_SRCN01CWIS_0014376930.txt';
  assert.equal((await get('/glaces/')).status, 200);
  assert.equal((await get(`/glaces/${name}`)).headers.get('content-type'), 'text/plain; charset=ISO-8859-1');
  for (const path of ['/glaces', '/glaces/autre.txt', `/glaces/${name}/x`]) assert.equal((await get(path)).status, 404, path);
  assert.deepEqual(asked, ['https://ice-glaces.ec.gc.ca/prods/SRCN01CWIS/', `https://ice-glaces.ec.gc.ca/prods/SRCN01CWIS/${name}`]);
});
