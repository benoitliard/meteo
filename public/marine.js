// Météo maritime d'Environnement Canada, dans l'onglet Fleuve.
import { createView, paint, retryButton, trouble, waiting } from './block.js';
import { el, icon } from './chart.js';
import { MARINE_CHECK, MARINE_URL, marineForecast, parseMarine, verified } from './ec.js';
import { whenText } from './format.js';
import { createSource, get } from './source.js';

const $ = (id) => document.getElementById(id);
const marine = createSource({ key: 'ec-maritime-v2', load: get(MARINE_URL, parseMarine), every: 10 * 60, stamp: (data) => data.issued });

export const show = createView([marine], () => {
  const now = Date.now() / 1000;
  const { data } = marine.state;
  // Un avertissement maritime n'a pas d'heure de fin : sans vérification récente, l'app ne l'affirme plus.
  const known = verified(marine.state, now, MARINE_CHECK) && data.warnings !== null;
  paint($('marine-alerts'), () => (known ? data.warnings : []).map(({ name, status }) => el('p', { class: 'alert', style: 'border-color: var(--orange)' },
    icon('alert'), el('span', {}, el('strong', {}, name),
      el('span', { class: 'tier' }, `${status ? `${status}, ` : ''}${data.zone}. Environnement Canada.`)))));
  paint($('marine'), () => [el('h2', {}, 'Météo maritime'), ...warningLine(known, now), ...bulletin(marineForecast(data, now), now)]);
});

function warningLine(known, now) {
  const { data, at, failing, loading } = marine.state;
  if (known) return data.warnings.length ? [] : [el('p', { class: 'when' }, `Aucun avertissement maritime en vigueur, vérifié ${whenText(at, now)}`)];
  if (!failing && (loading || !data)) return [];
  return [el('div', { class: 'trouble' }, el('p', { class: 'when warn' }, 'Impossible de vérifier les avertissements maritimes.'
    + (at === null ? '' : ` Dernière lecture ${whenText(at, now)}.`)), retryButton(marine, 'maritime'))];
}

function bulletin(data, now) {
  const { failing, loading } = marine.state;
  if (!data && failing) return [el('p', { class: 'when' }, 'Bulletin indisponible pour le moment.')];
  if (!data) return loading || !marine.state.data ? [waiting('Lecture du bulletin…', 420)] : [el('p', { class: 'when' }, 'Aucun bulletin récent publié pour cette zone.')];
  const { zone, issued, note, period, wind, weather, air, next } = data;
  const row = (label, text) => (text ? [el('div', {}, el('dt', {}, label), el('dd', {}, text))] : []);
  const rows = [...row('Période', period), ...row('Vent', wind), ...row('Temps et visibilité', weather), ...row('Température de l’air', air)];
  return [
    el('p', { class: 'when' }, `${zone}, émis ${whenText(issued, now)}`),
    ...(rows.length ? [el('dl', {}, ...rows)] : [el('p', {}, note ?? 'Aucun bulletin publié pour cette zone en ce moment.')]),
    ...(next.length ? [el('h3', {}, 'Jours suivants'), el('dl', {}, ...next.flatMap(({ name, text }) => row(name, text)))] : []),
  ];
}
