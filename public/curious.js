// Pour les curieux, dans l'onglet Météo : records du jour, neige au sol et comparaison des modèles.
import { city } from './city.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { loadGround, loadRecords, today } from './climate.js';
import { hourText, number, weekday } from './format.js';
import { lang, locale, tr } from './lang.js';
import { facts, lost, note, source } from './night.js';
import { createSource } from './source.js';

const box = document.getElementById('curious');

const records = createSource({ key: 'records', load: loadRecords, every: 6 * 3600 });
const ground = createSource({ key: 'neige-sol', load: loadGround, every: 3600, stamp: (data) => data.t });

export const warm = warmer(records, ground);
export const show = createView([records, ground], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Pour les curieux'))), ...content()]), [source, city]);

function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  return [
    ...recordsPart(records.state, now), ...groundPart(ground.state, now),
    ...(data ? [...(failing ? [trouble(source, 'curieux', tr('Serveur injoignable. Dernières données connues.'))] : []), ...models(data)]
      : [failing ? trouble(source, 'curieux', tr('La comparaison des modèles est indisponible pour le moment.')) : waiting(tr('Lecture…'), 400)]),
  ];
}

function recordsPart({ data, failing }, now) {
  const found = data?.day === today(now) ? data : null; // ceux d'hier ne valent plus
  const title = el('h3', {}, tr('Records du {date}', { date: new Date(now * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'long' }) }));
  if (!found) return [title, failing ? lost(tr('Les records sont indisponibles pour le moment.')) : note(tr('Lecture…'))];
  if (found.none) return [title, note(tr('Aucune station proche n’a de records.'))];
  const row = (name, one, unit) => (one ? [[name, `${number(one.value, one.value % 1 ? 1 : 0)} ${unit}`, tr('en {year}', { year: String(one.year) })]] : []);
  return [title, facts([...row(tr('Le plus chaud'), found.high, '°C'), ...row(tr('Le plus froid'), found.low, '°C'), ...row(tr('Le plus de neige'), found.snow, 'cm')]),
    ...nearRecord(found.high, now), note(found.since ? tr('Stations de Baie-Saint-Paul suivies par Environnement Canada, depuis {year}.', { year: String(found.since) }) : tr('Stations de Baie-Saint-Paul suivies par Environnement Canada.'))];
}

/** Le maximum prévu aujourd'hui touche-t-il le record ? Le soir, le bulletin ne donne plus le maximum du jour. */
function nearRecord(high, now) {
  const { data } = city.state;
  const forecast = data && today(data.issued) === today(now) && now - data.issued < 12 * 3600 ? data.days[0]?.day?.temp ?? null : null;
  if (!high || forecast === null || forecast < high.value - 1) return [];
  return [el('p', { class: 'wind-now' }, tr(forecast >= high.value ? 'Prévu aujourd’hui : {v} °C. Le record de chaleur peut tomber.' : 'Prévu aujourd’hui : {v} °C. C’est tout près du record de chaleur.', { v: number(forecast) }))];
}

function groundPart({ data, failing }, now) {
  const found = data && now - data.t < 6 * 3600 ? data : null;
  const title = el('h3', {}, tr('Neige au sol'));
  const winter = new Date(now * 1000).getMonth() < 5 || new Date(now * 1000).getMonth() > 9;
  if (!found) return winter ? [title, failing ? lost(tr('La hauteur de neige est indisponible pour le moment.')) : note(tr('Lecture…'))] : [];
  if (!found.cm && !winter) return [];
  const { cm, change, away } = found;
  const moved = change === null ? null : !change ? tr('comme hier') : tr(change > 0 ? '{v} cm de plus qu’hier' : '{v} cm de moins qu’hier', { v: number(Math.abs(change)) });
  return [title, facts([[tr('Station à {km} km', { km: number(away) }), `${number(cm)} cm`, moved]]), note(tr('Mesure automatique. Le vent et le tassement la changent aussi : ce n’est pas la neige tombée.'))];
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
  if (!found?.days.length) return [title, lost(tr('La comparaison des modèles est indisponible pour le moment.'))];
  const { days, models: rows, rains } = found;
  const cell = (v, decimals = 0) => (v === null ? '–' : number(Math.round(v * 10 ** decimals) / 10 ** decimals || 0, decimals));
  const gapOf = (list) => days.map((_, i) => { const all = list.map((row) => row[i]).filter((v) => v !== null); return all.length > 1 ? Math.max(...all) - Math.min(...all) : null; });
  const hour = (t) => hourText(new Date(t * 1000).getHours());
  /** `full` : avec le pays et le lien ; le second tableau répète seulement les noms. */
  const table = (label, list, full, decimals) => el('table', { class: 'models', 'aria-label': label }, el('thead', {}, el('tr', {}, el('td'), ...days.map((t) => el('th', { scope: 'col' }, weekday(t))))),
    el('tbody', {}, ...list.map((row, i) => el('tr', {}, el('th', { scope: 'row' }, ...(full ? [el('a', { class: 'out', href: NAMES[i][2], rel: 'noopener' }, NAMES[i][0], icon('out')), ' ', el('span', { class: 'when' }, NAMES[i][1]())] : [NAMES[i][0]])), ...row.map((v) => el('td', {}, cell(v)))))),
    el('tfoot', {}, el('tr', {}, el('th', { scope: 'row' }, tr('Écart')), ...gapOf(list).map((v) => el('td', {}, cell(v, decimals))))));
  return [title, note(tr('Température prévue vers {hour}, en °C.', { hour: hour(days[0]) })), table(tr('Comparaison des modèles'), rows, true, 1),
    ...(rains?.some((row) => row.some((v) => v !== null)) ? [note(tr('Pluie et neige fondue, en mm, de {hour} à la même heure le lendemain. Pour la neige, 1 mm donne environ 1 cm.', { hour: hour(days[0] - 6 * 3600) })),
      table(tr('Comparaison des précipitations'), rains, false, 0)] : []),
    note(tr('Quatre calculs pour la même heure. Un petit écart : la prévision est solide. Un grand écart : elle peut encore changer.'))];
}
