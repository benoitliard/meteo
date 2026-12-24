// Courant et température de l'eau, dans l'onglet Fleuve.
import { parseWater } from './api.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { OLD_WATER, currentState, parseWaterTemp, waterTempUrl } from './current.js';
import { ageText, atTime, clock, dayClock, directionName, number } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';
import { dayWord } from './tide.js';

const $ = (id) => document.getElementById(id);
const water = createSource({ key: 'eau-v1', load: get('api/water', parseWater), every: 5 * 60, stamp: (data) => data.now });
const forecast = createSource({ key: 'eau-prevue-v1', load: get(() => waterTempUrl(), parseWaterTemp), every: 30 * 60 });

const speedText = (v) => `${number(v * 3.6, 1)} km/h`;
const knots = (v) => tr('{v} nœuds', { v: number(v * 1.94384, 1) });
const degrees = (v) => `${number(v, 1)} °C`;
const about = (t) => Math.round(t / 600) * 600; // le modèle donne une valeur par heure : pas de fausse précision

export const warm = warmer(water, forecast);
export const show = createView([water, forecast], () => {
  const now = Date.now() / 1000;
  paint($('current'), () => [el('div', { class: 'head' }, el('h2', {}, tr('Courant'))), ...current(now)]);
  paint($('water-temp'), () => [el('div', { class: 'head' }, el('h2', {}, tr('Température de l’eau'))), el('dl', {}, measured(now), predicted(now))]);
});

function current(now) {
  const { data, failing } = water.state;
  const state = data && currentState(data.current.points, now);
  if (!state) {
    if (failing) return [trouble(water, 'courant', tr('Prévision du courant indisponible pour le moment.'))];
    return data ? [el('p', { class: 'when warn' }, tr('Prévision du courant indisponible pour le moment.'))] : [waiting(tr('Lecture du courant…'), 200)];
  }
  const { speed, direction, ebb, still, slack, peak } = state;
  const cell = (name, t, detail) => el('div', {}, el('dt', {}, name), el('dd', {}, clock(t)), el('dd', { class: 'detail' }, detail));
  const cells = [
    ...(slack === null ? [] : [cell(tr('Prochaine étale, vers'), about(slack), dayWord(about(slack), now))]),
    ...(peak ? [cell(tr(peak.ebb ? 'Descendant le plus fort, vers' : 'Montant le plus fort, vers'), peak.t, `${dayWord(peak.t, now)}, ${speedText(peak.speed)}`)] : []),
  ];
  return [
    el('p', { class: 'place' }, tr('Prévision en surface, entre Cap-aux-Corbeaux et L’Isle-aux-Coudres')),
    still ? el('p', { class: 'direction' }, tr('Courant presque nul'))
      : el('p', { class: 'direction' }, icon('river'), tr(ebb ? 'Le courant descend vers le golfe' : 'Le courant monte vers Québec')),
    el('p', { class: 'when' }, still ? tr('Vitesse prévue maintenant : {v}', { v: speedText(speed) })
      : tr('Vitesse prévue maintenant : {v} ({knots}), vers {direction}', { v: speedText(speed), knots: knots(speed), direction: directionName(direction) })),
    ...(cells.length ? [el('dl', { class: 'next' }, ...cells)] : []),
  ];
}

const row = (label, value, detail, warn) => el('div', {}, el('dt', {}, label), el('dd', {}, value), ...(detail ? [el('dd', { class: `when${warn ? ' warn' : ''}` }, detail)] : []));

function measured(now) {
  const { data, failing } = water.state;
  const label = tr('Mesurée à Saint-François, île d’Orléans, à environ 55 km en amont');
  const point = data?.measured.point;
  if (!point) return row(label, '–', data || failing ? tr('Mesure illisible pour le moment.') : null, true);
  const [t, v] = point;
  const [old, age] = [now - t > OLD_WATER, ageText(now - t)];
  return row(label, degrees(v), old ? tr('Mesure ancienne, {when}, il y a {age}', { when: dayClock(t), age }) : tr('Mesurée {when}, il y a {age}', { when: atTime(t), age }), old);
}

function predicted(now) {
  const { data, failing } = forecast.state;
  const label = tr('Prévue devant Cap-aux-Corbeaux');
  // Une valeur gardée sur l'appareil ne décrit plus l'eau de maintenant.
  if (!data || now - data.t > OLD_WATER) return row(label, '–', failing || data ? tr('Prévision indisponible pour le moment.') : null, true);
  return row(label, degrees(data.v), tr('Pour {time}', { time: clock(data.t) }));
}
