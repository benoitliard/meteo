// Vent et météo au quai, en haut de l'onglet Fleuve.
import { parseWharfAir } from './api.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { ageText, directionName, number } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';

const LATE = 20 * 60; // s sans lecture de la page de la Ville : trois lectures manquées
const FROZEN = 3 * 3600; // s sans aucun changement : la station est sans doute arrêtée
const box = document.getElementById('wharf');
const source = createSource({ key: 'quai-v1', load: get('api/wharf', parseWharfAir), every: 2 * 60, stamp: (data) => data.now });

const degrees = (v) => `${number(v)}°`;
const tile = (name, label, value, detail = '') => el('div', {}, icon(name), el('dt', {}, label), el('dd', {}, el('b', {}, value), el('span', {}, detail)));

export const warm = warmer(source);
export const show = createView([source], () => paint(box, () => [
  el('div', { class: 'head' }, el('h2', {}, tr('Au quai en ce moment'))), ...content(Date.now() / 1000)]));

function content(now) {
  const { data, failing } = source.state;
  if (!data) return [failing ? trouble(source, 'quai', tr('Météo au quai indisponible pour le moment.')) : waiting(tr('Lecture de la station du quai…'), 200)];
  const { air, since, read } = data;
  if (!air || read === null) return [el('p', { class: 'when warn' }, tr('Météo au quai indisponible pour le moment.'))];
  const late = now - read > LATE;
  const frozen = now - since > FROZEN;
  const { temp, feels, low, high, wind, from, humidity } = air;
  const knots = tr('{v} nœuds', { v: number(wind / 1.852) });
  return [
    ...(failing ? [trouble(source, 'quai', tr('Serveur injoignable. Dernières données connues.'))] : []),
    frozen ? el('p', { class: 'when warn' }, tr('Aucun changement depuis {age} : la station du quai est peut-être arrêtée.', { age: ageText(now - since) }))
      : el('p', { class: `when${late ? ' warn' : ''}` }, tr(late ? 'Ancienne mesure de la Ville, lue il y a {age}' : 'Station météo de la Ville, lue il y a {age}', { age: ageText(now - read) })),
    el('dl', { id: 'wharf-tiles', ...(late || frozen ? { class: 'old' } : {}) },
      tile('wind', tr('Vent'), `${number(wind)} km/h`, [wind > 0 && from !== null ? directionName(from) : '', knots].filter(Boolean).join(', ')),
      tile('temperature', tr('Température de l’air'), degrees(temp), feels === null ? '' : tr('ressenti {v}°', { v: number(feels) })),
      tile('humidity', tr('Humidité'), `${number(humidity)} %`),
      ...(low === null || high === null ? [] : [tile('temperature', tr('Aujourd’hui'), tr('{low}° à {high}°', { low: number(low), high: number(high) }))])),
  ];
}
