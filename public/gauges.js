// Onglet Rivières : stations du Québec ailleurs dans Charlevoix (Vigilance). Elles n'entrent ni dans le bandeau d'alerte ni dans les notifications.
import { OLD_LEVEL } from './alert.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el } from './chart.js';
import { ageText, atTime, dayClock, number } from './format.js';
import { STATES, STATIONS, parseGaugeView } from './gaugelist.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';

const STEADY = 0.02; // m : variation trop petite pour parler de hausse ou de baisse
const box = document.getElementById('gauges');
const source = createSource({ load: get('api/gauges', parseGaugeView), every: 5 * 60, stamp: (data) => data.at });
export const warm = warmer(source);
export const show = createView([source], () => paint(box, content));

const metres = (v) => `${number(v, 2)} m`;
const cubic = (v) => tr('{v} m³/s', { v: number(v, v < 10 ? 1 : 0) });

function trend({ ts, level, before }) {
  if (level === null) return [];
  if (!before) return [tr('Tendance à venir')];
  const [change, span] = [level - before.level, ageText(ts - before.t)];
  return [Math.abs(change) < STEADY ? tr('→ Stable depuis {span}', { span }) : tr('{change} en {span}', { change: `${change > 0 ? '↗ +' : '↘ −'}${metres(Math.abs(change))}`, span })];
}

function card(id, one, now) {
  const { name, note, page } = STATIONS[id];
  const age = one ? now - one.ts : null;
  const old = age > OLD_LEVEL; // une vieille mesure ne dit plus l'état de la rivière
  const state = one && !old ? one.state : null;
  const title = el('h3', {}, tr(name));
  const link = el('p', {}, el('a', { href: page, rel: 'noopener' }, tr('Voir le graphique sur Vigilance')));
  if (!one) return el('section', { class: 'station card stale' }, el('div', { class: 'row' }, title, el('p', { class: 'level' }, '–')), el('p', { class: 'when warn' }, tr('Aucune mesure valide.')), link);
  const when = age < 20 * 3600 ? atTime(one.ts) : tr('le {time}', { time: dayClock(one.ts) });
  return el('section', { class: `station card${state ? STATES[state] ? ' over' : '' : ' stale'}` },
    el('div', { class: 'row' }, title, el('p', { class: 'level' }, one.flow === null ? metres(one.level) : cubic(one.flow))),
    el('p', { class: 'state' }, tr(state ?? 'État inconnu')),
    ...(one.level === null ? [] : [el('p', { class: 'when' }, [tr('Niveau : {v}', { v: metres(one.level) }), ...trend(one)].join(' · '))]),
    el('p', { class: `when${old ? ' warn' : ''}` }, tr(old ? 'Mesure ancienne : prise {when}, il y a {age}' : 'Mesuré {when}, il y a {age}', { when, age: ageText(age) })),
    ...(note ? [el('p', { class: 'when' }, tr(note))] : []), link);
}

function content() {
  const { data, failing } = source.state;
  const head = el('div', { class: 'head' }, el('h2', {}, tr('Ailleurs dans Charlevoix')));
  if (!data) return [head, failing ? trouble(source, 'gauges', tr('Stations du Québec indisponibles pour le moment.')) : waiting(tr('Lecture…'), 200)];
  const now = Date.now() / 1000;
  return [head, ...(failing ? [trouble(source, 'gauges', tr('Serveur injoignable. Dernières données connues.'))] : []),
    el('div', { class: 'gauges' }, ...Object.keys(STATIONS).map((id) => card(id, data.stations.find((one) => one.id === id), now))),
    el('p', { class: 'when' }, tr('Débit, niveau et état publiés par le Québec. Chaque station a son propre zéro : ne compare pas les niveaux entre eux. L’app n’envoie aucune notification pour ces stations.'))];
}
