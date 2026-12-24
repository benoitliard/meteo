import { createChart, el, icon, skyIcon } from './chart.js';

const REFRESH = 60_000;
const STALE = 15 * 60; // secondes sans nouvelle lecture avant d'avertir
const CACHE = 'meteo-v2';
const LOW_BATTERY = 'Pile faible dans la station.';
const $ = (id) => document.getElementById(id);
const number = (v, decimals = 0) => (v === null || v === undefined ? '–'
  : v.toLocaleString('fr-CA', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
const DIRECTIONS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];

let hours = 24;
let charts = [];
let data = null;
let offline = false;
let request = 0;
let hovering = false;
let shownHours = null;

const spanOf = (history) => Math.round((history.to - history.from) / 3600);

async function load() {
  const id = ++request;
  const wanted = hours;
  try {
    const response = await fetch(`api/weather?hours=${wanted}`);
    if (id !== request) return;
    if (response.status === 401) return showLogin();
    if (!response.ok) throw new Error(response.status);
    const fresh = await response.json();
    if (id !== request) return;
    data = fresh;
    offline = false;
    if (wanted === 24) localStorage.setItem(CACHE, JSON.stringify(data));
  } catch {
    if (id !== request) return;
    offline = true;
    // La période affichée reste celle des données disponibles.
    if (data) hours = spanOf(data.history);
    document.querySelector(`input[value="${hours}"]`).checked = true;
  }
  render();
}

function showLogin() {
  localStorage.removeItem(CACHE);
  data = null;
  $('weather').hidden = true;
  $('login').hidden = false;
  $('password').focus();
}

function render() {
  $('login').hidden = true;
  $('weather').hidden = false;
  renderNotice();
  $('charts').classList.remove('loading');
  for (const id of ['extremes', 'tiles', 'ranges', 'charts']) $(id).hidden = !data?.station;
  if (!data?.station) return;
  const { station, day, history } = data;
  const period = { 24: '24 h', 168: '7 jours', 720: '30 jours' }[spanOf(history)];

  $('temp').textContent = `${number(station.temp_c, 1)}°`;
  $('feels').textContent = station.feels_c === null ? '' : `Ressenti ${number(station.feels_c, 1)}°`;
  // Hors connexion ou station muette, l'état du ciel n'est plus connu.
  const fresh = !offline && Date.now() / 1000 - station.lastSeen < STALE;
  $('sky').replaceChildren(...skyIcon(fresh ? data.sky : null));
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

function renderNotice() {
  const messages = [];
  if (data?.demo) messages.push('Données simulées');
  if (offline) messages.push(data ? 'Serveur injoignable. Dernières données connues.' : 'Serveur injoignable.');
  else if (!data?.station) messages.push('En attente de la première lecture du hub.');
  if (data?.station) {
    const age = Date.now() / 1000 - data.station.lastSeen;
    if (age > STALE && !offline) messages.push(`Aucune lecture depuis ${ageText(age)}. Vérifie le hub et la station.`);
    if (/low/i.test(data.station.battery || '')) messages.push(LOW_BATTERY);
    $('updated').textContent = `Dernière lecture il y a ${ageText(age)}`;
  }
  $('notice').hidden = !messages.length;
  // Inchangé, on n'y touche pas : un lecteur d'écran relirait l'avis toutes les 5 s.
  if ($('notice').textContent === messages.join('')) return;
  $('notice').replaceChildren(...messages.map((text) => el('span', {}, ...(text === LOW_BATTERY ? [icon('battery')] : []), text)));
}

function ageText(seconds) {
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86400)} jours`;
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
  // Un rafraîchissement ne doit pas refermer un tableau ouvert.
  const open = charts.map((chart) => chart.card.querySelector('details')?.open);
  charts = specs.map((spec) => createChart(spec, view, (t) => {
    hovering = t !== null;
    charts.forEach((chart) => chart.show(t));
  }));
  $('charts').replaceChildren(...charts.map((chart) => chart.card));
  charts.forEach((chart, i) => {
    chart.draw();
    const details = chart.card.querySelector('details');
    if (open[i] && details) details.open = true;
  });
}

$('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('login-error').textContent = '';
  try {
    const response = await fetch('api/login', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
    if (!response.ok) throw new Error((await response.json()).error);
    $('password').value = '';
    load();
  } catch (error) {
    $('login-error').textContent = error instanceof TypeError ? 'Serveur injoignable.' : error.message;
  }
});

$('ranges').addEventListener('change', (event) => {
  hours = Number(event.target.value);
  hovering = false;
  $('charts').classList.add('loading');
  load();
});

new ResizeObserver(() => charts.forEach((chart) => chart.draw())).observe($('charts'));
setInterval(() => { if (!document.hidden && $('login').hidden) load(); }, REFRESH);
setInterval(() => { if (!document.hidden && data) renderNotice(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('login').hidden) load(); });

try {
  data = JSON.parse(localStorage.getItem(CACHE)); // affichage immédiat, puis données fraîches
  if (data) render();
} catch {
  localStorage.removeItem(CACHE);
  data = null;
}
load();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
