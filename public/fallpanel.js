// Ce qui est tombé : carte de l'onglet Météo. Chaque station d'Environnement Canada, avec sa distance et son altitude.
import { createView, paint, trouble, waiting } from './block.js';
import { el } from './chart.js';
import { currentFallen, parseFallen, riseOf } from './fallen.js';
import { number, whenText } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';

const FELL = 3; // cm : une plus petite baisse ne mérite pas un mot
const box = document.getElementById('fallen');
const source = createSource({ load: get('api/fallen', parseFallen), every: 15 * 60 });
export const show = createView([source], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Ce qui est tombé'))), ...content()]));

const MOSTLY = { snow: tr('surtout de la neige'), rain: tr('surtout de la pluie'), mix: tr('neige et pluie') };
const tied = (text) => text.replace(/(\d) (?=\S)/g, '$1\u00a0').replaceAll(' :', '\u00a0:').replace('« + »', '«\u00a0+\u00a0»'); // un nombre reste avec son unité
const amount = (v) => `${number(v, v !== null && v < 10 && v % 1 ? 1 : 0)} mm`;
const cell = (main, small) => el('td', {}, el('b', { dir: 'auto' }, main), ...(small ? [el('small', { dir: 'auto' }, small)] : []));
function row({ name, height, away, snow, water }, snowy, now) {
  const far = tr('à {km} km', { km: number(away) });
  const rise = snow && riseOf(snow);
  const more = [height === null ? far : tr('{far}, altitude {m} m', { far, m: number(height) }), water?.mostly && MOSTLY[water.mostly],
    snow?.top && snow.top.v - snow.left >= FELL && tr('neige au plus haut {when}', { when: whenText(snow.top.t, now) })].filter(Boolean);
  return el('tr', {}, el('th', { scope: 'row' }, name, ...more.map((text) => el('small', {}, tied(text)))),
    ...(!snowy ? [] : [snow ? cell(rise === null ? '–' : `${rise >= 0.5 ? '\u200e+' : ''}${number(rise)} cm`, tr('reste {v} cm', { v: number(snow.left) })) : cell('–')]),
    water ? cell(amount(water.values[1]), tied(tr('24 h : {v}', { v: amount(water.values[0]) }))) : cell('–'));
}
function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  const stations = currentFallen(data, now);
  if (!stations.length) return [failing || data ? trouble(source, 'tombé', tr('Les mesures de neige sont indisponibles pour le moment.')) : waiting(tr('Lecture…'), 260)];
  const snowy = stations.some(({ snow }) => snow && (snow.left > 0 || riseOf(snow) > 0)); // l'été, la colonne ne dirait rien
  return [el('table', { class: 'fallen' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, el('span', { class: 'sr' }, tr('Station'))), ...(snowy ? [el('th', { scope: 'col' }, tr('Neige au sol'), el('small', {}, tr('en 48 h')))] : []), el('th', { scope: 'col' }, tr('Eau tombée'), el('small', {}, tr('en 48 h'))))),
    el('tbody', {}, ...stations.map((one) => row(one, snowy, now)))),
  el('p', { class: 'when note' }, tr('Aucune de ces stations n’est à Baie-Saint-Paul. Il tombe souvent plus de neige en altitude que dans la vallée.')),
  el('p', { class: 'when note' }, tied(tr('Mesuré {when} par Environnement Canada. L’eau comprend la neige fondue. « + » : la plus forte hausse de la neige au sol. Mesures approximatives : le vent déplace la neige, et les appareils en captent moins.', { when: whenText(Math.max(...stations.map(({ end }) => end)), now) })))];
}
