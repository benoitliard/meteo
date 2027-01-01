// Ski de fond : extraits réels des pages, enregistrés le 31 décembre 2026. Aucun appel réseau.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseHills } from '../public/hills.js';
import { CENTRES, nordicNow } from '../public/nordic.js';
import { NORDIC_SITES, pastDay } from '../src/nordic.js';
import { createSki } from '../src/ski.js';

const at = (time) => Date.parse(time) / 1000;
const NOW = at('2026-12-31T17:00:00Z');
const DAY = 24 * 3600;
const quiet = { error() {} };
const PAGES = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/nordic.json'), 'utf8'));
const [FONDS, CAPS, VALLONS, SOURCES, AUBIN] = NORDIC_SITES;
const read = (site, change = (body) => body, now = NOW) => site.parse(change(PAGES[site.centre]), now);
const swap = (from, to) => (body) => { assert.ok(body.includes(from), from); return body.replaceAll(from, to); };

test('ski de fond : chaque site lu est dans la liste, et tous les centres sont proches', () => {
  assert.ok(NORDIC_SITES.every(({ centre }) => CENTRES.some(({ name }) => name === centre) && PAGES[centre]));
  assert.ok(CENTRES.every(({ away, url }) => away < 60 && url.startsWith('https://')));
  assert.equal(CENTRES[0].name, 'Centre éducatif Saint-Aubin');
});

test('Mont Grand-Fonds : les pistes, les damées et l’heure du bulletin', () => {
  const found = read(FONDS);
  assert.deepEqual([found.kind, found.stated, found.runs], ['dated', at('2026-12-31T13:50:00Z'), { open: 14, total: 15, groomed: 14 }]);
  assert.throws(() => read(FONDS, swap('mgf_opening-open', 'autre')));
  assert.throws(() => read(FONDS, swap('2026', '2027')));
  assert.throws(() => read(FONDS, swap('>Refuges<', '>Abris<')));
  assert.throws(() => FONDS.parse('', NOW));
});

test('Mont Grand-Fonds : en fin de journée, les pistes sont une prévision pour le lendemain', () => {
  const now = at('2027-01-01T21:00:00Z');
  const heading = /Conditions du [^<]*/.exec(PAGES[FONDS.centre])[0];
  const planned = (day) => read(FONDS, swap(heading, `Conditions prévues pour le ${day}`), now); // titre réel du 1er janvier 2027
  const found = planned('2 janvier 2027');
  assert.deepEqual([found.kind, found.stated, found.runs.open], ['planned', at('2027-01-02T05:00:00Z'), 14]);
  const seen = (hours) => nordicNow({ ...found, read: now + hours * 3600 }, now + hours * 3600) !== null;
  assert.deepEqual([seen(0), seen(31), seen(32)], [true, true, false]); // caché dès que le jour prévu finit
  assert.throws(() => planned('2 février 2027'));
});

test('Mont Grand-Fonds : le ski alpin aussi est une prévision en fin de journée', async () => {
  let now = at('2027-01-01T21:00:00Z');
  let title = 'Conditions prévues pour le 2 janvier 2027';
  const ski = createSki({ log: quiet, clock: () => now, fetcher: async (url) => {
    if (url !== FONDS.url) throw new Error('panne');
    return new Response(`${title} Neige 24h : 3 cm <h2>Ski Alpin</h2> Pistes (12 / 27)`, { headers: { 'content-type': 'text/html' } });
  } });
  const fonds = () => parseHills(JSON.stringify(ski.view())).hills.find(({ name }) => name === 'Mont Grand-Fonds').runs;
  await ski.refresh();
  assert.deepEqual([fonds().open, fonds().planned, fonds().snow], [12, at('2027-01-02T05:00:00Z'), null]);
  title = 'Conditions du samedi 2 janvier 2027 à 7h';
  now = at('2027-01-02T13:00:00Z');
  await ski.refresh();
  assert.deepEqual([fonds().planned, fonds().snow], [null, 3]);
});

test('ski de fond : la page de la Ville passe par le Worker quand il existe', async () => {
  const asked = [];
  const ski = createSki({ log: quiet, clock: () => NOW, worker: 'https://relais.test', fetcher: async (url) => { asked.push(url); throw new Error('panne'); } });
  await ski.refresh();
  assert.ok(asked.includes('https://relais.test/etats-des-sites') && !asked.includes(AUBIN.url) && asked.includes(FONDS.url));
});

test('Sentier des Caps : les fiches comptent, et une fiche illisible annule tout', () => {
  const found = read(CAPS);
  assert.deepEqual([found.runs, found.stated], [{ open: 5, total: 8, groomed: null }, at('2026-12-30T15:14:53Z')]);
  assert.deepEqual(found.notes, ['Les pistes du Lac Gauthier et de La Chouette sont ouvertes.']);
  assert.throws(() => read(CAPS, swap('FERMÉ', 'À venir')));
});

test('Vallons : une liste « OUVERT » avant l’ouverture ne donne pas de compte', () => {
  const before = read(VALLONS);
  assert.deepEqual([before.runs, before.notes, before.doubt], [null, ['Ouverture jeudi 31 déc.'], false]);
  const titled = (title) => swap('Ouverture jeudi 31 déc.', title);
  const torn = read(VALLONS, titled('OUVERT')); // la phrase « pas encore ouvert » est restée
  assert.deepEqual([torn.runs, torn.notes, torn.doubt], [null, ['OUVERT'], true]);
  const clean = (title) => (body) => titled(title)(body).replaceAll('pas encore ouvert', 'en activité');
  const open = read(VALLONS, clean('OUVERT'));
  assert.deepEqual([open.runs, open.notes, open.doubt], [{ open: 7, total: 7, groomed: null }, [], false]);
  assert.equal(read(VALLONS, clean('OUVERT samedi 2 janvier')).runs, null);
  assert.deepEqual([read(VALLONS, clean('FERMÉ')).runs, read(VALLONS, clean('FERMÉ')).notes], [null, ['FERMÉ']]);
  // Le journal : la ligne du 3 avril est de l'hiver passé ; une ligne d'hier est citée.
  assert.deepEqual(read(VALLONS, swap('<p>3 avril.', '<p>30 décembre.')).notes.length, 2);
  assert.throws(() => read(VALLONS, swap('Ski de fond', 'Hiver')));
});

test('Sources Joyeuses : « 13/13 » du 27 mars ne compte pas', () => {
  const found = read(SOURCES);
  assert.deepEqual([found.runs, found.traced, found.notes], [null, null, ['En préparation et nettoyage , fermé.']]);
  const traced = (body) => swap('MARS', 'DÉCEMBRE')(body);
  assert.equal(read(SOURCES, traced).runs, null); // tracé récemment, mais le titre dit « fermé »
  const open = read(SOURCES, (body) => swap('En préparation et nettoyage , fermé.', 'Bienvenue')(traced(body)));
  assert.deepEqual([open.runs, open.traced, open.notes], [{ open: 13, total: 13, groomed: null }, at('2026-12-27T17:00:00Z'), []]);
  assert.throws(() => read(SOURCES, swap('/13', '')));
});

test('Saint-Aubin : l’état sans date est cité, jamais compté', () => {
  assert.deepEqual([read(AUBIN).kind, read(AUBIN).runs, read(AUBIN).notes], [null, null, ['Fermé – Glacé']]);
  assert.throws(() => AUBIN.parse('<p>Entretien du site</p>', NOW));
});

test('un jour sans année est toujours passé, et un vieil état disparaît', () => {
  assert.deepEqual([pastDay(27, 'MARS', NOW), pastDay(31, 'décembre', NOW), pastDay(30, 'décembre', at('2027-01-02T17:00:00Z')), pastDay(3, 'brumaire', NOW)],
    [at('2026-03-27T16:00:00Z'), at('2026-12-31T17:00:00Z'), at('2026-12-30T17:00:00Z'), null]);
  const one = (kind, stated, seen = NOW) => nordicNow({ kind, stated, read: seen }, NOW);
  assert.ok(one('dated', NOW - DAY) && one('edited', NOW - 5 * DAY) && one(null, null));
  assert.deepEqual([one('dated', NOW - 2 * DAY), one('edited', NOW - 7 * DAY), one(null, null, NOW - 13 * 3600), nordicNow(undefined, NOW)], [null, null, null, null]);
});

test('une source en panne garde sa dernière lecture 12 heures, puis devient inconnue', async () => {
  let now = NOW;
  let broken = new Set();
  let fonds = 0;
  const ski = createSki({ log: quiet, clock: () => now, fetcher: async (url) => {
    const site = NORDIC_SITES.find((one) => one.url === url);
    if (site === FONDS) fonds++;
    if (!site || broken.has(site)) throw new Error('panne');
    return new Response(PAGES[site.centre], { headers: { 'content-type': site.type } });
  } });
  assert.equal(ski.view(), null);
  await ski.refresh();
  assert.equal(fonds, 1); // une seule lecture pour les deux skis
  const nordic = () => parseHills(JSON.stringify(ski.view())).nordic;
  assert.deepEqual(Object.keys(nordic()).sort(), NORDIC_SITES.map(({ centre }) => centre).sort());
  broken = new Set([CAPS]);
  now += 11 * 3600;
  await ski.refresh();
  assert.equal(nordic()[CAPS.centre].runs.open, 5);
  now += 2 * 3600;
  assert.equal(ski.view(), null); // rien n'a été relu à temps
  now = at('2027-01-01T15:00:00Z');
  await ski.refresh();
  assert.deepEqual([nordic()[CAPS.centre], nordic()[FONDS.centre].runs.open], [undefined, 14]);
  now = at('2027-06-01T15:00:00Z');
  assert.deepEqual(nordic(), {});
});
