// Marées, dans l'onglet Fleuve : prédictions et mesures du Service hydrographique du Canada.
import { parseTides } from './api.js';
import { createView, paint, replace, trouble, waiting, warmer } from './block.js';
import { createChart, el, icon } from './chart.js';
import { ageText, atTime, clock, dayClock, number } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';
import { dayWord, measureAt, tideState } from './tide.js';

const HOUR = 3600;
const $ = (id) => document.getElementById(id);
const metres = (v) => `${number(v, 1)} m`;
const seconds = () => Date.now() / 1000;

const source = createSource({ key: 'marees-v2', load: get('api/tides', parseTides), every: 60, stamp: (data) => data.now ?? null });
let hovering = false;
let charts = [];
let drawn = null; // données dessinées
let drawnAt = 0;

export const warm = warmer(source);
export const show = createView([source], () => {
  const { data, failing } = source.state;
  paint($('tides-notice'), () => (failing
    ? [trouble(source, 'marees', tr(data ? 'Serveur injoignable. Dernières données connues.' : 'Marées indisponibles pour le moment.'))] : []));
  const box = $('tide-stations');
  if (!data) return paint(box, () => (failing ? [] : [waiting(tr('Lecture des marées…'), 420)]));
  if (!data.stations.length) return paint(box, () => [el('p', { class: 'when' }, tr('Aucune donnée de marée pour le moment.'))]);
  // Pas de nouveau dessin sous le doigt. Les heures et la hauteur avancent chaque minute, même sans réseau.
  if ((hovering && drawn) || (data === drawn && seconds() - drawnAt < 60)) return;
  drawn = data;
  drawnAt = seconds();
  charts = [];
  replace(box, data.stations.map(safeCard));
  charts.forEach((chart) => chart.draw());
});

/** Une station imprévue n'abîme que sa carte. */
function safeCard(station) {
  try {
    return card(station);
  } catch (error) {
    console.warn('Affichage :', error);
    return el('section', { class: 'station tide' }, el('h3', {}, station.name ?? tr('Station')), el('p', { class: 'when warn' }, tr('Cette station ne peut pas être affichée pour le moment.')));
  }
}

function card(station) {
  const now = seconds();
  const state = tideState(station, now);
  return el('section', { class: 'station tide' },
    el('h3', {}, station.name),
    el('p', { class: 'place' }, tr(station.city ? 'Prédiction : station {code}. Mesure : station de la Ville, au quai de Baie-Saint-Paul.' : station.observed
      ? 'Prédiction et mesure, station {code}, à environ 8 km de Cap-aux-Corbeaux' : 'Prédiction seulement, station {code}', { code: station.code })),
    ...summary(station, state, now),
    ...(station.observed || station.city ? measured(station, state.measure, now) : []),
    ...(station.predicted.length ? [chartOf(station, now)] : []));
}

function summary(station, { rising, height, next }, now) {
  if (rising === null) {
    return [el('p', { class: 'when warn' }, tr(station.failing || source.state.failing || station.predicted.length ? 'Prédictions indisponibles pour le moment.' : 'Première lecture des prédictions en cours.'))];
  }
  return [
    el('p', { class: 'direction' }, icon(rising ? 'rising' : 'falling'), tr(rising ? 'La marée monte' : 'La marée baisse')),
    ...(height === null ? [] : [el('p', { class: 'when' }, tr('Hauteur prédite maintenant : {v}', { v: metres(height) }))]),
    el('dl', { class: 'next' }, ...next.map(({ t, v, high }) => el('div', {},
      el('dt', {}, tr(high ? 'Pleine mer' : 'Basse mer')),
      el('dd', {}, clock(t)),
      el('dd', { class: 'detail' }, `${dayWord(t, now)}, ${metres(v)}`)))),
  ];
}

function measured(station, measure, now) {
  if (station.doubtful) return [el('p', { class: 'when warn' }, tr('Mesure du quai douteuse en ce moment : la sonde ne suit pas la marée.'))];
  if (!measure) return [el('p', { class: 'when warn' }, tr(station.measureFailing ? 'Mesure illisible pour le moment.' : 'Aucune mesure reçue.'))];
  const { t, v, gap, old } = measure;
  const age = ageText(now - t);
  if (old) return [el('p', { class: 'when warn' }, tr('Mesure ancienne : {v}, {when}, il y a {age}', { v: metres(v), when: dayClock(t), age }))];
  const cm = Math.round(Math.abs(gap ?? 0) * 100);
  const compared = gap === null ? tr('Écart avec la prédiction inconnu')
    : cm < 5 ? tr('Conforme à la prédiction') : tr(gap > 0 ? '{cm} cm de plus que la prédiction' : '{cm} cm de moins que la prédiction', { cm });
  return [
    el('p', { class: 'state' }, compared),
    el('p', { class: 'when' }, tr('Niveau mesuré : {v} {when}, il y a {age}', { v: metres(v), when: atTime(t), age })),
  ];
}

function chartOf(station, now) {
  const compared = station.observed || (station.city && station.measured.length > 0);
  const [from, to] = compared ? [now - 24 * HOUR, now + 24 * HOUR] : [now - 6 * HOUR, now + 42 * HOUR];
  const rows = station.predicted.filter(([t]) => t >= from && t <= to)
    .map(([t, v]) => ({ t, end: t, predicted: v, measured: measureAt(station.measured, t), label: dayClock(t) }));
  const series = [{ key: 'predicted', label: tr('Prédiction'), color: 'ink' }];
  if (compared) series.push({ key: 'measured', label: tr('Mesure'), color: 'water' });
  const chart = createChart({ id: `maree-${station.id}`, title: tr('48 heures'), unit: 'm', decimals: 2, minSpan: 1, now, series, rows, summary: tr('Prédiction') },
    { from, to, step: 900, hours: 48 }, (t) => { hovering = t !== null; chart.show(t); });
  charts.push(chart);
  return chart.card;
}

new ResizeObserver(() => charts.forEach((chart) => chart.draw())).observe($('tide-stations'));
