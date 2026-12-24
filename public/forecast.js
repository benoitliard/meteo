// Prévisions et avis officiels d'Environnement Canada, dans l'onglet Météo.
import { el, icon, skyGlyph } from './chart.js';
import { ALERTS_URL, CITY_URL, activeAlerts, createReader, parseAlerts, parseCity, upcoming } from './ec.js';
import { ageText, number, whenText } from './format.js';

const TICK = 60_000;
const COLORS = { yellow: 'yellow', orange: 'orange', red: 'red' };
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const degrees = (v) => (v === null ? '–' : `${number(v)}°`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const city = createReader('ec-previsions-v1', CITY_URL, parseCity, 10 * 60);
const alerts = createReader('ec-avis-v1', ALERTS_URL, parseAlerts, 5 * 60);
let active = false;
let drawn = '';

export function showForecast(visible) {
  if (visible === active) return;
  active = visible;
  if (visible) load();
}

async function load() {
  render();
  await Promise.all([city, alerts].map(async (reader) => { if (await reader.refresh()) render(); }));
}

function render() {
  const now = seconds();
  const shown = activeAlerts(alerts.state.data, now);
  const forecast = upcoming(city.state.data, now);
  // Inchangé, on n'y touche pas : un détail ouvert reste ouvert, un lecteur d'écran ne relit rien.
  const key = JSON.stringify([shown.map(({ id }) => id), forecast, city.state.failing, alerts.state.failing,
    alerts.state.failing && Math.floor(now / 60)]);
  if (key === drawn) return;
  drawn = key;
  const open = new Set([...document.querySelectorAll('#ec-alerts details[open]')].map((node) => node.dataset.id));
  $('ec-alerts').replaceChildren(...shown.map((alert) => alertCard(alert, open.has(alert.id), now)));
  $('forecast').replaceChildren(...forecastCard(forecast, now));
}

function alertCard({ id, name, text, color, colorName, area, issued }, open, now) {
  const tone = COLORS[color] ?? 'muted';
  const card = el('details', { class: 'alert official', 'data-id': id, style: `border-color: var(--${tone})` },
    el('summary', {}, icon('alert'), el('span', {},
      el('strong', {}, capital(name)),
      el('span', { class: 'tier' }, `${colorName ? `Niveau ${colorName}, émis` : 'Émis'} ${whenText(issued, now)}. `, el('u', {}, 'Lire l’avis')))),
    el('p', { class: 'text' }, text),
    el('p', { class: 'tier' }, `Avis d’Environnement Canada, ${area}`));
  card.open = open;
  return card;
}

function forecastCard(forecast, now) {
  const { failing, at } = alerts.state;
  const doubts = failing
    ? [el('p', { class: 'when warn' }, at ? `Avis officiels non vérifiés depuis ${ageText(now - at)}` : 'Avis officiels illisibles pour le moment')]
    : [];
  const title = el('h2', {}, 'Prévisions');
  if (!forecast) {
    return [title, el('p', { class: 'when' }, city.state.failing ? 'Environnement Canada injoignable pour le moment.' : 'Lecture des prévisions…'), ...doubts];
  }
  const hours = forecast.hours.map(({ t, temp, sky, condition, chance }) => el('li', {},
    el('span', { class: 'hour' }, `${new Date(t * 1000).getHours()} h`),
    skyGlyph(sky),
    el('span', { class: 'sr' }, condition ?? ''),
    el('b', {}, degrees(temp)),
    el('span', { class: 'chance' }, chance ? `${number(chance)} %` : '')));
  return [
    title,
    el('p', { class: 'when' }, `Environnement Canada, émises ${whenText(forecast.issued, now)}`
      + (city.state.failing ? `. Source injoignable, lues il y a ${ageText(now - city.state.at)}` : '')),
    ...doubts,
    ...(hours.length ? [el('ul', { class: 'hours', tabindex: 0, 'aria-label': 'Prochaines heures : température et probabilité de précipitations' }, ...hours)] : []),
    el('div', { class: 'days' }, ...forecast.days.map(dayRow)),
  ];
}

function dayRow({ day, night }) {
  const main = day ?? night;
  return el('details', {},
    el('summary', {},
      el('span', { class: 'name' }, main.name),
      skyGlyph(main.sky),
      el('span', { class: 'short' }, main.short ?? ''),
      el('span', { class: 'temps' }, el('b', {}, degrees(main.temp)), ...(day && night ? [el('span', {}, `nuit ${degrees(night.temp)}`)] : []))),
    el('p', {}, main.text),
    ...(day && night ? [el('p', {}, el('strong', {}, `${night.name} : `), night.text)] : []));
}

setInterval(() => { if (active && !document.hidden) load(); }, TICK);
document.addEventListener('visibilitychange', () => { if (active && !document.hidden) load(); });
