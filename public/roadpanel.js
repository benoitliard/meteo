// Couche « Routes » de la carte : ce qui est touché sur la carte, puis la liste complète.
import { el, icon } from './chart.js';
import { dayClock, whenText } from './format.js';
import { official, officialOf, officialText, tr } from './lang.js';
import { isGood, poorSight, surfaceOf, videoUrl } from './roads.js';

const SITE = tr('https://www.quebec511.info/fr/');
const french = official === 'fr' ? {} : { lang: 'fr' };
const swatch = (name) => el('i', { class: `road-${name}`, 'aria-hidden': 'true' });

/** Une phrase pour toute la région. Un tronçon inconnu compte comme à surveiller. */
export function summary({ segments, events }) {
  if (!segments) return tr('État des routes inconnu pour le moment.');
  if (!segments.length) return tr('Aucun état publié. Québec 511 le publie en hiver seulement.');
  const closed = (events ?? []).filter((item) => item.closed).length;
  if (closed) return tr(closed > 1 ? '{n} routes fermées' : 'Une route fermée', { n: closed });
  const bad = segments.filter((segment) => !isGood(segment)).length;
  if (!bad) return tr('Routes dégagées, bonne visibilité');
  return tr(bad > 1 ? 'Prudence sur {n} tronçons sur {all}' : 'Prudence sur un tronçon sur {all}', { n: bad, all: segments.length });
}

const ROWS = {
  segments: (item, now) => el('li', {}, swatch(surfaceOf(item)), el('div', {},
    el('strong', {}, tr('Route {n}', { n: item.route })), ' ', el('span', officialText, `${officialOf(item.from)} – ${officialOf(item.to)}`),
    el('p', officialText, officialOf(item.surface) || '–'),
    ...(item.sight?.code === 'B' ? [] : [el('p', { class: poorSight(item) ? 'warn' : '' }, tr('Visibilité : '), el('span', officialText, (officialOf(item.sight) || '–').toLowerCase()))]),
    ...(item.drifts ? [el('p', { class: 'warn' }, tr('Lames de neige'))] : []),
    ...(item.since ? [el('p', { class: 'when' }, tr('mis à jour {when}', { when: whenText(item.since, now) }))] : []))),
  works: (item, now) => el('li', {}, icon('alert'), el('div', {},
    ...(item.route ? [el('strong', {}, tr('Route {n}', { n: item.route }))] : []),
    el('p', { class: 'lines', ...officialText }, officialOf(item.text)),
    el('p', { class: 'when' }, [item.from > now ? tr('Travaux à venir') : tr('Travaux en cours'), item.from && tr('du {from}', { from: dayClock(item.from) }), item.to && tr('au {to}', { to: dayClock(item.to) })].filter(Boolean).join(' ')))),
  events: (item) => el('li', {}, icon('alert'), el('div', {},
    ...(item.route ? [el('strong', {}, tr('Route {n}', { n: item.route }))] : []),
    el('p', { class: 'lines', ...french }, item.text),
    ...(item.since ? [el('p', { class: 'when' }, tr('depuis {when}', { when: dayClock(item.since) }))] : []))),
  cameras: (item) => el('li', {}, icon('camera'), el('div', {},
    // La page de la vidéo interdit d'être affichée dans un autre site : elle s'ouvre chez Québec 511.
    el('a', { href: videoUrl(item.id), target: '_blank', rel: 'noopener' }, el('span', officialText, officialOf(item.name)), el('span', { class: 'sr' }, tr(', vidéo sur Québec 511, nouvel onglet'))))),
};
const list = (name, items, now) => el('ul', { class: 'roads' }, ...items.map((item) => ROWS[name](item, now)));

/** Éléments touchés sur la carte, ou l'invitation à toucher. */
export function pickedPart(view, picked, now) {
  const rows = picked.flatMap((key) => {
    const [name, id] = key.split(' ');
    const item = view[name]?.find((one) => one.id === id);
    return item ? [ROWS[name](item, now)] : [];
  });
  return rows.length ? [el('ul', { class: 'roads picked' }, ...rows)] : [el('p', { class: 'when' }, tr('Touche une route, une caméra ou un avertissement sur la carte.'))];
}

export function roadsPanel(view, now) {
  const { segments, cameras, works, events } = view;
  const head = (title) => el('div', { class: 'head' }, el('h2', {}, title));
  const key = (name, text) => el('span', {}, swatch(name), tr(text));
  const notes = [...(events?.length ? [list('events', events, now)] : []), ...(works?.length ? [list('works', works, now)] : [])];
  return [
    el('p', { class: 'when keys' }, key('clear', 'dégagée'), key('partly', 'en partie couverte ou glacée'), key('covered', 'couverte ou glacée'), key('dim', 'visibilité réduite ou nulle'), key('closed', 'route fermée'), ...(segments?.some((one) => surfaceOf(one) === 'unknown') ? [key('unknown', 'état inconnu')] : [])),
    ...(segments?.length ? [head(tr('État des routes')), list('segments', segments, now)] : []),
    head(tr('Travaux et avertissements')),
    ...(!works || !events ? [el('p', { class: 'when warn' }, tr('Certains travaux ou avertissements sont inconnus pour le moment.'))] : []),
    ...(notes.length || !works || !events ? notes : [el('p', { class: 'when' }, tr('Aucun publié dans la région.'))]),
    ...(cameras.length ? [head(tr('Caméras de circulation')), el('p', { class: 'when' }, tr('La vidéo s’ouvre sur le site de Québec 511.')), list('cameras', cameras, now)] : []),
    el('p', { class: 'when source' }, tr('Avant de partir, vérifie toujours sur '), el('a', { href: SITE, target: '_blank', rel: 'noopener' }, 'Québec 511'), '.'),
  ];
}
