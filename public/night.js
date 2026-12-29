// Ciel ce soir, dans l'onglet Météo : nuages de la nuit, planètes visibles à l'œil nu, aurores boréales et noirceur du ciel.
import { CLOUD_LEVELS } from './airmap.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el } from './chart.js';
import { NEAREST, YEAR } from './dark.js';
import { clock, dayName, number, whenText } from './format.js';
import { tr } from './lang.js';
import { createSource, get } from './source.js';

const parse = (text) => { const view = JSON.parse(text); if (!Number.isFinite(view?.now) || !view.tonight) throw new Error('réponse inattendue'); return view; };
const box = document.getElementById('night');
/** Lue aussi par « Pour les curieux » : les modèles viennent de la même réponse. */
export const source = createSource({ load: get('api/curious', parse), every: 20 * 60, stamp: (data) => data.now });
export const warm = warmer(source);
export const show = createView([source], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Ciel ce soir'))), ...content()]));

export const note = (text) => el('p', { class: 'when' }, text);
export const lost = (text) => el('p', { class: 'when warn' }, text);
export const facts = (rows) => el('ul', { class: 'facts' }, ...rows.map(([name, value, more, drawing]) => el('li', {}, el('span', {}, name), ' ', el('b', {}, value), ...(more ? [' ', el('span', { class: 'when' }, more)] : []), ...(drawing ? [drawing] : []))));
const capital = (text) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
const list = (parts) => parts.join(tr(', '));

function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  if (!data) return [failing ? trouble(source, 'ciel', tr('Le ciel de cette nuit est indisponible pour le moment.')) : waiting(tr('Lecture…'), 300)];
  return [...(failing ? [trouble(source, 'ciel', tr('Serveur injoignable. Dernières données connues.'))] : []), ...clouds(data.tonight, now), ...planets(data.tonight), ...aurora(data, now), ...darkness()];
}

const around = (t, now) => whenText(Math.round(t / 3600) * 3600, now);
function clouds({ clouds: found }, now) {
  const known = found?.filter(({ v }) => v !== null) ?? [];
  if (!known.length) return [lost(tr('La prévision des nuages est indisponible pour le moment.'))];
  return [facts(known.map(({ t, v }) => [capital(around(t, now)), capital(tr(CLOUD_LEVELS.findLast(([from]) => v >= from)[1])), tr('nuages {v} %', { v: number(v) })]))];
}

const EASE = { hard: () => tr('difficile à voir'), easy: () => tr('facile à voir'), bright: () => tr('très facile à voir') };
const TOWARDS = [() => tr('vers le nord'), () => tr('vers le nord-est'), () => tr('vers l’est'), () => tr('vers le sud-est'), () => tr('vers le sud'), () => tr('vers le sud-ouest'), () => tr('vers l’ouest'), () => tr('vers le nord-ouest')];
const PLANETS = { Mercure: () => tr('Mercure'), Vénus: () => tr('Vénus'), Mars: () => tr('Mars'), Jupiter: () => tr('Jupiter'), Saturne: () => tr('Saturne') };
const heightOf = (height) => tr(height < 15 ? 'bas' : height < 40 ? 'à mi-hauteur' : 'haut');
function planets({ seen, gone, hidden }) {
  const title = el('h3', {}, tr('Planètes'));
  const naked = note(tr('À l’œil nu, si le ciel est dégagé. Une planète brille sans scintiller.'));
  const names = (keys) => list(keys.map((name) => PLANETS[name]()));
  const past = gone.length ? [note(tr('Déjà passées cette nuit : {names}.', { names: names(gone) }))] : [];
  if (!seen.length) return [title, ...(gone.length ? past : [note(tr('Aucune planète facile à voir à l’œil nu cette nuit.'))])];
  const hour = (t) => clock(Math.round(t / 600) * 600); // le calcul avance par dix minutes
  return [title, facts(seen.map(({ name, from, to, best, height, towards, ease }) => [PLANETS[name](), tr('de {from} à {to}', { from: hour(from), to: hour(to) }),
    capital(list([EASE[ease](), tr('au plus haut vers {when}', { when: hour(best) }), `${heightOf(height)} ${TOWARDS[Math.round(towards / 45) % 8]()}`]))])),
  ...past, ...(hidden.length ? [note(tr('Pas visibles cette nuit : {names}.', { names: names(hidden) }))] : []), naked];
}

const CLOUDY = 70; // % de nuages : au-delà, une aurore se cache
/** Échelle Kp de 0 à 9 : neuf cases remplies, et un trait au Kp qu'il faut ici. Verte si une aurore est possible sous moins de 70 % de nuages. Le texte voisin dit la même chose. */
function kpScale({ kp, chance, clouds: cover }, needed) {
  const cell = (i, width, more = {}) => el('rect', { x: i * 10 + 0.5, y: 3, width, height: 6, ...more });
  const cells = [...Array(9).keys()];
  return el('svg', { class: `kp${chance !== 'none' && (cover ?? 0) < CLOUDY ? ' good' : ''}`, viewBox: '0 0 90 12', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...cells.map((i) => cell(i, 9)), ...cells.filter((i) => kp > i).map((i) => cell(i, (Math.min(1, kp - i) * 9).toFixed(1), { class: 'on' })),
    el('rect', { class: 'mark', x: Math.max(0, needed * 10 - 0.5), y: 0, width: 1, height: 12 }));
}
const CHANCES = { none: () => tr('peu probables'), low: () => tr('possibles, bas vers le nord'), high: () => tr('possibles, haut dans le ciel') };
function aurora({ nights, needed }, now) {
  const title = el('h3', {}, tr('Aurores boréales'));
  if (!nights) return [title, lost(tr('La prévision des aurores est indisponible pour le moment.'))];
  const rows = nights.map(({ t, kp, chance, clouds: cover }) => [tr('Nuit de {day}', { day: dayName(t - 43200) }), CHANCES[chance](),
    list([tr('Kp {v}', { v: number(kp, 1) }), tr('surtout {when}', { when: around(t, now) }), ...(cover === null ? [] : [tr('nuages {v} %', { v: number(cover) })])]), kpScale({ kp, chance, clouds: cover }, needed)]);
  return [title, facts(rows), note(tr('Le trait marque le Kp qu’il faut ici. En vert : une aurore est possible, avec moins de 70 % de nuages.')), note(tr('Kp va de 0 à 9. Ici, il faut environ {v}, un ciel dégagé et un endroit noir. Prévision de la NOAA, qui change vite.', { v: number(needed) }))];
}

/** Une estimation par an : rien à lire. Les autres endroits sont sur la carte. */
function darkness() {
  const about = ({ km, towards }) => capital(tr('à environ {km} km {towards}', { km: number(km), towards: TOWARDS[towards]() }));
  return [el('h3', {}, tr('Noirceur du ciel')),
    facts([[tr('Au centre'), capital(tr('Voie lactée cachée'))], [tr('Ciel sombre'), about(NEAREST.dark)], [tr('Ciel très sombre'), about(NEAREST.darkest)]]),
    note(tr('Le plus proche, à vol d’oiseau. Estimation d’après les lumières vues par satellite en {year}. Regarde l’onglet « Ciel noir » de la carte.', { year: String(YEAR) }))];
}
