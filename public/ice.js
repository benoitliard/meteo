// Glaces du fleuve, dans l'onglet Fleuve : bulletin de la Garde côtière canadienne, en mots simples.
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el } from './chart.js';
import { ICE_LIFE, ICE_OLD, iceWords, parseIceView } from './cover.js';
import { ageText, whenText } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';

const box = document.getElementById('ice');
const ice = createSource({ key: 'glaces-v1', load: get('api/ice', parseIceView), every: 15 * 60, stamp: (data) => data.now });

export const warm = warmer(ice);
export const show = createView([ice], () => paint(box, () => [
  el('div', { class: 'head' }, el('h2', {}, tr('Glaces'))), ...bulletin(Date.now() / 1000),
  el('p', {}, el('a', { href: '#radar/glaces' }, tr('Voir les glaces prévues sur la carte'))),
]));

function bulletin(now) {
  const { data, failing } = ice.state;
  if (!data) return [failing ? trouble(ice, 'glaces', tr('Bulletin des glaces indisponible pour le moment.')) : waiting(tr('Lecture du bulletin des glaces…'), 90)];
  const found = data.bulletin;
  if (!found && data.failing) return [el('p', { class: 'when warn' }, tr('Bulletin des glaces indisponible pour le moment.'))];
  if (!found || now - found.issued > ICE_LIFE) return [el('p', { class: 'when' }, tr('Aucun bulletin récent. La Garde côtière en publie de décembre à avril.'))];
  const { headline, details } = iceWords(found);
  const old = now - found.issued > ICE_OLD;
  return [
    el('p', { class: 'direction' }, tr(headline)),
    ...(details.length ? [el('p', {}, details.map((text) => tr(text)).join(' '))] : []),
    el('p', {}, tr('Ne marche pas sur les glaces du fleuve : la marée les déplace.')),
    ...(data.failing ? [el('p', { class: 'when warn' }, tr('Le dernier bulletin n’a pas pu être lu. L’état des glaces a peut-être changé.'))] : []),
    el('p', { class: `when${old ? ' warn' : ''}` }, old ? tr('Bulletin ancien, publié il y a {age}', { age: ageText(now - found.issued) })
      : tr('Garde côtière canadienne, publié {when}', { when: whenText(found.issued, now) })),
    el('p', { class: 'when' }, tr('Secteur du bulletin : de {from} à {to}', found)),
  ];
}
