// Aucun appel réseau : réponses du ministère des Transports, réduites, lues le 25 décembre 2026.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { isGood, parseRoads, poorSight, roadFeatures, roadsNow, surfaceOf } from '../public/roads.js';
import { createAppServer } from '../src/app.js';
import { createRoads, inZone, parseLayer, roadsUrl } from '../src/roads.js';

const at = (iso) => Date.parse(iso) / 1000;
const NOW = at('2026-12-25T11:50:00Z');
const NEAR = [[-70.56, 47.4], [-70.52, 47.43]];
const SOUTH = [[-70.27, 47.21], [-70.35, 47.13]];
const collection = (...features) => JSON.stringify({ type: 'FeatureCollection', features: features.map(([properties, coordinates]) => ({
  type: 'Feature', properties, geometry: { type: typeof coordinates[0] === 'number' ? 'Point' : 'LineString', coordinates } })) });
const segment = (more = {}) => ({ NumeroSegment: 2161, NumeroRoute: 138, NomRegion: 'Québec (Capitale-Nationale)', LocalisationDebutFR: 'Petite-Rivière-Saint-François', LocalisationFinFR: 'Baie-Saint-Paul',
  CodeEtatChaussee: 'Dm', DescriptionEtatChausseeFR: 'Dégagée et mouillée', DescriptionEtatChausseeEN: 'Bare and Wet', CodeVisibilite: 'B', DescriptionVisibiliteFR: 'Bonne', DescriptionVisibiliteEN: 'Good',
  IndicateurPresenceLamesNeige: 'N', EnVigueurDepuis: '2026-12-25T04:17:53', ...more });
const ANSWERS = {
  conditions_routieres: collection([segment(), NEAR], [segment({ NumeroSegment: 6691, NomRegion: 'Chaudière-Appalaches' }), SOUTH]),
  infos_cameras: collection([{ IDEcamera: '3996', DescriptionLocalisationFr: 'Route 138 à la hauteur de Baie-Saint-Paul', DescriptionLocalisationEn: 'Route 138 at Baie-Saint-Paul' }, NEAR[0]],
    [{ IDEcamera: '4124', DescriptionLocalisationFr: 'Route 204' }, [-70.10155, 47.18426]], [{ IDEcamera: '1"><script>', DescriptionLocalisationFr: 'x' }, NEAR[0]]),
  chantiers_mtmdet: collection([{ identifiant: '175682', routeAutoroute: '138', debut: '2026/12/28 08:00:00', fin: '2026/12/28 13:00:00', descriptionFrancais: 'Services publics \nCirculation en alternance' }, NEAR]),
  evenements: collection([{ identifiant: 1, entrave: 'Fermeture', numeroRoute: '138', localisation: 'Tunnel<br/><br/>Hauteur <b>libre</b>', cause: 'Inondation', enVigueurDepuis: '2026-12-25T01:41:00' }, NEAR],
    [{ identifiant: 2, entrave: 'Fermeture de 1 voie sur 2', localisation: 'Pont' }, NEAR]),
};
const answer = (url) => new Response(ANSWERS[/ms%3A(\w+)/.exec(url)[1]], { headers: { 'content-type': 'application/geo+json' } });
const quiet = { error() {} };
const read = async (clock = () => NOW) => { const roads = createRoads({ fetcher: async (url) => answer(url), log: quiet, clock }); await roads.refresh(); return roads; };

test('zone : la rive nord et l’île aux Coudres, sans la rive sud ni Tadoussac', () => {
  for (const point of [[-70.505, 47.441], [-70.153, 47.654], [-70.4, 47.4], [-69.72, 48.108], [-70.89, 47.045]]) assert.ok(inZone(point), String(point));
  for (const point of [[-70.35, 47.13], [-69.87, 47.56], [-69.533, 47.831], [-69.71, 48.153], [-71.2, 46.8]]) assert.ok(!inZone(point), String(point));
  assert.match(roadsUrl('evenements'), /^https:\/\/ws\.mapserver\.transports\.gouv\.qc\.ca\/swtq\?.*bbox=46\.98/);
});

test('lit chaque couche, garde Charlevoix, et comprend l’heure du Québec', async () => {
  const { segments, cameras, works, events } = (await read()).view();
  assert.deepEqual(segments.items.map(({ id }) => id), ['2161']);
  assert.equal(segments.items[0].since, at('2026-12-25T09:17:00Z'));
  assert.deepEqual(cameras.items.map(({ id }) => id), ['3996']); // un identifiant étrange n'entre jamais dans un lien
  assert.deepEqual([works.items[0].from, works.items[0].text.en], [at('2026-12-28T13:00:00Z'), 'Services publics\nCirculation en alternance']);
  assert.equal(events.items[0].text, 'Fermeture\nTunnel\nHauteur libre\nInondation');
  assert.deepEqual(events.items.map(({ closed }) => closed), [true, false]); // une voie fermée n'est pas une route fermée
  assert.throws(() => parseLayer('segments', '{"error":"panne"}'));
  assert.deepEqual(parseLayer('segments', collection()), []); // en été, rien n'est publié
});

test('une couche en panne ne touche pas les autres, et un vieil état devient inconnu', async () => {
  let now = NOW;
  let down = false;
  const roads = createRoads({ log: quiet, clock: () => now, fetcher: async (url) => { if (down && url.includes('conditions')) throw new Error('panne'); return answer(url); } });
  assert.equal(roads.view(), null);
  await roads.refresh();
  down = true;
  now += 3600;
  await roads.refresh();
  assert.deepEqual([roads.view().segments.at, roads.view().works.at], [NOW, now]);
  now += 3600;
  assert.deepEqual(roads.view().segments, { at: null, items: [] });
  now += 86400;
  assert.equal(roads.view().cameras.items.length, 1);
});

test('ne dit jamais qu’une route est dégagée sans le savoir', () => {
  const road = (surface, sight, drifts = false) => ({ surface: { code: surface }, sight: { code: sight }, drifts });
  assert.deepEqual(['Ds', 'Dm', 'PE', 'PG', 'PCND', 'E', 'G', 'CND', 'XX', ''].map((code) => surfaceOf(road(code))),
    ['clear', 'clear', 'partly', 'partly', 'partly', 'covered', 'covered', 'covered', 'unknown', 'unknown']);
  assert.ok(isGood(road('Dm', 'B')));
  for (const bad of [road('Dm', 'R'), road('Dm', ''), road('XX', 'B'), road('Ds', 'B', true), {}]) assert.ok(!isGood(bad));
  assert.deepEqual(['B', 'R', 'N', ''].map((code) => poorSight(road('Dm', code))), [false, true, true, false]);
});

test('l’app : routes fermées sur la carte, travaux finis retirés, vieille copie inconnue', async () => {
  const data = parseRoads(JSON.stringify((await read()).view()));
  const view = roadsNow(data, NOW);
  assert.deepEqual(roadFeatures(view).features.map(({ properties }) => properties.kind), ['road', 'closed', 'closed', 'camera', 'note', 'note', 'note'].filter((kind, i) => i !== 2));
  const late = { ...data, works: { ...data.works, at: at('2026-12-28T19:00:00Z') } };
  assert.deepEqual(roadsNow(late, at('2026-12-28T19:00:00Z')).works, []);
  const old = roadsNow(data, NOW + 3 * 3600);
  assert.deepEqual([old.segments, old.works, old.events, old.cameras.length], [null, null, null, 1]);
  assert.deepEqual(roadsNow(null, NOW), { segments: null, cameras: [], works: null, events: null });
  for (const text of ['{}', 'null', '[]', '{"segments":{}}']) assert.throws(() => parseRoads(text), text);
});

test('API : 404 sans copie, puis les quatre couches', async () => {
  const roads = createRoads({ fetcher: async (url) => answer(url), log: quiet, clock: () => NOW });
  const app = createAppServer({}, {}, quiet, null, null, null, roads).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const url = `http://127.0.0.1:${app.address().port}/api/roads`;
  try {
    assert.equal((await fetch(url)).status, 404);
    await roads.refresh();
    assert.deepEqual(Object.keys(await (await fetch(url)).json()), ['segments', 'cameras', 'works', 'events']);
  } finally { app.close(); }
});
