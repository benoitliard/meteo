// Ski : météo des montagnes proches et pistes ouvertes, puis ski de fond. Carte de l'onglet Météo, en saison seulement ; la liste et la fenêtre servent aussi à la carte.
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { monthDay, number, whenText } from './format.js';
import { CAMERA_PAGES, COVERS, isSkiSeason, parseHills } from './hills.js';
import { tr } from './lang.js';
import { CENTRES, SEPAQ_SNOW, nordicNow } from './nordic.js';
import { openSheet } from './roadpanel.js';
import { createSource, get } from './source.js';

const NEAREST = 4;
const box = document.getElementById('ski');
export const createHills = () => createSource({ load: get('api/ski', parseHills), every: 30 * 60, stamp: (data) => data.now });
const source = createHills();
export const warm = warmer(source);
const winter = () => isSkiSeason(Date.now() / 1000);
export const show = createView([source], () => paint(box, () => (winter() ? [el('div', { class: 'head' }, el('h2', {}, tr('Ski'))), ...content(), ...nordic(), avalanches()] : [])));

/** Aucun bulletin ne couvre Charlevoix : celui des Chic-Chocs ne vaut pas ici, et le danger n'est jamais calculé par nous. */
const avalanches = () => el('p', {}, el('strong', {}, tr('Avalanches :')), ' ', tr('aucun bulletin ne couvre Charlevoix. Cela ne veut pas dire aucun danger : des accidents ont déjà eu lieu aux Hautes-Gorges.'), ' ',
  el('a', { href: 'https://avalanchequebec.ca/', rel: 'noopener' }, tr('Se préparer avec Avalanche Québec')));

const list = (parts) => parts.filter(Boolean).join(tr(', '));
const cm = (v) => (v < 0.5 ? '0 cm' : v < 1 ? tr('moins de 1 cm') : `${number(v)} cm`);
export const snowLabel = (v) => (v === null ? '–' : `${number(v)} cm`);

/** Une montagne en texte : la même dans la carte de la page, dans la liste et dans la fenêtre. */
function row({ name, away, url, temp, wind, soon, later, ground, runs }, now) {
  const weather = list([temp !== null && `${number(Math.round(temp) || 0)} °C`, wind !== null && (wind < 5 ? tr('vent faible') : tr('vent {v} km/h', { v: number(wind) }))]);
  const snow = list([soon !== null && tr('{v} d’ici 3 jours', { v: cm(soon) }), later !== null && tr('{v} d’ici 7 jours', { v: cm(later) })]);
  const state = runs && list([runs.snow !== null && tr('{v} de neige en 24 h', { v: cm(runs.snow) }), runs.cover in COVERS && tr(COVERS[runs.cover])]);
  return el('li', { class: 'spot' },
    el('ul', { class: 'facts' }, el('li', {}, el('span', {}, el('a', { class: 'out', href: url, rel: 'noopener' }, el('strong', { lang: 'fr' }, name), icon('out')), ' ', el('small', { class: 'when' }, tr('à {km} km', { km: number(away) }))), ' ', el('b', {}, weather || '–'))),
    el('p', {}, snow ? tr('Neige à venir : {snow}', { snow }) : tr('Neige à venir inconnue')),
    ...(ground ? [el('p', {}, tr('Neige au sol : {v}, mesurée à {km} km', { v: cm(ground.cm), km: number(ground.km) }))] : []),
    ...(runs?.planned ? [el('p', {}, list([tr('Pistes qui seront ouvertes : {open} sur {total}', { open: number(runs.open), total: number(runs.total) }), tr('prévision pour le {date}', { date: monthDay(runs.planned + 12 * 3600) })]))]
      : runs ? [el('p', {}, tr('Pistes ouvertes : {open} sur {total}, lu {when}', { open: number(runs.open), total: number(runs.total), when: whenText(runs.t, now) }))] : []),
    ...(state ? [el('p', {}, tr('Selon la station : {state}', { state }))] : []),
    ...(CAMERA_PAGES[name] ? [el('p', {}, el('a', { href: CAMERA_PAGES[name], rel: 'noopener' }, tr('Voir les caméras en direct')))] : []));
}
export const hillList = (hills, now) => el('ul', { class: 'roads' }, ...hills.map((one) => row(one, now)));
export const openHills = (hills, keys) => openSheet(tr('Ski'), keys.flatMap((key) => { const one = hills[key.split(' ')[1]]; return one ? [row(one, Date.now() / 1000)] : []; }));
export const hillNote = (hour, now) => tr('Température et vent prévus {when}. Le sommet est souvent plus froid et plus venteux.', { when: whenText(hour, now) });

/** Ce qu'un centre dit de ses pistes, avec l'âge. Sans état récent, « inconnu » : jamais ouvert ni fermé. */
function centreRow({ name, away, url }, state, now) {
  const { kind, stated, runs, traced, doubt, notes, read } = state ?? {};
  const age = !state ? null : kind === 'dated' ? tr('Conditions évaluées par le centre {when}', { when: whenText(stated, now) })
    : kind === 'planned' ? tr('Prévision du centre pour le {date}', { date: monthDay(stated + 12 * 3600) }) : kind === 'edited' ? tr('Page du centre modifiée {when}', { when: whenText(stated, now) }) : tr('Le centre ne donne pas la date de ce message. Lu {when}.', { when: whenText(read, now) });
  return el('li', { class: 'spot' },
    el('ul', { class: 'facts' }, el('li', {}, el('span', {}, el('a', { class: 'out', href: url, rel: 'noopener' }, el('strong', { lang: 'fr' }, name), icon('out')), ' ', el('small', { class: 'when' }, tr('à {km} km', { km: number(away) }))), ...(state ? [] : [' ', el('b', {}, tr('Inconnu'))]))),
    ...(runs ? [el('p', {}, list([tr(kind === 'planned' ? 'Pistes qui seront ouvertes : {open} sur {total}' : 'Pistes ouvertes : {open} sur {total}', { open: number(runs.open), total: number(runs.total) }), runs.groomed !== null && tr('damées : {n}', { n: number(runs.groomed) })]))] : []),
    ...(traced ? [el('p', {}, tr('Dernier traçage : {date}', { date: monthDay(traced) }))] : []),
    ...(notes ?? []).map((text) => el('p', {}, tr('Message du centre :'), ' ', el('span', { lang: 'fr', dir: 'ltr' }, `«\u00a0${text}\u00a0»`))),
    ...(doubt ? [el('p', {}, tr('La page du centre se contredit : vérifie avant de partir.'))] : []),
    ...(age ? [el('p', { class: 'when' }, age)] : []));
}
function nordic() {
  const { data, failing } = source.state;
  if (!data && !failing) return []; // première lecture en cours
  const now = Date.now() / 1000;
  return [el('h3', {}, tr('Ski de fond')), el('ul', { class: 'roads' }, ...CENTRES.map((one) => centreRow(one, nordicNow(data?.nordic[one.name], now), now))),
    el('p', {}, tr('Inconnu : le centre ne publie rien de lisible ou de récent. Son nom mène à son site.'), ' ', el('a', { href: SEPAQ_SNOW, rel: 'noopener' }, tr('Conditions de neige de la Sépaq')))];
}

function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  if (!data?.hills) return [failing ? trouble(source, 'ski', tr('La météo des montagnes est indisponible pour le moment.')) : waiting(tr('Lecture…'), 400)];
  return [...(failing ? [trouble(source, 'ski', tr('Serveur injoignable. Dernières données connues.'))] : []),
    ...(data.weather ? [] : [trouble(source, 'ski-meteo', tr('La météo des montagnes est indisponible pour le moment.'), null)]),
    hillList(data.hills.slice(0, NEAREST), now), ...(data.weather ? [el('p', { class: 'when' }, hillNote(data.hour, now))] : []),
    el('p', {}, el('a', { href: '#radar/ski' }, tr('Voir toutes les montagnes sur la carte')))];
}
