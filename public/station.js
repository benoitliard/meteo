// Onglet Météo : mesures de la station.
import { onTick, paint, replace, trouble, waiting } from './block.js';
import { el, icon, skyGlyph, skyText } from './chart.js';
import { ageText, number } from './format.js';
import { STALE, period, readings as source, spanOf } from './readings.js';
import { createRecord } from './record.js';

const LOW_BATTERY = 'Pile faible dans la station.';
const $ = (id) => document.getElementById(id);
const DIRECTIONS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];

let record = null;
let hovering = false;
let shownHours = null;
let drawn = null; // réponse déjà dessinée
let broken = false; // une donnée imprévue a interrompu le dessin
let active = false;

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
    period.hours = spanOf(data.history);
    const choice = document.querySelector(`#ranges input[value="${period.hours}"]`);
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
  const label = { 24: '24 h', 168: '7 jours', 720: '30 jours' }[spanOf(history)];

  $('temp').textContent = `${number(station.temp_c, 1)}°`;
  $('temp').classList.toggle('long', $('temp').textContent.length > 5);

  const trend = day.pressureTrend;
  $('tiles').replaceChildren(
    tile('wind', 'Vent', `${number(station.wind_kmh)} km/h`, [windName(station), `rafales ${number(station.gust_kmh)}`].filter(Boolean).join(', ')),
    tile('rain', 'Pluie, 24 h', `${number(day.rainTotal, 1)} mm`, `aujourd’hui ${number(station.rain_day_mm, 1)}`),
    tile('humidity', 'Humidité', `${number(station.humidity)} %`, `rosée ${number(station.dewpoint_c, 1)}°`),
    tile('pressure', 'Pression', `${number(kpa(station.pressure_hpa), 1)} kPa`, trend === null ? '' : trend > 1 ? 'en hausse' : trend < -1 ? 'en baisse' : 'stable'),
    tile('uv', 'Indice UV', number(station.uv), uvText(station.uv)),
    tile('lightning', 'Foudre, 24 h', number(day.strikeTotal), day.strikeTotal === null ? '' : day.strikeTotal > 1 ? 'éclairs' : 'éclair'));

  // Pendant la lecture du relevé, on ne le redessine pas sous le doigt.
  if (!hovering || shownHours !== spanOf(history)) renderRecord(history, label);
}

const tile = (iconName, label, value, detail) => el('div', {}, icon(iconName), el('dt', {}, label), el('dd', {}, el('b', {}, value), el('span', {}, detail)));
/** wind_dir indique d'où vient le vent. */
const windName = ({ wind_dir: from, wind_kmh: speed }) => (from === null || !speed ? '' : DIRECTIONS[Math.round(from / 22.5) % 16]);

const kpa = (hpa) => (hpa === null ? null : hpa / 10);
const uvText = (uv) => (uv === null ? '' : uv < 3 ? 'faible' : uv < 6 ? 'modéré' : uv < 8 ? 'élevé' : uv < 11 ? 'très élevé' : 'extrême');

/** Tout ce qui dépend de l'heure ou de l'état de la lecture. */
function renderState() {
  const { data, failing, loading } = source.state;
  const now = Date.now() / 1000;
  const station = data?.station;
  for (const id of ['now', 'say', 'tiles', 'measures', 'charts']) $(id).hidden = !station;
  paint($('station-state'), () => {
    const messages = [];
    if (data?.demo) messages.push(el('p', {}, 'Données simulées'));
    if (broken) messages.push(el('p', {}, 'Certaines mesures ne peuvent pas être affichées pour le moment.'));
    if (failing) messages.push(trouble(source, 'station', station ? 'Station injoignable. Dernières mesures connues.' : 'Mesures de la station indisponibles pour le moment.'));
    else if (!data) return [waiting('Lecture de la station…', 330)];
    else if (!station) messages.push(el('p', {}, 'En attente de la première lecture du hub.'));
    if (station) {
      if (now - station.lastSeen > STALE && !failing) messages.push(el('p', {}, `Aucune lecture depuis ${ageText(now - station.lastSeen)}. Vérifie le hub et la station.`));
    }
    return messages.length ? [el('div', { class: 'notice' }, ...messages)] : [];
  });
  const low = /low/i.test(station?.battery || '');
  $('updated').hidden = !low;
  $('updated').textContent = low ? LOW_BATTERY : '';
  if (!station) {
    $('origin').textContent = `Station de Baie-Saint-Paul${failing || data ? ' : aucune mesure' : ''}`;
    return;
  }
  const age = now - station.lastSeen;
  const old = age > STALE;
  for (const id of ['now', 'say', 'tiles']) $(id).classList.toggle('old', old);
  $('origin').textContent = old ? `Station de Baie-Saint-Paul muette. Ancienne mesure, il y a ${ageText(age)}` : `Station de Baie-Saint-Paul, il y a ${ageText(age)}`;
  // Station muette ou injoignable : l'état du ciel n'est plus connu.
  const sky = old ? null : data.sky;
  paint($('sky'), () => (skyText(sky) ? [skyGlyph(sky)] : []));
  const { tempMin, tempMax } = data.day;
  paint($('say'), () => [
    [skyText(sky), station.feels_c === null ? null : `Ressenti ${number(station.feels_c, 1)}°`].filter(Boolean).map((text) => `${text}. `).join(''),
    ...(Number.isFinite(tempMin) && Number.isFinite(tempMax) ? [el('span', {}, `Entre ${number(tempMin, 1)}° et ${number(tempMax, 1)}° depuis 24 heures.`)] : []),
  ]);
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

function renderRecord(history, label) {
  const span = spanOf(history);
  shownHours = span;
  const format = new Intl.DateTimeFormat('fr-CA', span === 24
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const points = history.points.map((p) => ({ ...p, end: p.t + history.step, pressure: kpa(p.pressure), label: format.format(p.t * 1000) }));
  record = createRecord({ from: history.from, to: history.to, step: history.step, hours: span }, points, rainRows(history, span > 24),
    `Pluie, total ${label} : ${number(history.stats.rainTotal, 1)} mm`, (value) => { hovering = value; });
  replace($('charts'), [record.card]); // garde les tableaux ouverts et le focus
  record.draw();
}

$('ranges').addEventListener('change', (event) => {
  period.hours = Number(event.target.value);
  hovering = false;
  $('charts').classList.add('loading');
  source.reload();
});

source.subscribe(render);
onTick(render);
new ResizeObserver(() => record?.draw()).observe($('charts'));
