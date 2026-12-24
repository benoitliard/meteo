// Marées, dans l'onglet Fleuve : prédictions et mesures du Service hydrographique du Canada.
import { createChart, el, icon } from './chart.js';
import { ageText, number } from './format.js';
import { dayWord, tideState } from './tide.js';

const REFRESH = 60_000;
const HOUR = 3600;
const CACHE = 'marees-v1';
const $ = (id) => document.getElementById(id);
const metres = (v) => `${number(v, 1)} m`;
const seconds = () => Date.now() / 1000;
const clock = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayClock = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

let active = false;
let data = null;
let offline = false;
let hovering = false;
let charts = [];

export function showTides(visible) {
  if (visible === active) return;
  active = visible;
  hovering = false;
  if (!visible) return;
  if (!data) {
    try { data = JSON.parse(localStorage.getItem(CACHE)); } catch { localStorage.removeItem(CACHE); }
  }
  render();
  load();
}

async function load() {
  try {
    const response = await fetch('api/tides');
    if (!response.ok) throw new Error(response.status);
    data = await response.json();
    offline = false;
    localStorage.setItem(CACHE, JSON.stringify(data));
  } catch {
    offline = true;
  }
  if (active) render();
}

function render() {
  const notice = $('tides-notice');
  const text = offline ? `Serveur injoignable.${data ? ' Dernières données connues.' : ''}` : '';
  notice.hidden = !text;
  if (notice.textContent !== text) notice.textContent = text;
  if (!data || hovering) return; // pas de nouveau dessin sous le doigt
  const open = charts.map((chart) => chart.card.querySelector('details')?.open);
  charts = [];
  $('tide-stations').replaceChildren(...data.stations.map(card));
  charts.forEach((chart, i) => {
    chart.draw();
    const details = chart.card.querySelector('details');
    if (open[i] && details) details.open = true;
  });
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
    return [el('p', { class: 'when warn' }, station.failing ? 'Prédictions illisibles pour le moment.' : 'Première lecture des prédictions en cours.')];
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
  const chart = createChart({ icon: 'river', title: '48 heures', unit: 'm', decimals: 2, minSpan: 1, now, series, rows, summary: 'Prédiction' },
    { from, to, step: 900, hours: 48 }, (t) => { hovering = t !== null; chart.show(t); });
  charts.push(chart);
  return chart.card;
}

new ResizeObserver(() => charts.forEach((chart) => chart.draw())).observe($('tide-stations'));
setInterval(() => { if (active && !document.hidden) load(); }, REFRESH);
document.addEventListener('visibilitychange', () => { if (active && !document.hidden) load(); });
