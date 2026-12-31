// Aucun appel réseau : réponses d'Environnement Canada enregistrées le 24 décembre 2026.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { amountUrl, amountsAt, createOutlook, dayWindow, keysFor, needed, outlookUrl, planDays, parseAmount, parsePrecipitation, planHour, runOf } from '../public/amounts.js';
import {
  ALERT_CHECK, FORECAST_LIFE, MARINE_CHECK, activeAlerts, marineForecast, parseAlerts, parseCity, parseMarine, parseTimes,
  INLAND, RIVER, countWarnings, hazardOf, parseZones, radarUrl, skyOf, upcoming, verified, zonesOf,
} from '../public/ec.js';
import { nearestTown, parseBuoys } from '../public/buoys.js';
import { tint, typesOf } from '../public/nextradar.js';
import { createAppServer } from '../src/app.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const at = (iso) => Date.parse(iso) / 1000;
const NOW = at('2026-12-24T13:20:00Z');

test('la CSP ne permet que les sources prévues', async () => {
  const app = createAppServer({}, {}).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const response = await fetch(`http://127.0.0.1:${app.address().port}/`);
  app.close();
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /^default-src 'self';/);
  assert.deepEqual(csp.match(/https?:[^ ;]+/g).filter((source) => !source.endsWith('.weather.gc.ca')), ['https://www.earthquakescanada.nrcan.gc.ca', 'https://erddap.ogsl.ca', 'https://www.quebec511.info']);
  assert.match(csp, /; media-src https:\/\/www\.quebec511\.info;/); // la vidéo des caméras, et rien d'autre de ce site
  assert.doesNotMatch(csp, /unsafe|\*/);
});

test('/installer ouvre l’app, avec son propre titre quand on l’envoie', async () => {
  const app = createAppServer({}, {}).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const [home, page] = await Promise.all(['/', '/installer'].map(async (path) => (await fetch(`http://127.0.0.1:${app.address().port}${path}`)).text()));
  app.close();
  assert.match(page, /og:title" content="Installer Météo BSP sur ton téléphone"/);
  assert.match(page, /id="how-install"/);
  assert.doesNotMatch(home, /content="Installer Météo BSP/);
});

test('regroupe jour et nuit, et garde les textes officiels', () => {
  const city = parseCity(fixture('ec-city.json'));
  assert.equal(city.issued, at('2026-12-24T10:00:00Z'));
  assert.equal(city.days.length, 7);
  assert.deepEqual([city.days[0].day.name, city.days[0].day.temp, city.days[0].night.temp], ["Aujourd'hui", 9, 1]);
  assert.match(city.days[0].day.text, /20 à 30 mm/);
  assert.equal(city.days[6].night, undefined);
  assert.equal(city.hours.length, 24);
  assert.deepEqual(city.sun, { rise: at('2026-12-24T12:28:00Z'), set: at('2026-12-24T20:55:00Z') });
  assert.deepEqual(city.hours[0], { t: at('2026-12-24T14:00:00Z'), temp: 3, sky: 'rain', hazard: null, condition: 'Pluie parfois forte', french: 'Pluie parfois forte', chance: 100, wind: 15, gust: null, from: 'S' });
  const raw = JSON.parse(fixture('ec-city.json'));
  const blow = (speed, direction) => { raw.properties.hourlyForecastGroup.hourlyForecasts[0].wind = { speed: { value: { fr: speed } }, direction: { value: { fr: direction } } }; const { wind, gust, from } = parseCity(JSON.stringify(raw)).hours[0]; return [wind, gust, from]; };
  assert.deepEqual([blow('Calme', undefined), blow(10, 'VR'), blow(undefined, 'NE')], [[0, null, null], [10, null, null], [null, null, 'NE']]);
});

test('sans lever ou coucher du soleil, le reste du bulletin est gardé', () => {
  for (const riseSet of [undefined, {}, { sunrise: { fr: '2026-12-24T12:28:00Z' } }, { sunrise: { fr: 'x' }, sunset: { fr: '2026-12-24T20:55:00Z' } }]) {
    const raw = JSON.parse(fixture('ec-city.json'));
    raw.properties.riseSet = riseSet;
    const city = parseCity(JSON.stringify(raw));
    assert.equal(city.sun, null);
    assert.equal(city.days.length, 7);
  }
});

test('un bulletin de soirée commence par la nuit', () => {
  const raw = JSON.parse(fixture('ec-city.json'));
  raw.properties.forecastGroup.forecasts.shift();
  const { days } = parseCity(JSON.stringify(raw));
  assert.equal(days[0].day, undefined);
  assert.equal(days[0].night.name, 'Ce soir et cette nuit');
  assert.equal(days[1].day.name, 'Vendredi');
});

test('retire les heures passées et un bulletin trop vieux', () => {
  const city = parseCity(fixture('ec-city.json'));
  assert.equal(upcoming(city, at('2026-12-24T20:30:00Z')).hours[0].t, at('2026-12-24T21:00:00Z'));
  assert.equal(upcoming(city, city.issued + FORECAST_LIFE), null);
  assert.equal(upcoming(null, NOW), null);
});

test('montre les avis en vigueur, tels quels, puis les retire à leur expiration', () => {
  const raw = JSON.parse(fixture('ec-alerts.json'));
  const alerts = parseAlerts(fixture('ec-alerts.json'));
  assert.deepEqual(activeAlerts(alerts, NOW).map(({ name }) => name), ['avertissement de pluie', 'avertissement de pluie verglaçante']);
  assert.equal(alerts[0].text, raw.features[0].properties.alert_text_fr);
  assert.equal(activeAlerts(alerts, at('2026-12-24T17:01:28Z')).length, 1);
  assert.equal(activeAlerts(alerts, at('2026-12-25T01:03:00Z')).length, 0);
  raw.features[0].properties.status_en = 'ended';
  assert.equal(activeAlerts(parseAlerts(JSON.stringify(raw)), NOW).length, 1);
});

test('un code d’icône inconnu ne donne aucune icône', () => {
  assert.equal(skyOf(16), 'snow');
  assert.equal(skyOf(29), null);
  assert.equal(skyOf(undefined), null);
});

test('grésil et verglas : l’icône et le mot viennent du texte, et un risque reste un risque', () => {
  for (const [condition, icon, word] of [
    ['Neige mêlée de grésil', 'snowPellets', '+ grésil'], ['Grésil', 'pellets', 'Grésil'], ['Grésil mêlé de neige', 'pellets', 'Grésil'],
    ['Grésil mêlé de pluie verglaçante', 'freezing', 'Verglas'], ['Pluie verglaçante', 'freezing', 'Verglas'],
    ['Neige mêlée de grésil. Risque de pluie verglaçante ', 'snowPellets', 'Verglas ?'],
    ['Possibilité d\'averses de neige. Risque de bruine verglaçante', null, 'Verglas ?'],
    ['Possibilité de pluie verglaçante', 'freezing', 'Verglas ?'], ['Neige. Risque de grésil', null, 'Grésil ?'],
    ['Neige parfois forte et poudrerie', 'blowing', 'Poudrerie'], ['Poudrerie basse', 'blowing', 'Poudrerie'], ['Neige mêlée de grésil et poudrerie', 'snowPellets', 'Poudrerie'],
    ['Neige et poudrerie. Risque de bruine verglaçante', 'blowing', 'Verglas ?'],
    ['Neige ou grésil', 'snowPellets', 'Grésil ?'], ['Pluie verglaçante intermittente ou pluie', 'freezing', 'Verglas'], ['Pluie parfois forte. Risque d\'orages', null, 'Orage ?'],
    ['Orage avec grêle', 'storm', 'Grêle'], ['Orage avec pluie', 'storm', 'Orage'], ['Tornade', 'tornado', 'Tornade'], ['Nuage en entonnoir', 'tornado', 'Trombe'],
    ['Blizzard', 'blowing', 'Blizzard'], ['Quasi blizzard', 'blowing', 'Poudrerie'], ['Bancs de brouillard', null, 'Brouillard'], ['Brume', null, 'Brume'], ['Brume sèche', null, null],
    ['Fumée', null, 'Fumée'], ['Tempête de poussière', null, 'Poussière'], ['Cristaux de glace', null, 'Cristaux'], ['Bruine intermittente mêlée de pluie', null, 'Bruine'],
    ['Possibilité d\'averses ou bruine', null, null], ['Possibilité d\'averses de pluie ou de neige fondante', null, 'Fondante'], ['Pluie', null, null],
    ['Brouillard verglaçant', null, 'Brouillard'], ['Neige', null, null], [null, null, null],
  ]) assert.deepEqual(hazardOf(condition), { icon, word }, String(condition));
  assert.equal(skyOf(17, 'Neige mêlée de grésil'), 'snowPellets');
  assert.equal(skyOf(17, 'Neige'), 'snow');
  assert.equal(skyOf(14), 'freezing');
});

test('lit le bulletin maritime de la zone, sans inventer de vagues', () => {
  const marine = parseMarine(fixture('ec-marine.json'));
  assert.equal(marine.zone, "Beauport à L'Isle-aux-Coudres");
  assert.equal(marine.issued, at('2026-12-24T08:00:00Z'));
  assert.match(marine.wind, /20 à 30 noeuds/);
  assert.deepEqual(marine.next.map(({ name }) => name), ['Samedi', 'Dimanche', 'Lundi']);
  assert.deepEqual(marine.warnings, [{ name: 'Avertissement de coups de vent', status: 'EN VIGUEUR' }]);
  assert.equal('waves' in marine, false);
});

test("ne confond jamais « aucun avis » et « impossible de vérifier »", () => {
  assert.equal(verified({ at: NOW, failing: false }, NOW + 60), true);
  assert.equal(verified({ at: NOW, failing: false }, NOW + ALERT_CHECK), false);
  assert.equal(verified({ at: NOW, failing: true }, NOW + 60), false);
  assert.equal(verified({ at: null, failing: false }, NOW), false);
  assert.equal(verified({ at: NOW, failing: false }, NOW + ALERT_CHECK, MARINE_CHECK), true);
  // Liste d'avertissements vide : aucun. Liste absente : inconnu.
  const marine = JSON.parse(fixture('ec-marine.json'));
  marine.properties.warnings = { locations: [] };
  assert.deepEqual(parseMarine(JSON.stringify(marine)).warnings, []);
  delete marine.properties.warnings;
  assert.equal(parseMarine(JSON.stringify(marine)).warnings, null);
  assert.deepEqual(parseAlerts('{"features":[]}'), []);
  assert.throws(() => parseAlerts('{"features":null}'));
});

test('montre un avis incomplet plutôt que de le taire', () => {
  const [alert] = activeAlerts(parseAlerts('{"features":[{"id":1,"properties":{"alert_name_fr":null,"expiration_datetime":null}}]}'), NOW);
  assert.equal(alert.name, 'avis officiel');
});

test('un bulletin maritime vieux ou absent en hiver ne paraît pas actuel', () => {
  const data = parseMarine(fixture('ec-marine.json'));
  assert.equal(marineForecast(data, data.issued + 3600), data);
  assert.equal(marineForecast(data, data.issued + 86401), null);
  const winter = parseMarine('{"properties":{"lastUpdated":"2026-12-24T08:00:00Z","regularForecast":{"locations":[]},"warnings":{"locations":[]}}}');
  assert.deepEqual([winter.wind, winter.note, winter.next], [null, null, []]);
});

test('zones du fleuve : d’amont en aval, et un avertissement inconnu ne passe jamais pour une absence', () => {
  const zones = parseZones(fixture('ec-zones.json')); // réponse du 31 décembre 2026
  const now = at('2026-12-31T16:45:00Z');
  const river = zonesOf(zones, RIVER, now);
  assert.deepEqual(river.map(({ id }) => id), ['m0000049', 'm0000091', 'm0000199']);
  assert.equal(zonesOf(zones, INLAND, now).length, 1);
  assert.match(river[1].wind, /noeuds/);
  const ids = river.map(({ id }) => id);
  assert.deepEqual(countWarnings(zones, ids), { list: [['Avertissement de coups de vent', 1]], silent: 0 });
  assert.equal(countWarnings(zones, RIVER).silent, RIVER.length - 3); // zones absentes de la réponse
  const late = zonesOf(zones, RIVER, now + 2 * 86400);
  assert.deepEqual(late.map(({ wind, warnings }) => [wind, warnings.length]), [[null, 1]]); // l'avertissement reste, pas le vieux vent
  assert.throws(() => parseZones('{"features":[]}'));
});

test('zones du fleuve : un avertissement sans bulletin compte, une zone illisible reste inconnue', () => {
  const now = at('2026-12-31T16:45:00Z');
  const { features } = JSON.parse(fixture('ec-zones.json'));
  const change = (id, properties) => parseZones(JSON.stringify({ features: features.map((one) => (one.id === id ? { id, properties: properties(one.properties) } : one)) }));
  const warned = parseZones(JSON.stringify({ features })).find(({ id, warnings }) => RIVER.includes(id) && warnings.length).id;
  const mute = change(warned, (all) => ({ ...all, regularForecast: { ...all.regularForecast, locations: [] } }));
  assert.equal(countWarnings(mute, [warned]).list.length, 1);
  assert.equal(zonesOf(mute, [warned], now)[0].wind, null);
  assert.equal(countWarnings(change(warned, () => ({})), [warned]).silent, 1);
  assert.equal(countWarnings(change(warned, (all) => ({ ...all, warnings: undefined })), [warned]).silent, 1);
  assert.notEqual(change('m0000049', (all) => ({ ...all, area: null })).find(({ id }) => id === 'm0000049').zone, "Beauport à L'Isle-aux-Coudres");
});

test('bouées : une valeur impossible est écartée, et la ville la plus proche est nommée', () => {
  const columnNames = ['station_id', 'time', 'longitude', 'latitude', 'WSPD_01', 'GSPD_01', 'WDIR_01', 'DRYT_01', 'TE90_01', 'VTDH_01', 'VMXL_01'];
  const rows = [['IML-10', '2026-10-25T09:00:00Z', -60.5, 48, null, null, null, null, 8.13, 1.5, 2.7], ['PMZA-RIKI', '2026-10-23T05:00:00Z', -68.5833, 48.6667, 5, 500, 301, 4.7, null, 0.3, 0.5]];
  const [first, second] = parseBuoys(JSON.stringify({ table: { columnNames, rows } }));
  assert.deepEqual([first.id, first.wind, first.gust, first.waves], ['PMZA-RIKI', 18, null, 0.3]);
  assert.equal(second.water, 8.13);
  assert.deepEqual(nearestTown(first.at), { name: 'Rimouski', km: 25 });
  assert.throws(() => parseBuoys(JSON.stringify({ table: { columnNames: ['x'], rows } })));
});

test('ne demande au radar que les heures qu’il offre', () => {
  const times = parseTimes(fixture('ec-radar.xml'));
  assert.equal(times.length, 10);
  assert.equal(times.at(-1), at('2026-12-24T13:12:00Z'));
  assert.equal(times[0], at('2026-12-24T12:18:00Z'));
  const url = new URL(radarUrl(times[0], '0,0,1,1'));
  assert.equal(url.origin, 'https://geo.weather.gc.ca');
  assert.equal(url.searchParams.get('time'), '2026-12-24T12:18:00Z');
  assert.throws(() => parseTimes('<ServiceExceptionReport/>'));
});

test('le service worker laisse passer les autres sites : les images radar ne s’accumulent pas', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8');
  const listeners = {};
  new Function('self', 'location', source)({ addEventListener: (name, listener) => { listeners[name] = listener; } }, { origin: 'https://exemple.test' });
  let answered = false;
  listeners.fetch({ request: { method: 'GET', url: radarUrl(NOW, '0,0,1,1') }, respondWith: () => { answered = true; } });
  assert.equal(answered, false);
});

const RAIN = parseCity(fixture('ec-city.json'));
const planAt = (iso, city = RAIN) => planHour({ t: at(iso), chance: 100, temp: 5, french: 'Pluie' }, city.precipitation);

test('cale les heures du bulletin sur 0 h UTC du jour d’émission', () => {
  const [day, night, friday] = RAIN.precipitation;
  assert.deepEqual(day.spans.map(({ from, to, kinds }) => [from, to, ...kinds]), [
    [at('2026-12-24T10:00:00Z'), at('2026-12-24T12:00:00Z'), 'freezing'], [at('2026-12-24T12:00:00Z'), at('2026-12-24T23:00:00Z'), 'rain']]);
  assert.equal(night.total.spans[0].from, at('2026-12-24T23:00:00Z'));
  assert.deepEqual([friday.total.kind, friday.total.spans[0].from, friday.total.spans[0].to], ['snow', at('2026-12-25T12:00:00Z'), at('2026-12-25T17:00:00Z')]);
  assert.deepEqual([day, night, friday].map(({ total }) => total.text), ['20 à 30 mm de pluie', '20 à 30 mm de pluie', '1 cm de neige']);
});

test('garde telle quelle une phrase officielle plus nuancée', () => {
  const total = (fr) => parsePrecipitation({ precipitation: { textSummary: { fr },
    precipPeriods: [{ start: { fr: 12 }, end: { fr: 14 }, value: { fr: 'neige' } }], accumulation: { amount: { units: { fr: 'cm' }, value: { fr: 5 } } } } }, NOW).total.text;
  assert.equal(total('Accumulation de neige de 5 à 10 cm.'), '5 à 10 cm de neige');
  assert.equal(total('Accumulation de 5 à 10 cm sauf 15 cm près de Trail.'), 'Accumulation de 5 à 10 cm sauf 15 cm près de Trail.');
  assert.equal(total(undefined), '5 cm de neige');
});

test('neige et grésil : la phrase donne la neige, le champ donne la pluie', () => {
  const period = (fr, ...values) => ({ precipitation: { textSummary: { fr }, precipPeriods: values.map((value, i) => ({ start: { fr: 18 + i }, end: { fr: 19 + i }, value: { fr: value } })), accumulation: { amount: { units: { fr: 'mm' }, value: { fr: 2 } } } } });
  const text = 'Accumulation de neige et de grésil de 5 à 10 cm.';
  const { total, other } = parsePrecipitation(period(text, 'pluie et neige', 'neige'), NOW);
  assert.deepEqual([total.kind, total.value, total.text, total.spans.length], ['snow', 7.5, '5 à 10 cm de neige et de grésil', 1]);
  assert.deepEqual(other, { kind: 'rain', value: 2 });
  const rain = parsePrecipitation(period(text, 'pluie'), NOW).total; // aucune heure de neige : la phrase ne décrit pas ce total
  assert.deepEqual([rain.kind, rain.text], ['rain', '2 mm de pluie']);
  const day = { kinds: ['rain', 'snow'], temp: 0, chance: null, total: { kind: 'snow', value: 7.5 }, other };
  assert.deepEqual(planDays({ issued: NOW, hours: [], days: [{ day }] })[0].amounts, [{ kind: 'rain', value: 2 }, { kind: 'snow', value: 7.5 }]);
});

test('répartit exactement le total officiel, et les heures passées gardent leur part', () => {
  const plan = planAt('2026-12-24T18:00:00Z');
  const keys = keysFor({}, plan);
  assert.equal(keys.length, 11);
  const values = Object.fromEntries(keys.map((key, i) => [key, i + 1]));
  const share = (key, table = values, failing = false) => amountsAt({ t: Number(key.split(' ')[1]) }, plan, table, failing)?.[0];
  assert.ok(Math.abs(keys.reduce((sum, key) => sum + share(key).value, 0) - 25) < 1e-9);
  assert.ok(Math.abs(share(keys[10]).value / share(keys[0]).value - 11) < 1e-9);
  const { [keys[3]]: _, ...partial } = values;
  assert.equal(share(keys[0], partial), undefined); // en attente : pas de part fausse
  // Modèle illisible ou nul partout : parts égales, signalées.
  assert.deepEqual(share(keys[0], partial, true), { kind: 'rain', value: 25 / 11, even: true });
  assert.equal(share(keys[0], Object.fromEntries(keys.map((key) => [key, 0]))).value, 25 / 11);
});

test('sans total officiel : valeur du modèle seule, et inconnue plutôt que zéro', () => {
  const t = at('2026-12-24T11:00:00Z');
  const plan = planAt('2026-12-24T11:00:00Z');
  assert.deepEqual(plan, { kinds: ['freezing'] });
  assert.deepEqual(amountsAt({ t }, plan, { [`freezing ${t}`]: 0.7 }, false), [{ kind: 'freezing', value: 0.7, model: true }]);
  assert.equal(amountsAt({ t }, plan, {}, false), null);
  assert.equal(amountsAt({ t }, plan, {}, true)[0].value, null);
  assert.equal(planHour({ t, chance: 0, temp: 4, french: 'Ensoleillé' }, []), null);
  assert.deepEqual(planHour({ t, chance: 60, temp: 0, french: 'Averses de neige' }, []), { kinds: ['rain', 'snow'] });
  assert.deepEqual(planHour({ t, chance: 60, temp: -6, french: 'Averses de neige' }, []), { kinds: ['snow'] });
});

test('convertit les unités des couches et refuse une erreur XML au statut 200', () => {
  const answer = (value) => JSON.stringify({ features: [{ properties: { value } }] });
  assert.ok(Math.abs(parseAmount(answer(0.0053462973), 'rain 0') - 5.3462973) < 1e-9);
  assert.ok(Math.abs(parseAmount(answer(0.02), 'snow 0') - 2) < 1e-9);
  assert.equal(parseAmount(answer(0.73), 'freezing 0'), 0.73);
  for (const bad of ['<ServiceExceptionReport/>', '{"features":[]}', answer(null), answer(-9999)]) assert.throws(() => parseAmount(bad, 'rain 0'));
  const url = new URL(amountUrl(`rain ${at('2026-12-24T17:00:00Z')}`, runOf(RAIN.issued)));
  assert.equal(url.searchParams.get('time'), '2026-12-24T18:00:00Z');
  assert.equal(url.searchParams.get('dim_reference_time'), '2026-12-24T06:00:00Z');
});

test('par jour : le bulletin d’abord, puis les modèles, et inconnu plutôt que zéro', () => {
  const end = (day) => at(`2026-12-${day}T12:00:00Z`);
  const days = planDays(RAIN, { [`chance ${end(28)}`]: 0, [`amounts ${end(28)}`]: { rain: [0, 0.3], snow: [0, 0] }, [`chance ${end(29)}`]: 40, [`amounts ${end(29)}`]: null, [`chance ${end(30)}`]: null });
  assert.equal(days.length, 7);
  assert.deepEqual(days[0], { from: end(24), to: end(25), chance: { value: 100 }, amounts: [{ kind: 'rain', value: 50 }] });
  assert.deepEqual(days[1].amounts, [{ kind: 'rain', value: null }, { kind: 'snow', value: 1 }]);
  assert.deepEqual([days[3].chance, days[3].amounts], [{ value: 0, model: true }, [{ kind: 'rain', value: 0, high: 0.3, model: true }]]);
  assert.deepEqual([days[4].chance, days[4].amounts], [{ value: 40, model: true }, [{ kind: 'snow', value: null, model: true }]]);
  assert.equal(days[5].chance.value, null);
  assert.equal(days[5].amounts[0].value, undefined); // en attente
  assert.deepEqual(days[6].chance, { value: 60 }); // écrite dans le bulletin
});

test('des modèles en désaccord se voient, avec leur pluie et leur neige', () => {
  const to = at('2026-12-29T12:00:00Z');
  const day = (rain, snow) => planDays(RAIN, { [`amounts ${to}`]: { rain, snow } })[4].amounts;
  assert.deepEqual(day([0, 53.7], [0, 13.4]), [{ kind: 'rain', value: 0, high: 53.7, model: true }, { kind: 'snow', value: 0, high: 13.4, model: true }]); // lu le 25 décembre 2026
  assert.deepEqual(day([0, 0.2], [2, 8]), [{ kind: 'snow', value: 2, high: 8, model: true }]);
});

test('la journée reste la même du bulletin de 5 h à celui de la soirée', () => {
  for (const issued of ['2026-12-24T09:30:00Z', '2026-12-24T21:00:00Z', '2026-12-25T02:00:00Z']) {
    assert.equal(dayWindow(at(issued), 0).from, at('2026-12-24T12:00:00Z'), issued);
  }
  assert.equal(new URL(outlookUrl(`chance ${at('2026-12-29T12:00:00Z')}`)).searchParams.get('time'), '2026-12-29T12:00:00Z');
});

test('ne demande aux modèles que ce que le bulletin ne dit pas', async () => {
  const asked = [];
  let seen = 0;
  let broken = true;
  let served = false;
  const source = createOutlook(() => RAIN, () => { seen += 1; }, { storage: null }, async (url) => {
    if (broken && asked.length === 2) return new Response('<html>');
    asked.push(url);
    return new Response(asked.length === 1 ? '<ServiceException code="NoMatch"/>' : '{"features":[{"properties":{"value":2}}]}');
  }, undefined, async () => (served ? Object.fromEntries(needed(RAIN).filter((key) => key.startsWith('amounts ')).map((key) => [key, null])) : null));
  await source.warm(); // panne en route : les valeurs reçues restent
  assert.equal(source.state.data, null);
  assert.equal(Object.keys(source.values()).length, seen);
  broken = false;
  await source.warm(); // sans notre serveur, les quantités restent inconnues
  assert.equal(source.state.data, null);
  served = true;
  await source.warm();
  assert.equal(seen, 4);
  assert.equal(asked.length, 4); // quatre probabilités, lues une seule fois
  assert.equal(needed(RAIN).filter((key) => key.startsWith('amounts ')).length, 5);
  assert.deepEqual(new Set(Object.values(source.state.data)), new Set([null, 2]));
  source.want();
  assert.equal(asked.length, 4);
});

test('une trace de neige dans le modèle ne met pas tout le total sur une seule heure', () => {
  const from = at('2026-12-25T12:00:00Z');
  const hours = Array.from({ length: 5 }, (_, i) => from + i * 3600);
  const plan = { total: { kind: 'snow', value: 1, spans: [{ from, to: from + 5 * 3600 }] } };
  const split = (weights) => hours.map((t) => amountsAt({ t }, plan, Object.fromEntries(hours.map((hour, i) => [`snow ${hour}`, weights[i]])), false)[0]);
  assert.deepEqual(split([0, 0, 0, 0, 0.001]).map(({ value, even }) => [value, even]), hours.map(() => [0.2, true]));
  assert.deepEqual(split([0, 0, 0.1, 0.1, 0.2]).map(({ value }) => value), [0, 0, 0.25, 0.25, 0.5]);
});

test('la page demande d’avance la même adresse que l’app pour les avis', async () => {
  const { ALERTS_URL } = await import('../public/ec.js');
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`<link rel="preload" href="${ALERTS_URL.replaceAll('&', '&amp;')}" as="fetch" crossorigin>`));
});

test('station muette : prend la prévision de l’heure en cours, jamais une vieille', async () => {
  const { hourNow } = await import('../public/ec.js');
  const now = 1_798_000_000;
  const hours = [-1800, 1200, 4800].map((shift) => ({ t: now + shift, temp: shift }));
  assert.equal(hourNow({ issued: now - 3600, hours }, now).temp, 1200);
  assert.equal(hourNow({ issued: now - 3600, hours: [hours[2]] }, now), null);
  assert.equal(hourNow({ issued: now - 19 * 3600, hours }, now), null);
  assert.equal(hourNow(null, now), null);
});

test('l’image prévue prend la légende du radar : force prévue, type observé au même endroit', () => {
  const side = 280;
  const paintAll = (colorAt) => {
    const data = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < side * side; i++) data.set(colorAt(i % side), i * 4);
    return data;
  };
  // À l'ouest, pluie ; à l'est, neige ; au milieu, rien.
  const seen = paintAll((x) => (x < 100 ? [0x9b, 0xfe, 0x9b, 255] : x >= 180 ? [0x7f, 0xe0, 0xec, 255] : [0, 0, 0, 0]));
  const types = typesOf(seen, side);
  const next = paintAll((x) => (x === 0 ? [0, 0, 0, 0] : x % 2 ? [0x99, 0xcc, 0xff, 255] : [0x00, 0xcc, 0x00, 255]));
  const near = next.slice();
  tint(next, side, types, 1);
  const at = (data, x) => [...data.slice(x * 4, x * 4 + 4)];
  assert.deepEqual(at(next, 0), [0, 0, 0, 0]);
  assert.deepEqual(at(next, 11), [0x9b, 0xfe, 0x9b, 255]); // pluie faible
  assert.deepEqual(at(next, 12), [0x00, 0xcc, 0x00, 255]); // pluie modérée
  assert.deepEqual(at(next, 121), [0x9b, 0xfe, 0x9b, 255]); // sec avant : type le plus proche
  assert.deepEqual(at(next, 271), [0x7f, 0xe0, 0xec, 255]); // neige faible
  assert.deepEqual(at(next, 270), [0x47, 0xa4, 0xf0, 255]); // neige modérée
  // Image quatre fois plus étroite : elle couvre de 105 à 175 sur la large.
  tint(near, side, types, 0.25);
  assert.deepEqual(at(near, 21), [0x9b, 0xfe, 0x9b, 255]);
  assert.deepEqual(at(near, 271), [0x7f, 0xe0, 0xec, 255]);
});
