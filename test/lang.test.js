// Les quatre langues : textes complets, et vraies réponses d'Environnement Canada lues en anglais et en espagnol.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { riverState } from '../public/alert.js';
import { ARABIC, ARABIC_LABELS } from '../public/arabic.js';
import { arabize } from '../public/lang.js';
import { SPANISH, TEXTS } from '../public/texts.js';
import { openStore } from '../src/db.js';
import { alertMessage, validSubscription } from '../src/push.js';

const ROOT = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

/** Exécute du code comme dans un navigateur réglé dans cette langue. */
function inLanguage(lang, code) {
  const setup = `globalThis.document = { addEventListener() {} }; globalThis.window = { addEventListener() {} }; globalThis.location = { search: '' };
    globalThis.localStorage = { getItem: () => null };
    Object.defineProperty(globalThis, 'navigator', { value: { languages: ['${lang}-CA'] } });
    const { readFileSync } = await import('node:fs');
    const fixture = (name) => readFileSync('test/fixtures/' + name, 'utf8');
    const result = await (async () => { ${code} })();
    console.log(JSON.stringify(result));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', setup], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TZ: 'America/Toronto' } }));
}

test('chaque texte de l’app existe dans les quatre langues', () => {
  const missing = new Set();
  for (const name of readdirSync(join(ROOT, 'public')).filter((file) => file.endsWith('.js') && file !== 'texts.js')) {
    // Tout texte entre apostrophes dans le premier argument de tr(…)
    for (const [, call] of read(`public/${name}`).matchAll(/\btr\(((?:'[^'\n]*'|[^'{}])*?)(?:, \{|\))/g)) {
      for (const [, before, text] of call.matchAll(/([=]== )?'([^'\n]*)'/g)) if (!before && !(text in TEXTS)) missing.add(`${name} : ${text}`);
    }
  }
  const body = read('public/index.html').split('<body>')[1].replace(/<noscript>.*?<\/noscript>/, '');
  const proper = /^(Claude|ChatGPT|Gemini|https:\/\/meteobsp\.org\/mcp|Vigilance|benoitliard|GBIF|Astronomy Engine|sopfeu\.qc\.ca|Le Charlevoisien|,|GitHub|FR|EN|ES|AR|Français|English|Español|العربية|\.|)$/;
  for (const [, text] of body.matchAll(/>([^<]*)</g)) if (!proper.test(text.trim()) && !(text.trim() in TEXTS)) missing.add(`index.html : ${text.trim()}`);
  for (const [, text] of body.matchAll(/aria-label="([^"]*)"/g)) if (!proper.test(text) && !(text in TEXTS)) missing.add(`index.html : ${text}`);
  assert.deepEqual([...missing], []);
});

test('les traductions gardent les mêmes valeurs à remplir', () => {
  const slots = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
  for (const [text, found] of Object.entries(TEXTS)) {
    assert.equal(found.length, 2, text);
    for (const translated of found) {
      assert.ok(translated, text);
      assert.deepEqual(slots(translated), slots(text), text);
    }
  }
});

const BULLETIN = `
  const { parseCity, parseAlerts, parseMarine } = await import('./public/ec.js');
  const { planHour } = await import('./public/amounts.js');
  const { number, whenText, hourText, ageText } = await import('./public/format.js');
  const city = parseCity(fixture('ec-city.json'));
  const [alert] = parseAlerts(fixture('ec-alerts.json'));
  const marine = parseMarine(fixture('ec-marine.json'));
  const t = Date.parse('2026-12-24T21:00:00Z') / 1000;
  return { city, alert, marine, plan: planHour({ t, chance: 60, temp: -6, french: 'Averses de neige' }, []),
    texts: [number(-1234.5, 1), whenText(t, t), whenText(t, t + 86400), whenText(t - 3 * 3600, t), hourText(0), ageText(200000)] };`;
const raw = JSON.parse(read('test/fixtures/ec-alerts.json')).features[0].properties;

test('anglais : textes officiels anglais, jamais traduits par l’app', () => {
  const { city, alert, marine, plan, texts } = inLanguage('en', BULLETIN);
  assert.equal(alert.text, raw.alert_text_en);
  assert.equal(alert.name, 'rainfall warning');
  assert.equal(alert.colorName, 'Yellow');
  assert.equal(city.days[0].day.name, 'Today');
  assert.equal(city.days[0].night.name, 'Tonight');
  assert.equal(marine.warnings.length, 1);
  assert.match(marine.warnings[0].name, /gale/i);
  assert.match(marine.wind, /knots/);
  assert.deepEqual(plan, { kinds: ['snow'] }, 'la nature des précipitations ne dépend pas de la langue');
  assert.ok(city.precipitation.some(({ total }) => / of (rain|snow)$/.test(total?.text)));
  assert.deepEqual(texts.map((text) => text.replace(/\s/g, ' ')), ['−1,234.5', 'at 4:00 p.m.', 'Thursday at 4:00 p.m.', 'at 1:00 p.m.', '12 a.m.', '2 days']);
});

test('espagnol : libellés courts traduits, avis et bulletins gardés en anglais officiel', () => {
  const { city, alert, marine, plan, texts } = inLanguage('es', BULLETIN);
  assert.equal(alert.text, raw.alert_text_en);
  assert.equal(alert.name, 'rainfall warning');
  assert.equal(alert.colorName, 'amarillo');
  assert.equal(city.days[0].day.name, 'Hoy');
  assert.equal(city.days[0].night.name, 'Esta noche');
  assert.match(city.days[0].day.text, /[Rr]ain/);
  assert.match(marine.wind, /knots/);
  assert.deepEqual(plan, { kinds: ['snow'] });
  assert.ok(city.precipitation.some(({ total }) => / de (lluvia|nieve)$/.test(total?.text) && !/ to /.test(total.text)));
  assert.deepEqual(texts.slice(1), ['a las 16:00', 'el jueves a las 16:00', 'a las 13:00', '0 h', '2 días']);
});

test('arabe : chaque texte et chaque libellé est traduit, avec les mêmes valeurs', () => {
  assert.deepEqual(Object.keys(TEXTS).filter((text) => !ARABIC[text]), []);
  assert.deepEqual(Object.keys(ARABIC).filter((text) => !(text in TEXTS)), []);
  assert.deepEqual(Object.keys(SPANISH).filter((label) => !ARABIC_LABELS[label]), []);
  const slots = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
  for (const [text, translated] of Object.entries(ARABIC)) assert.deepEqual(slots(translated), slots(text), text);
});

test('arabe : unités, signes et dates, avis officiels gardés en anglais', () => {
  const { city, alert, marine, plan, texts } = inLanguage('ar', BULLETIN);
  assert.equal(alert.text, raw.alert_text_en);
  assert.equal(alert.colorName, 'الأصفر');
  assert.equal(city.days[0].day.name, 'اليوم');
  assert.match(marine.wind, /knots/);
  assert.deepEqual(plan, { kinds: ['snow'] });
  assert.ok(city.precipitation.some(({ total }) => /\d (مم|سم) من (المطر|الثلج)$/.test(total?.text) && !/ to /.test(total.text)));
  assert.deepEqual(texts, ['\u200e−1,234.5', 'الساعة 16:00', 'الخميس الساعة 16:00', 'الساعة 13:00', '0:00', 'يومين']);
  assert.equal(arabize('الرياح 13 km/h, هبات 20 km/h'), 'الرياح 13 كم/س، هبات 20 كم/س');
  assert.equal(arabize('+0.05 m'), '\u200e+0.05 م');
  assert.equal(arabize(arabize('+0.05 m')), arabize('+0.05 m'));
  assert.equal(arabize('3 min'), '3 د');
  assert.equal(arabize(arabize('°C')), '\u200e°C');
  assert.equal(arabize('الندى 11.2°'), 'الندى \u200e11.2°');
  assert.equal(arabize('الندى −11.2°'), 'الندى \u200e−11.2°');
});

test('une langue inconnue garde le français', () => {
  assert.equal(inLanguage('de', "return (await import('./public/lang.js')).lang;"), 'fr');
});

test('notifications dans la langue de l’abonné', () => {
  const station = { id: 'gouffre', river: 'Rivière du Gouffre', title: 'Rivière du Gouffre – Centre-ville', level: 5.1, ts: 1766610000,
    thresholds: [{ label: 'Seuil de mobilisation', value: 5, color: '#f00', alert: true }], tier: 1 };
  const state = riverState(station, station.ts);
  assert.equal(alertMessage(station, state).title, 'Seuil de mobilisation atteint');
  assert.equal(alertMessage(station, state, 'en').title, 'Mobilization threshold reached');
  assert.match(alertMessage(station, state, 'en').body, /^Rivière du Gouffre – Centre-ville: 5\.10 m at 4:00\sp\.m\.\. Follow /);
  assert.equal(alertMessage(station, state, 'es').title, 'Umbral de movilización alcanzado');
  assert.match(alertMessage(station, state, 'es').body, /5,10 m a las 16:00\. Sigue los avisos oficiales de la ciudad\.$/);

  assert.match(alertMessage(station, state, 'ar').body, /5\.10 م الساعة 16:00\./);

  const keys = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') };
  const endpoint = 'https://fcm.googleapis.com/fcm/send/ana';
  assert.equal(validSubscription({ endpoint, keys, lang: 'es' }).lang, 'es');
  assert.equal(validSubscription({ endpoint, keys, lang: 'xx' }).lang, 'fr');
  assert.equal(validSubscription({ endpoint, keys }).lang, 'fr');
  const store = openStore(':memory:');
  store.addSubscriber({ endpoint, keys, lang: 'en' }, 1);
  assert.equal(store.subscribers()[0].lang, 'en');
  store.addSubscriber({ endpoint, keys, lang: 'es' }, 2);
  assert.deepEqual(store.subscribers(), [{ endpoint, keys, lang: 'es' }]);
  store.close();
});
