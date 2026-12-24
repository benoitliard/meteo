// Marées, dans l'onglet Fleuve : prédictions et mesures du Service hydrographique du Canada.
import { parseTides } from './api.js';
import { createView, paint, replace, trouble, waiting } from './block.js';
import { createChart, el, icon } from './chart.js';
import { ageText, number } from './format.js';
import { createSource, get } from './source.js';
import { dayWord, tideState } from './tide.js';

const HOUR = 3600;
const $ = (id) => document.getElementById(id);
const metres = (v) => `${number(v, 1)} m`;
const seconds = () => Date.now() / 1000;
const clock = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayClock = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const source = createSource({ key: 'marees-v2', load: get('api/tides', parseTides), every: 60, stamp: (data) => data.now ?? null });
let hovering = false;
let charts = [];
let drawn = null; // données dessinées
let drawnAt = 0;

export const show = createView([source], () => {
  const { data, failing } = source.state;
  paint($('tides-notice'), () => (failing
    ? [trouble(source, 'marees', data ? 'Serveur injoignable. Dernières données connues.' : 'Marées indisponibles pour le moment.')] : []));
  const box = $('tide-stations');
  if (!data) return paint(box, () => (failing ? [] : [waiting('Lecture des marées…', 420)]));
  if (!data.stations.length) return paint(box, () => [el('p', { class: 'when' }, 'Aucune donnée de marée pour le moment.')]);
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
    return el('section', { class: 'station tide' }, el('h3', {}, station.name ?? 'Station'), el('p', { class: 'when warn' }, 'Cette station ne peut pas être affichée pour le moment.'));
  }
}

function card(station) {
  const now = seconds();
  const state = tideState(station, now);
  return el('section', { class: 'station tide' },
    el('h3', {}, station.name),
    el('p', { class: 'place' }, station.observed
      ? `Prédiction et mesure, station ${station.code}, à environ 8 km de Cap-aux-Corbeaux`
      : `Prédiction seulement, station ${station.code}`),
    ...summary(station, state, now),
    ...(station.observed ? measured(station, state.measure, now) : []),
    ...(station.predicted.length ? [chartOf(station, now)] : []));
}

function summary(station, { rising, height, next }, now) {
  if (rising === null) {
    return [el('p', { class: 'when warn' }, station.failing || source.state.failing || station.predicted.length ? 'Prédictions indisponibles pour le moment.' : 'Première lecture des prédictions en cours.')];
  }
  return [
    el('p', { class: 'direction' }, icon(rising ? 'rising' : 'falling'), rising ? 'La marée monte' : 'La marée baisse'),
    ...(height === null ? [] : [el('p', { class: 'when' }, `Hauteur prédite maintenant : ${metres(height)}`)]),
    el('dl', { class: 'next' }, ...next.map(({ t, v, high }) => el('div', {},
      el('dt', {}, high ? 'Pleine mer' : 'Basse mer'),
      el('dd', {}, clock.format(t * 1000)),
      el('dd', { class: 'detail' }, `${dayWord(t, now)}, ${metres(v)}`)))),
  ];
}

function measured(station, measure, now) {
  if (!measure) return [el('p', { class: 'when warn' }, station.measureFailing ? 'Mesure illisible pour le moment.' : 'Aucune mesure reçue.')];
  const { t, v, gap, old } = measure;
  const age = `il y a ${ageText(now - t)}`;
  if (old) return [el('p', { class: 'when warn' }, `Mesure ancienne : ${metres(v)}, ${dayClock.format(t * 1000)}, ${age}`)];
  const cm = Math.round(Math.abs(gap ?? 0) * 100);
  const compared = gap === null ? 'Écart avec la prédiction inconnu'
    : cm < 5 ? 'Conforme à la prédiction' : `${cm} cm ${gap > 0 ? 'de plus' : 'de moins'} que la prédiction`;
  return [
    el('p', { class: 'state' }, compared),
    el('p', { class: 'when' }, `Niveau mesuré : ${metres(v)} à ${clock.format(t * 1000)}, ${age}`),
  ];
}

function chartOf(station, now) {
  const [from, to] = station.observed ? [now - 24 * HOUR, now + 24 * HOUR] : [now - 6 * HOUR, now + 42 * HOUR];
  const levels = new Map(station.measured);
  const rows = station.predicted.filter(([t]) => t >= from && t <= to)
    .map(([t, v]) => ({ t, end: t, predicted: v, measured: levels.get(t) ?? null, label: dayClock.format(t * 1000) }));
  const series = [{ key: 'predicted', label: 'Prédiction', color: 'orange' }];
  if (station.observed) series.push({ key: 'measured', label: 'Mesure', color: 'blue' });
  const chart = createChart({ id: `maree-${station.id}`, icon: 'river', title: '48 heures', unit: 'm', decimals: 2, minSpan: 1, now, series, rows, summary: 'Prédiction' },
    { from, to, step: 900, hours: 48 }, (t) => { hovering = t !== null; chart.show(t); });
  charts.push(chart);
  return chart.card;
}

new ResizeObserver(() => charts.forEach((chart) => chart.draw())).observe($('tide-stations'));
