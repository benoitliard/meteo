// Tendance sur 14 jours : vraies réponses de meteosimple.org, enregistrées le 31 décembre 2026. Aucun appel réseau.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FORTNIGHT_LIFE, currentFortnight, parseFortnight, parseTrend, readMarkup } from '../public/fortnight.js';
import { LANGS } from '../public/lang.js';
import { createFortnight, trendUrl } from '../src/fortnight.js';

const PAGES = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/fortnight.json'), 'utf8'));
const NOW = 1798743600;
const quiet = { error() {} };
const all = (nodes, name) => nodes.flatMap((node) => (Array.isArray(node) ? [...(node[0] === name ? [node] : []), ...all(node.slice(2), name)] : []));
const texts = (node) => (Array.isArray(node) ? node.slice(2).map(texts).join('') : node);
const reply = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json; charset=utf-8' } });

test('tendance : mêmes textes et mêmes chiffres que meteosimple.org, dans les quatre langues', () => {
  for (const lang of LANGS) {
    const nodes = parseTrend(JSON.stringify(PAGES[lang]));
    const bare = (text) => text.replace(/\s+/g, '');
    assert.equal(bare(nodes.map(texts).join('')), bare(PAGES[lang].replace(/<[^>]*>/g, '')), lang);
    assert.equal(all(nodes, 'li').length, 14);
    assert.equal(all(nodes, 'path').length, PAGES[lang].match(/<path/g).length);
  }
  const days = all(parseTrend(JSON.stringify(PAGES.fr)), 'li').map((day) => texts(day).replace(/\s/g, ' '));
  assert.ok(days[7].endsWith('jeudi 7 janvier, maximum −2°, de −5° à 5°, minimum −8°, 50 % de probabilité de neige, environ 0 à 15 cm de neige'));
});

test('tendance : une balise, un attribut ou un dessin inconnu fait échouer la lecture', () => {
  assert.deepEqual(readMarkup('<p class="soft">1 &lt; 2 <b>oui</b></p>'), [['p', { class: 'soft' }, '1 < 2 ', ['b', {}, 'oui']]]);
  for (const bad of ['<script>x</script>', '<p onclick="x">a</p>', '<p style="x">a</p>', '<img src="x"/>', '<p>a', 'a</p>', '<p><b>a</p></b>', '<P>a</P>', '<p class=x>a</p>', '<p>&bad;</p>']) assert.throws(() => readMarkup(bad), bad);
  const change = (from, to) => { assert.ok(PAGES.fr.includes(from)); return JSON.stringify(PAGES.fr.replace(from, to)); };
  for (const bad of ['{"error":"Tendance absente."}', '""', change(/<li>.*?<\/li>/.exec(PAGES.fr)[0], ''), change('d="M364', 'd="url(x)M364'), change('−14°', 'NaN°')]) assert.throws(() => parseTrend(bad));
});

test('tendance : une panne garde la dernière lecture, puis rien après 3 heures', async () => {
  let now = NOW;
  let broken = false;
  const byUrl = new Map(LANGS.map((lang) => [trendUrl(lang), lang]));
  const fortnight = createFortnight({ log: quiet, clock: () => now, fetcher: async (url) => (broken || byUrl.get(url) === 'es' ? new Response('', { status: 503 }) : reply(PAGES[byUrl.get(url)])) });
  assert.equal(fortnight.view('fr'), null);
  await fortnight.refresh();
  assert.ok(texts(['', {}, ...fortnight.view('en').nodes]).includes('Thursday, January 7'));
  assert.equal(fortnight.view('es'), null); // une langue en panne ne montre pas une autre langue
  assert.equal(fortnight.view('xx'), null);
  assert.equal(parseFortnight(JSON.stringify(fortnight.view('fr'))).read, NOW);
  broken = true;
  now += FORTNIGHT_LIFE - 60;
  await fortnight.refresh();
  assert.equal(fortnight.view('fr').read, NOW);
  now += 60;
  assert.equal(fortnight.view('fr'), null);
  assert.equal(currentFortnight(null, now), null);
});
