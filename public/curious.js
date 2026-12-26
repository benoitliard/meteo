// Pour les curieux, dans l'onglet Météo : records du jour, neige au sol, aurores boréales et comparaison des modèles.
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { loadGround, loadRecords, today } from './climate.js';
import { dayName, number, weekday, whenText } from './format.js';
import { lang, locale, tr } from './lang.js';
import { createSource, get } from './source.js';

const parse = (text) => { const view = JSON.parse(text); if (!Number.isFinite(view?.now)) throw new Error('réponse inattendue'); return view; };
const box = document.getElementById('curious');
const source = createSource({ load: get('api/curious', parse), every: 20 * 60, stamp: (data) => data.now });

const records = createSource({ key: 'records', load: loadRecords, every: 6 * 3600 });
const ground = createSource({ key: 'neige-sol', load: loadGround, every: 3600, stamp: (data) => data.t });

export const warm = warmer(source, records, ground);
export const show = createView([source, records, ground], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Pour les curieux'))), ...content()]));

const note = (text) => el('p', { class: 'when' }, text);
const lost = (text) => el('p', { class: 'when warn' }, text);
const facts = (rows) => el('ul', { class: 'facts' }, ...rows.map(([name, value, more]) => el('li', {}, el('span', {}, name), ' ', el('b', {}, value), ...(more ? [' ', el('span', { class: 'when' }, more)] : []))));

function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  return [
    ...recordsPart(records.state, now), ...groundPart(ground.state, now),
    ...(data ? [...(failing ? [trouble(source, 'curieux', tr('Serveur injoignable. Dernières données connues.'))] : []), ...aurora(data, now), ...models(data)]
      : [failing ? trouble(source, 'curieux', tr('Les aurores et les modèles ne se chargent pas.')) : waiting(tr('Lecture…'), 400)]),
  ];
}

function recordsPart({ data, failing }, now) {
  const found = data?.day === today(now) ? data : null; // ceux d'hier ne valent plus
  const title = el('h3', {}, tr('Records du {date}', { date: new Date(now * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'long' }) }));
  if (!found) return [title, failing ? lost(tr('Les records ne se chargent pas.')) : note(tr('Lecture…'))];
  if (found.none) return [title, note(tr('Aucune station proche n’a de records.'))];
  const row = (name, one, unit) => (one ? [[name, `${number(one.value, one.value % 1 ? 1 : 0)} ${unit}`, tr('en {year}', { year: String(one.year) })]] : []);
  return [title, facts([...row(tr('Le plus chaud'), found.high, '°C'), ...row(tr('Le plus froid'), found.low, '°C'), ...row(tr('Le plus de neige'), found.snow, 'cm')]),
    note(found.since ? tr('Stations de Baie-Saint-Paul suivies par Environnement Canada, depuis {year}.', { year: String(found.since) }) : tr('Stations de Baie-Saint-Paul suivies par Environnement Canada.'))];
}

function groundPart({ data, failing }, now) {
  const found = data && now - data.t < 6 * 3600 ? data : null;
  const title = el('h3', {}, tr('Neige au sol'));
  const winter = new Date(now * 1000).getMonth() < 5 || new Date(now * 1000).getMonth() > 9;
  if (!found) return winter ? [title, failing ? lost(tr('La hauteur de neige ne se charge pas.')) : note(tr('Lecture…'))] : [];
  if (!found.cm && !winter) return [];
  const { cm, change, away } = found;
  const moved = change === null ? null : !change ? tr('comme hier') : tr(change > 0 ? '{v} cm de plus qu’hier' : '{v} cm de moins qu’hier', { v: number(Math.abs(change)) });
  return [title, facts([[tr('Station à {km} km', { km: number(away) }), `${number(cm)} cm`, moved]]), note(tr('Mesure automatique. Le vent et le tassement la changent aussi : ce n’est pas la neige tombée.'))];
}

const CHANCES = { none: () => tr('peu probables'), low: () => tr('possibles, bas vers le nord'), high: () => tr('possibles, haut dans le ciel') };
function aurora({ nights, needed }, now) {
  const title = el('h3', {}, tr('Aurores boréales'));
  if (!nights) return [title, lost(tr('La prévision des aurores ne se charge pas.'))];
  const rows = nights.map(({ t, kp, chance, clouds }) => [tr('Nuit de {day}', { day: dayName(t - 43200) }), CHANCES[chance](),
    [tr('Kp {v}', { v: number(kp, 1) }), tr('surtout {when}', { when: whenText(Math.round(t / 3600) * 3600, now) }), ...(clouds === null ? [] : [tr('nuages {v} %', { v: number(clouds) })])].join(', ')]);
  return [title, facts(rows), note(tr('Kp va de 0 à 9. Ici, il faut environ {v}, un ciel dégagé et un endroit noir. Prévision de la NOAA, qui change vite.', { v: number(needed) }))];
}

// Nom, pays et page officielle de chaque modèle.
const NAMES = [
  ['GEM', () => tr('Canada'), `https://eccc-msc.github.io/open-data/${lang === 'fr' ? 'fr' : 'en'}/msc-data/nwp_gdps/readme_gdps/`],
  ['ECMWF', () => tr('Europe'), 'https://www.ecmwf.int/en/forecasts'],
  ['GFS', () => tr('États-Unis'), 'https://www.emc.ncep.noaa.gov/emc/pages/numerical_forecast_systems/gfs.php'],
  ['ICON', () => tr('Allemagne'), 'https://www.dwd.de/EN/research/weatherforecasting/num_modelling/01_num_weather_prediction_modells/icon_description.html'],
];
function models({ models: found }) {
  const title = el('h3', {}, tr('Les modèles sont-ils d’accord ?'));
  if (!found?.days.length) return [title, lost(tr('La comparaison des modèles ne se charge pas.'))];
  const { days, models: rows } = found;
  const cell = (v, decimals = 0) => (v === null ? '–' : number(Math.round(v * 10 ** decimals) / 10 ** decimals || 0, decimals));
  const gap = days.map((_, i) => { const all = rows.map((row) => row[i]).filter((v) => v !== null); return all.length > 1 ? Math.max(...all) - Math.min(...all) : null; });
  return [title, note(tr('Température prévue vers {hour}, en °C.', { hour: new Date(days[0] * 1000).toLocaleTimeString(locale, { hour: 'numeric' }) })),
    el('table', { class: 'models' }, el('thead', {}, el('tr', {}, el('td'), ...days.map((t) => el('th', { scope: 'col' }, weekday(t))))),
      el('tbody', {}, ...rows.map((row, i) => el('tr', {}, el('th', { scope: 'row' }, el('a', { class: 'out', href: NAMES[i][2], rel: 'noopener' }, NAMES[i][0], icon('out')), ' ', el('span', { class: 'when' }, NAMES[i][1]())), ...row.map((v) => el('td', {}, cell(v)))))),
      el('tfoot', {}, el('tr', {}, el('th', { scope: 'row' }, tr('Écart')), ...gap.map((v) => el('td', {}, cell(v, 1)))))),
    note(tr('Quatre calculs pour la même heure. Un petit écart : la prévision est solide. Un grand écart : elle peut encore changer.'))];
}
