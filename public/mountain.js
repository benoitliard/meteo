// Stations météo de la Ville en montagne, dans l'onglet Météo.
import { airState, parseMountain } from './api.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el } from './chart.js';
import { ageText, directionName, number } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';

// Noms propres : jamais traduits.
const NAMES = {
  'seminaire-lac-a-foin': ['Lac-à-Foin', 'rivière du Bras-Nord-Ouest'],
  'lac-double': ['Lac Double', 'rivière des Mares'],
  'grands-jardins': ['Parc des Grands-Jardins', 'rivière Gros-Bras'],
};
const box = document.getElementById('mountain');
const source = createSource({ key: 'montagne-v1', load: get('api/mountain', parseMountain), every: 5 * 60, stamp: (data) => data.now });

export const warm = warmer(source);
export const show = createView([source], () => paint(box, () => [
  el('div', { class: 'head' }, el('h2', {}, tr('En montagne'))), ...content(Date.now() / 1000)]));

function content(now) {
  const { data, failing } = source.state;
  if (!data) return [failing ? trouble(source, 'montagne', tr('Stations en montagne indisponibles pour le moment.')) : waiting(tr('Lecture des stations en montagne…'), 300)];
  const known = data.stations.filter(({ id }) => id in NAMES);
  // La même page donne toutes les stations : la plus récente lecture vaut pour celles qui répondent.
  const read = Math.max(...known.map((station) => station.read ?? -Infinity));
  return [
    ...(failing ? [trouble(source, 'montagne', tr('Serveur injoignable. Dernières données connues.'))] : []),
    ...(Number.isFinite(read) ? [el('p', { class: 'when' }, tr('Stations météo de la Ville, lues il y a {age}', { age: ageText(now - read) }))] : []),
    ...known.map((station) => row(station, now)),
  ];
}

function row(station, now) {
  const [name, river] = NAMES[station.id];
  const { air, since, read } = station;
  const state = air && airState(station, now);
  const basin = el('p', { class: 'place' }, tr('Bassin versant : {river}', { river }));
  if (!air) return el('section', { class: 'station' }, el('h3', {}, name), basin, el('p', { class: 'when warn' }, tr('Aucune mesure en ce moment.')));
  const { temp, feels, low, high, wind, from, humidity } = air;
  const degrees = (v) => `${number(v)}°`;
  const parts = [
    `${tr('Vent')} ${number(wind)} km/h${wind > 0 && from !== null ? ` ${directionName(from)}` : ''}`,
    ...(feels === null ? [] : [tr('ressenti {v}°', { v: number(feels) })]),
    tr('humidité {v} %', { v: number(humidity) }),
  ];
  return el('section', { class: `station${state ? ' old' : ''}` },
    el('div', { class: 'row' }, el('h3', {}, name), el('b', { class: 'level' }, degrees(temp))),
    basin,
    el('p', {}, parts.join(', ')),
    ...(low === null || high === null ? [] : [el('p', { class: 'when' }, tr('Aujourd’hui : {low}° à {high}°', { low: number(low), high: number(high) }))]),
    ...(state === 'late' ? [el('p', { class: 'when warn' }, tr('Ancienne mesure de la Ville, lue il y a {age}', { age: ageText(now - read) }))] : []),
    ...(state === 'frozen' ? [el('p', { class: 'when warn' }, tr('Aucun changement depuis {age} : la station est peut-être arrêtée.', { age: ageText(now - since) }))] : []));
}
