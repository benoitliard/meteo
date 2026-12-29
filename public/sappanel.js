// Coulée des érables : carte de l'onglet Météo. Le bulletin d'Environnement Canada, et la station pour la nuit passée.
import { createView, paint, trouble, waiting } from './block.js';
import { el } from './chart.js';
import { city } from './city.js';
import { upcoming } from './ec.js';
import { number } from './format.js';
import { locale, shown, tr } from './lang.js';
import { note } from './night.js';
import { readings } from './readings.js';
import { SAP_WORDS, lastNight, sapWeek, tooCold } from './sap.js';

const box = document.getElementById('sap');
const view = createView([city], () => {
  paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Coulée des érables'))), ...content()]);
  box.hidden = tooCold(upcoming(city.state.data, Date.now() / 1000)?.days ?? []);
}, [readings]);
export const show = view;

const degrees = (v) => `${number(Math.round(v) || 0)}°`;
function content() {
  const now = new Date();
  const forecast = upcoming(city.state.data, now / 1000);
  if (!forecast) return [city.state.failing || city.state.data ? trouble(city, 'coulee', tr('Prévisions indisponibles pour le moment.')) : waiting(tr('Lecture…'), 300)];
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 1000;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()) / 1000;
  const week = sapWeek(forecast, today, lastNight(readings.state.data?.history?.points, midnight));
  if (!week.length) return [el('p', {}, tr('Prévisions indisponibles pour le moment.'))];
  const name = (t, month) => (t === today ? tr('aujourd’hui') : shown(new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month }).format(t * 1000)));
  const next = week.find(({ sap }) => sap === 'likely');
  return [el('p', {}, el('strong', {}, next ? tr('Prochaine coulée probable : {day}.', { day: name(next.t, 'long') }) : tr('Aucune coulée probable cette semaine.'))),
    ...(week.every(({ sap }) => sap === 'warm') ? [] : [el('ul', { class: 'facts' }, ...week.map(({ t, low, high, sap }) => el('li', {}, el('span', {}, name(t)), ' ', el(sap === 'likely' ? 'b' : 'span', {}, tr(SAP_WORDS[sap])), ' ', el('span', { class: 'when' }, tr('nuit {low}, jour {high}', { low: degrees(low), high: degrees(high) })))))]), // l'été, sans gel en vue, la liste ne dirait rien
    note(tr('Notre estimation, et non une mesure : une nuit à −1 °C ou moins, puis un jour à 2 °C ou plus. La nuit est celle qui précède le jour. La neige au sol, le vent, le soleil et l’état des arbres comptent aussi.').replaceAll(' °C', '\u00a0°C')),
    note(tr('Seuils d’après {study}. Températures : Environnement Canada, et la station de Baie-Saint-Paul pour la nuit passée.', { study: 'Skinner et al., 2010' }))];
}
