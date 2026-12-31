// Tendance sur 14 jours : carte de l'onglet Météo, sous « Prochains jours ». Même graphique et mêmes chiffres que meteosimple.org.
import { createView, paint, trouble, waiting } from './block.js';
import { el } from './chart.js';
import { whenText } from './format.js';
import { currentFortnight, parseFortnight } from './fortnight.js';
import { lang, tr } from './lang.js';
import { createSource, get } from './source.js';

const box = document.getElementById('fortnight');
const source = createSource({ load: get(`api/fortnight?lang=${lang}`, parseFortnight), every: 15 * 60 });
export const show = createView([source], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Tendance sur 14 jours'))), ...content()]));

const CLASSES = { hours: 'strip', 'chart trend': 'trend', 'soft small': 'when note', 'keys soft small': 'when note keys' };
const build = (node) => {
  if (!Array.isArray(node)) return node;
  const [name, attributes, ...children] = node;
  const kind = CLASSES[attributes.class] ?? attributes.class;
  return el(name, { ...attributes, ...(kind ? { class: kind } : {}), ...(kind === 'strip' ? { 'data-keep': 'quatorze' } : {}) }, ...children.map(build));
};
function content() {
  const now = Date.now() / 1000;
  const known = currentFortnight(source.state.data, now);
  if (!known) return [source.state.failing || source.state.data ? trouble(source, 'quatorze', tr('La tendance est indisponible pour le moment.')) : waiting(tr('Lecture…'), 420)];
  return [...known.nodes.map(build), el('p', { class: 'when note' }, tr('Lu {when} sur meteosimple.org.', { when: whenText(known.read, now) }))];
}
