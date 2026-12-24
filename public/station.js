// Onglet Météo : mesures de la station.
import { parseWeather } from './api.js';
import { onTick, paint, replace, trouble, waiting } from './block.js';
import { createChart, el, icon, skyIcon } from './chart.js';
import { ageText, number, whenText } from './format.js';
import { createSource, get } from './source.js';

const STALE = 15 * 60; // secondes sans nouvelle lecture avant d'avertir
const LOW_BATTERY = 'Pile faible dans la station.';
const $ = (id) => document.getElementById(id);
const DIRECTIONS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];

let hours = 24;
let charts = [];
let hovering = false;
let shownHours = null;
let drawn = null; // réponse déjà dessinée
let broken = false; // une donnée imprévue a interrompu le dessin
let active = false;

const spanOf = (history) => Math.round((history.to - history.from) / 3600);
const source = createSource({
  key: 'meteo-v3', every: 60, stamp: (data) => data.history?.to ?? null,
  load: get(() => `api/weather?hours=${hours}`, parseWeather),
  keep: (data) => data.station !== null && spanOf(data.history) === 24,
});

export function show(visible) {
  if (visible === active) return;
  active = visible;
  if (visible) render();
  source.setActive(visible);
}

function render() {
  if (!active) return;
  const { data, failing, loading } = source.state;
  if (failing && data?.station && !loading) {
    // La période affichée reste celle des données disponibles.
    hours = spanOf(data.history);
    const choice = document.querySelector(`#ranges input[value="${hours}"]`);
    if (choice) choice.checked = true;
  }
  if (!loading) $('charts').classList.remove('loading');
  renderState();
  if (data === drawn) return;
  drawn = data;
  broken = false;
  try {
    if (data?.station) renderMeasures(data);
  } catch (error) {
    console.warn('Affichage :', error);
    broken = true;
    renderState();
  }
}

function renderMeasures(data) {
  const { station, day, history } = data;
  const period = { 24: '24 h', 168: '7 jours', 720: '30 jours' }[spanOf(history)];

  $('temp').textContent = `${number(station.temp_c, 1)}°`;
  $('feels').textContent = station.feels_c === null ? '' : `Ressenti ${number(station.feels_c, 1)}°`;
  $('extremes').replaceChildren(
    el('div', {}, el('dt', {}, 'Max. 24 h'), el('dd', {}, `${number(day.tempMax, 1)}°`)),
    el('div', {}, el('dt', {}, 'Min. 24 h'), el('dd', {}, `${number(day.tempMin, 1)}°`)));

  const trend = day.pressureTrend;
  const trendText = trend === null ? '' : trend > 1 ? ', en hausse' : trend < -1 ? ', en baisse' : ', stable';
  $('tiles').replaceChildren(
    tile('rain', 'Pluie, 24 h', `${number(day.rainTotal, 1)} mm`, `Auj. ${number(station.rain_day_mm, 1)} mm`),
    tile('wind', 'Vent, km/h', windValue(station), `Rafales ${number(station.gust_kmh)}`),
    tile('humidity', 'Humidité', `${number(station.humidity)} %`, `Rosée ${number(station.dewpoint_c, 1)}°`),
    tile('pressure', 'Pression', number(kpa(station.pressure_hpa), 1), `kPa${trendText}`),
    tile('uv', 'Indice UV', number(station.uv), uvText(station.uv)),
    tile('lightning', 'Foudre', number(day.strikeTotal), day.strikeTotal === 1 ? 'éclair, 24 h' : 'éclairs, 24 h'));

  // Pendant la lecture d'un graphique, on ne le redessine pas sous le doigt.
  if (!hovering || shownHours !== spanOf(history)) renderCharts(history, period);
}

function tile(iconName, label, value, detail) {
  return el('div', {}, el('dt', {}, icon(iconName), label), el('dd', {}, value), el('dd', { class: 'detail' }, detail));
}

function windValue(station) {
  const value = el('span', {}, number(station.wind_kmh));
  if (station.wind_dir === null || !station.wind_kmh) return value;
  // wind_dir indique d'où vient le vent ; la flèche montre où il va.
  const name = DIRECTIONS[Math.round(station.wind_dir / 22.5) % 16];
  value.append(` ${name}`, el('svg', { class: 'arrow', viewBox: '0 0 18 18', 'aria-hidden': 'true' },
    el('path', { d: 'M9 1l5 15-5-3.5L4 16z', transform: `rotate(${station.wind_dir + 180} 9 9)` })));
  return value;
}

const kpa = (hpa) => (hpa === null ? null : hpa / 10);
const uvText = (uv) => (uv === null ? '' : uv < 3 ? 'Faible' : uv < 6 ? 'Modéré' : uv < 8 ? 'Élevé' : uv < 11 ? 'Très élevé' : 'Extrême');

/** Tout ce qui dépend de l'heure ou de l'état de la lecture. */
function renderState() {
  const { data, failing, loading } = source.state;
  const now = Date.now() / 1000;
  const station = data?.station;
  for (const id of ['now', 'extremes', 'tiles', 'ranges', 'charts', 'measures-title', 'updated']) $(id).hidden = !station;
  paint($('station-state'), () => {
    const messages = [];
    if (data?.demo) messages.push(el('p', {}, 'Données simulées'));
    if (broken) messages.push(el('p', {}, 'Certaines mesures ne peuvent pas être affichées pour le moment.'));
    if (failing) messages.push(trouble(source, 'station', station ? 'Station injoignable. Dernières mesures connues.' : 'Mesures de la station indisponibles pour le moment.'));
    else if (!data) return [waiting('Lecture de la station…', 330)];
    else if (!station) messages.push(el('p', {}, 'En attente de la première lecture du hub.'));
    if (station) {
      if (now - station.lastSeen > STALE && !failing) messages.push(el('p', {}, `Aucune lecture depuis ${ageText(now - station.lastSeen)}. Vérifie le hub et la station.`));
      if (/low/i.test(station.battery || '')) messages.push(el('p', {}, icon('battery'), LOW_BATTERY));
    }
    return messages.length ? [el('div', { class: 'notice' }, ...messages)] : [];
  });
  if (!station) return;
  const age = now - station.lastSeen;
  const old = age > STALE;
  $('now').classList.toggle('old', old);
  $('tiles').classList.toggle('old', old);
  $('origin').textContent = old ? `Ancienne mesure, ${whenText(station.lastSeen, now)}` : 'Mesuré ici';
  $('updated').textContent = `Dernière lecture de la station il y a ${ageText(age)}`;
  // Station muette ou injoignable : l'état du ciel n'est plus connu.
  paint($('sky'), () => skyIcon(old ? null : data.sky));
}

/** Barres de pluie : par heure sur 24 h, par jour local au-delà. */
function rainRows({ from, to, rain }, daily) {
  const rows = [];
  const date = new Date(from * 1000);
  if (daily) date.setHours(0, 0, 0, 0); else date.setMinutes(0, 0, 0);
  const label = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short' });
  while (date / 1000 < to) {
    const t = date / 1000;
    const text = daily ? label.format(date) : `${date.getHours()} h – ${(date.getHours() + 1) % 24} h`;
    if (daily) date.setDate(date.getDate() + 1); else date.setTime(date.getTime() + 3600e3);
    const end = date / 1000;
    rows.push({ t, end, label: text, amount: rain.filter((r) => r.t >= t && r.t < end).reduce((sum, r) => sum + r.amount, 0) });
  }
  return rows;
}

function renderCharts(history, period) {
  const span = spanOf(history);
  shownHours = span;
  const view = { from: history.from, to: history.to, step: history.step, hours: span };
  const format = new Intl.DateTimeFormat('fr-CA', span === 24
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const rows = history.points.map((p) => ({ ...p, end: p.t + history.step, pressure: kpa(p.pressure), label: format.format(p.t * 1000) }));
  const { stats } = history;
  const specs = [
    { icon: 'temperature', title: 'Température', unit: '°C', decimals: 1, minSpan: 4, band: ['tempMin', 'tempMax'], rows,
      series: [{ key: 'temp', label: 'Température', color: 'orange' }] },
    { icon: 'rain', title: span === 24 ? 'Pluie par heure' : 'Pluie par jour', unit: 'mm', decimals: 1, bars: true, floor: 0, minSpan: 2,
      summary: `Total ${period} : ${number(stats.rainTotal, 1)} mm`, rows: rainRows(history, span > 24),
      series: [{ key: 'amount', label: 'Pluie', color: 'blue' }] },
    { icon: 'wind', title: 'Vent', unit: 'km/h', decimals: 0, floor: 0, minSpan: 10, rows,
      series: [{ key: 'wind', label: 'Moyen', color: 'aqua' }, { key: 'gust', label: 'Rafales', color: 'yellow' }] },
    { icon: 'humidity', title: 'Humidité', unit: '%', decimals: 0, floor: 0, minSpan: 20, rows,
      series: [{ key: 'humidity', label: 'Humidité', color: 'green' }] },
    { icon: 'pressure', title: 'Pression', unit: 'kPa', decimals: 1, minSpan: 1, rows,
      series: [{ key: 'pressure', label: 'Pression', color: 'violet' }] },
  ];
  charts = specs.map((spec) => createChart(spec, view, (t) => {
    hovering = t !== null;
    charts.forEach((chart) => chart.show(t));
  }));
  replace($('charts'), charts.map((chart) => chart.card)); // garde un tableau ouvert et le focus
  charts.forEach((chart) => chart.draw());
}

$('ranges').addEventListener('change', (event) => {
  hours = Number(event.target.value);
  hovering = false;
  $('charts').classList.add('loading');
  source.reload();
});

source.subscribe(render);
onTick(render);
new ResizeObserver(() => charts.forEach((chart) => chart.draw())).observe($('charts'));
