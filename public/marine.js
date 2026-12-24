// Météo maritime d'Environnement Canada, dans l'onglet Fleuve.
import { el, icon } from './chart.js';
import { MARINE_URL, createReader, marineState, parseMarine } from './ec.js';
import { ageText, whenText } from './format.js';

const TICK = 60_000;
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const marine = createReader('ec-maritime-v1', MARINE_URL, parseMarine, 10 * 60);
let active = false;
let drawn = '';

export function showMarine(visible) {
  if (visible === active) return;
  active = visible;
  if (visible) load();
}

async function load() {
  render();
  if (await marine.refresh()) render();
}

function render() {
  const now = seconds();
  const { failing, at } = marine.state;
  const bulletin = marineState(marine.state, now);
  const key = JSON.stringify([bulletin, failing, failing && Math.floor(now / 60)]);
  if (key === drawn) return;
  drawn = key;
  $('marine-alerts').replaceChildren(...(bulletin?.verified ? bulletin.warnings : []).map(({ name, status }) => el('p', { class: 'alert', style: 'border-color: var(--orange)' },
    icon('alert'), el('span', {}, el('strong', {}, name),
      el('span', { class: 'tier' }, `${status ? `${status}, ` : ''}${bulletin.zone}. Environnement Canada.`)))));
  $('marine').replaceChildren(el('h2', {}, 'Météo maritime'), ...card(bulletin, failing, at, now));
}

function card(bulletin, failing, at, now) {
  if (!bulletin) return [el('p', { class: 'when' }, failing ? 'Environnement Canada injoignable pour le moment.' : 'Lecture du bulletin…')];
  const { zone, issued, period, wind, weather, air, next, verified } = bulletin;
  const row = (label, text) => (text ? [el('div', {}, el('dt', {}, label), el('dd', {}, text))] : []);
  return [
    el('p', { class: 'when' }, `${zone}, émis ${whenText(issued, now)}`),
    ...(verified ? [] : [el('p', { class: 'when warn' }, `Avertissements non vérifiés depuis ${ageText(now - at)}`)]),
    el('dl', {}, ...row('Période', period), ...row('Vent', wind), ...row('Temps et visibilité', weather), ...row('Température de l’air', air)),
    ...(next.length ? [el('h3', {}, 'Jours suivants'), el('dl', {}, ...next.flatMap(({ name, text }) => row(name, text)))] : []),
  ];
}

setInterval(() => { if (active && !document.hidden) load(); }, TICK);
document.addEventListener('visibilitychange', () => { if (active && !document.hidden) load(); });
