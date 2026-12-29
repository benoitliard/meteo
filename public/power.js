// Pannes d'électricité : carte de l'onglet Météo. La liste et la fenêtre servent aussi à la carte.
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { monthDay, number, whenText } from './format.js';
import { tr } from './lang.js';
import { HOME } from './map.js';
import { NEAR, OUTAGE_SITE, currentOutages, customers, outagesNear, parseOutageView, provinceTone, toneOf } from './outages.js';
import { openSheet } from './roadpanel.js';
import { createSource, get } from './source.js';

const MOST = 3;
const WEEK = 6 * 24 * 3600; // s : au-delà, le nom du jour serait ambigu
const box = document.getElementById('power');
export const createOutages = () => createSource({ load: get('api/outages', parseOutageView), every: 5 * 60, stamp: (data) => data.t });
const source = createOutages();
export const warm = warmer(source);
export const show = createView([source], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Pannes d’électricité'))), ...content()]));

export const customersText = (n) => tr(n > 1 ? '{n} clients sans courant' : '{n} client sans courant', { n: number(n) });
const dated = (t, now) => (Math.abs(t - now) < WEEK ? whenText(t, now) : tr('le {date}', { date: monthDay(t) }));
export const siteLink = () => el('a', { class: 'out', href: OUTAGE_SITE, rel: 'noopener' }, tr('Vérifier ton adresse chez Hydro-Québec'), icon('out'));

/** Une panne en texte : la même dans la page, dans la liste et dans la fenêtre. */
function row({ clients, since, until, state, cause, away }, now) {
  const details = [since !== null && tr('Début : {when}.', { when: dated(since, now) }), state && tr('État : {state}.', { state: tr(state) }), cause && tr('Cause : {cause}.', { cause: tr(cause) })].filter(Boolean).join(' ');
  return el('li', { class: 'spot' },
    el('p', {}, el('strong', {}, customersText(clients)), ' ', el('small', { class: 'when' }, tr('à {km} km', { km: number(Math.max(1, Math.round(away))) }))),
    el('p', {}, until !== null && until > now ? tr('Retour prévu {when}.', { when: dated(until, now) }) : tr('Heure de retour inconnue.')),
    ...(details ? [el('p', { class: 'when' }, details)] : []));
}
export const outageList = (list, now) => el('ul', { class: 'roads' }, ...list.map((one) => row(one, now)));
export const openOutages = (list, keys) => openSheet(tr('Pannes'), outagesNear(list, HOME, Infinity).filter(({ key }) => keys.includes(key)).map((one) => row(one, Date.now() / 1000)));
/** Une phrase pour Baie-Saint-Paul. */
export function nearText(list) {
  const near = outagesNear(list, HOME);
  if (!near.length) return tr('Hydro-Québec ne signale aucune panne à moins de {km} km.', { km: number(NEAR) });
  return tr(near.length > 1 ? '{n} pannes à moins de {km} km : {clients}.' : '{n} panne à moins de {km} km : {clients}.', { n: number(near.length), km: number(NEAR), clients: customersText(customers(near)) });
}

function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  const list = currentOutages(data, now);
  if (!list) return [failing || data ? trouble(source, 'pannes', tr('Impossible de vérifier les pannes pour le moment.')) : waiting(tr('Lecture…'), 100), el('p', {}, siteLink())];
  const near = outagesNear(list, HOME);
  const tone = toneOf(Math.max(near.length, customers(near)));
  const wide = provinceTone(customers(list));
  const across = { n: number(list.length), clients: customersText(customers(list)) };
  return [el('p', { class: `verdict ${tone}` }, icon(tone === 'green' ? 'check' : 'alert'), el('span', {}, nearText(list))),
    ...(wide ? [el('p', { class: `verdict ${wide}` }, icon('alert'), el('span', {}, tr(wide === 'red' ? 'Pannes massives au Québec : {n} pannes, {clients}.' : 'Beaucoup de pannes au Québec : {n} pannes, {clients}.', across)))]
      : list.length ? [el('p', {}, tr(list.length > 1 ? 'Dans tout le Québec : {n} pannes, {clients}.' : 'Dans tout le Québec : {n} panne, {clients}.', across))] : []),
    ...(near.length ? [outageList(near.slice(0, MOST), now)] : []),
    el('p', { class: 'when' }, tr('Liste faite {when}. Chaque panne est placée à un seul point : une grande panne peut te toucher même si son point est plus loin.', { when: whenText(data.t, now) })),
    el('p', {}, siteLink()), el('p', {}, el('a', { href: '#radar/pannes' }, tr('Voir toutes les pannes sur la carte')))];
}
