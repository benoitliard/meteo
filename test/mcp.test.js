// Serveur MCP, essayé avec le client officiel. Aucun appel réseau vers l'extérieur.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { parseCity } from '../public/ec.js';
import { createAlerts } from '../src/alerts.js';
import { createAppServer } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/db.js';
import { createMcp } from '../src/mcp.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const NOW = Date.parse('2026-12-24T13:20:00Z') / 1000;
const QUIET = { error() {} };
const servers = [];
after(() => servers.forEach((server) => { server.close(); server.closeAllConnections(); }));

const threshold = (label, value) => ({ label, value, color: 'green', alert: true });
const riverStation = (fields) => ({ river: 'R', place: 'Pont', min: 0, max: 5, notes: [], daily: [], thresholds: [threshold('Veille', 2), threshold('Mobilisation', 3)], ...fields });

function fill() {
  const store = openStore(':memory:');
  const reading = { sensor: '00000822', type: 'Atlas', temp_c: 1.56, humidity: 69, dewpoint_c: -3.5, feels_c: -1.6, wind_kmh: 8, gust_kmh: 11, wind_dir: 168, pressure_hpa: 1013.5, rain_day_mm: 0, uv: 0, lux: 100, strikes: 0, battery: 'normal', rssi: 4 };
  store.saveMany([-7200, -3600, -300].map((ago) => ({ ...reading, ts: NOW + ago })));
  store.saveRivers([riverStation({ id: 'a', title: 'Haute', level: 2.5, ts: NOW - 600 }), riverStation({ id: 'b', title: 'Muette', level: null, ts: null })]);
  store.sourceResult('levels', NOW - 60, null);
  store.saveTide('wharf-air', { temp: 2, feels: -1, low: 0, high: 2, wind: 10, from: 247, humidity: 67, since: NOW - 300 });
  store.sourceResult('wharf-air', NOW - 120, null);
  return store;
}

const line = { route: '138', from: { fr: 'A' }, to: { fr: 'B' }, surface: { fr: 'Enneigée' }, sight: { fr: 'Réduite' }, drifts: true, since: NOW, lines: [[[1, 2]]] };
const layers = { segments: { at: NOW, items: [line, { ...line, route: '362' }] }, works: { at: NOW, items: [] }, events: { at: null, items: [] }, cameras: { at: NOW, items: [] } };
const full = {
  forecast: { city: () => { const city = parseCity(fixture('ec-city.json')); return { ...city, hours: city.hours.filter(({ t }) => t > NOW) }; }, amounts: () => null },
  roads: { view: () => layers }, air: { view: () => ({ hours: [[NOW, 2], [NOW + 3600, 5]] }) },
  alerts: { view: () => ({ at: NOW, alerts: [{ name: 'Avertissement de pluie', text: 'Texte officiel.', colorName: 'jaune', area: 'Charlevoix', issued: NOW, expires: null }] }) },
};

async function serve(parts = full, store = fill()) {
  const config = loadConfig({});
  const mcp = createMcp({ config, store, log: QUIET, clock: () => NOW, ...parts });
  const server = createAppServer(config, store, QUIET, null, null, null, null, null, null, mcp).listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}/mcp`;
}
async function connect(url, options) {
  const client = new Client({ name: 'essai', version: '1' }, options);
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  return client;
}
const call = async (client, name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);

test('les deux versions du protocole lisent les mêmes outils, tous en lecture seule', async () => {
  const url = await serve();
  for (const mode of ['legacy', 'auto']) {
    const client = await connect(url, { versionNegotiation: { mode } });
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name), ['meteo_actuelle', 'previsions', 'avis_officiels', 'rivieres', 'fleuve', 'routes', 'essence', 'curiosites', 'ski', 'feux', 'historique'], mode);
    assert.ok(tools.every(({ annotations, description }) => annotations.readOnlyHint && description));
    assert.match(client.getInstructions(), /pas un service d'alerte/);
    for (const { name } of tools) assert.ok(await call(client, name), name);
    await client.close();
  }
});

test('météo, prévisions et avis : valeurs, heures du Québec et âge', async () => {
  const client = await connect(await serve());
  const now = await call(client, 'meteo_actuelle');
  assert.deepEqual([now.station_du_centre.temperature_c, now.station_du_centre.mesure_a, now.station_du_centre.il_y_a_min, now.station_du_centre.vent_de], [1.6, '2026-12-24 08:15', 5, 'SSE']);
  assert.deepEqual([now.quai.temperature_c, now.quai.vent_de], [2, 'OSO']);
  assert.equal(now.montagne['Lac Double'].etat, 'inconnu');
  assert.doesNotMatch(JSON.stringify(now), /00000822/); // le numéro de la station ne sert à personne

  const next = await call(client, 'previsions');
  assert.equal(next.previsions.publie_a, '2026-12-24 05:00');
  assert.match(next.previsions.jours[0].jour.texte_officiel, /20 à 30 mm/);
  assert.match(next.previsions.jours[0].quantites.join(), /pluie : \d+ mm \(bulletin officiel\)/);
  assert.match(next.previsions.jours.at(-1).quantites.join(), /inconnu/); // sans modèle : jamais zéro
  assert.deepEqual([next.qualite_de_l_air.cote_max_12_h, next.qualite_de_l_air.risque_max], [5, 'modéré']);

  const alerts = await call(client, 'avis_officiels');
  assert.deepEqual([alerts.nombre, alerts.avis[0].texte_officiel], [1, 'Texte officiel.']);
  await client.close();
});

test('rivières, routes et relevé', async () => {
  const client = await connect(await serve());
  const [high, silent] = (await call(client, 'rivieres')).stations;
  assert.deepEqual([high.seuil_atteint, high.prochain_seuil], ['Veille', { nom: 'Mobilisation', niveau_m: 3, reste_m: 0.5 }]);
  assert.equal(silent.etat, 'inconnu');
  const roads = await call(client, 'routes', { route: '138' });
  assert.deepEqual(roads.etat.map(({ route, chaussee }) => [route, chaussee]), [['138', 'Enneigée']]);
  assert.deepEqual(roads.travaux, []);
  assert.equal(roads.avertissements.etat, 'inconnu'); // couche non lue : ce n'est pas « aucun »
  assert.equal((await call(client, 'historique')).mesures.length, 3);
  assert.equal((await call(client, 'historique')).tombe_autour.etat, 'inconnu'); // aucune lecture : ce n'est pas « rien n'est tombé »
  assert.equal((await client.callTool({ name: 'historique', arguments: { heures: 5 } })).isError, true);
  assert.equal((await client.callTool({ name: 'routes', arguments: { route: "138' OR 1" } })).isError, true);
  await client.close();
});

test('relevé : la neige vient des stations autour, avec leur distance et leur altitude', async () => {
  const stations = [{ name: 'Charlevoix', height: 720, away: 20.4, end: NOW - 600, snow: { values: [2, 2], left: 2, top: { t: NOW - 6 * 3600, v: 24 } }, water: { values: [35.8, 40.1], mostly: 'snow' } }];
  const client = await connect(await serve({ fallen: { view: () => ({ stations }) } }));
  const { pluviometre, tombe_autour: { stations: [one], note } } = await call(client, 'historique');
  assert.match(pluviometre, /ne mesure pas la neige/);
  assert.match(note, /Aucune de ces stations n’est à Baie-Saint-Paul/);
  assert.deepEqual([one.nom, one.distance_km, one.altitude_m, one.neige_au_sol.changement_24_h_cm, one.neige_au_sol.hausse_maximale_48_h_cm, one.neige_au_sol.plus_haut_en_48_h.cm], ['Charlevoix', 20, 720, 2, 24, 24]);
  assert.deepEqual(one.eau_tombee, { sur_24_h_mm: 35.8, sur_48_h_mm: 40.1, surtout: 'neige' });
  await client.close();
});

test('sans donnée, chaque outil dit « inconnu » et n’invente rien', async () => {
  const client = await connect(await serve({}, openStore(':memory:')));
  assert.equal((await call(client, 'meteo_actuelle')).station_du_centre.etat, 'inconnu');
  assert.equal((await call(client, 'previsions')).previsions.etat, 'inconnu');
  const alerts = await call(client, 'avis_officiels');
  assert.equal(alerts.avis.etat, 'inconnu');
  assert.equal('nombre' in alerts, false);
  assert.equal((await call(client, 'routes')).etat.etat, 'inconnu');
  assert.equal((await call(client, 'fleuve')).glaces.etat, 'inconnu');
  assert.equal((await call(client, 'rivieres')).stations.etat, 'inconnu');
  assert.deepEqual((await call(client, 'historique')).mesures, []);
  await client.close();
});

test('refuse les demandes trop grosses, les autres méthodes et les connexions gardées ouvertes', async () => {
  const url = await serve();
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  assert.equal((await fetch(url, { method: 'POST', headers, body: 'x'.repeat(70_000) })).status, 413);
  assert.equal((await fetch(url, { method: 'PUT', headers, body: '{}' })).status, 405);
  assert.equal((await fetch(url, { headers: { accept: 'text/event-stream' } })).status, 405);
  assert.equal((await fetch(url, { method: 'POST', headers, body: 'abc' })).status, 400);
  const client = await connect(url, { versionNegotiation: { mode: 'auto' } });
  await assert.rejects(client.listen({ toolsListChanged: true }));
  await client.close();
});

test('avis : une lecture en panne devient inconnue après 15 minutes', async () => {
  let now = NOW;
  let works = true;
  const asked = [];
  const alerts = createAlerts({ worker: 'https://worker.test', log: QUIET, clock: () => now, fetcher: async (url) => {
    asked.push(url);
    return works ? new Response('{"features":[]}', { headers: { 'content-type': 'application/geo+json' } }) : new Response('', { status: 502 });
  } });
  assert.equal(alerts.view(), null);
  await alerts.refresh();
  assert.deepEqual([asked[0], alerts.view()], ['https://worker.test/avis', { at: NOW, alerts: [] }]);
  works = false;
  now += 600;
  await alerts.refresh();
  assert.deepEqual(alerts.view().alerts, []);
  now += 600;
  assert.equal(alerts.view(), null);
});

test('ski de fond : un centre inconnu le dit, et un message garde sa date', async () => {
  const nordic = { 'Mont Grand-Fonds': { kind: 'dated', stated: NOW - 3600, read: NOW, runs: { open: 14, total: 15, groomed: 14 }, traced: null, doubt: false, notes: [] },
    'Centre éducatif Saint-Aubin': { kind: null, stated: null, read: NOW, runs: null, traced: null, doubt: false, notes: ['Fermé – Glacé'] } };
  const client = await connect(await serve({ ...full, ski: { view: () => ({ now: NOW, hour: NOW, weather: false, nordic, hills: Array.from({ length: 10 }, () => ({ runs: null })) }) } }));
  const { ski_de_fond: centres } = await call(client, 'ski');
  const find = (name) => centres.find(({ nom }) => nom === name).conditions;
  assert.deepEqual([find('Mont Grand-Fonds').pistes, find('Mont Grand-Fonds').conditions_evaluees_a], [{ ouvertes: 14, total: 15, damees: 14 }, '2026-12-24 07:20']);
  assert.deepEqual([find('Centre éducatif Saint-Aubin').messages_du_centre, find('Centre éducatif Saint-Aubin').date.etat, find('Parc du Mont-Sainte-Anne').etat], [['Fermé – Glacé'], 'inconnu', 'inconnu']);
  const down = await call(await connect(await serve()), 'ski');
  assert.ok(down.ski_de_fond.every(({ conditions }) => conditions.etat === 'inconnu'));
  await client.close();
});
