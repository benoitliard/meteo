// Couche « Routes » de la carte : la fenêtre de ce qui est touché, la légende et la liste repliée.
import { el, icon } from './chart.js';
import { dayClock, whenText } from './format.js';
import { official, officialOf, officialText, tr } from './lang.js';
import { cameraPage, isGood, poorSight, surfaceOf, videoUrl } from './roads.js';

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
  cameras: (item) => el('li', { class: 'camera' }, el('p', { class: 'name' }, el('strong', officialText, officialOf(item.name))), ...video(item),
    el('p', { class: 'when' }, tr('Courte vidéo en boucle, fournie par '), el('a', { href: cameraPage(item.id), target: '_blank', rel: 'noopener' }, 'Québec 511'))),
};
const list = (name, items, now) => el('ul', { class: 'roads' }, ...items.map((item) => ROWS[name](item, now)));

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** La vidéo vient de Québec 511, sans passer par notre serveur. */
function video({ id, name }) {
  const failed = el('p', { class: 'when warn', role: 'status', hidden: '' }, tr('Vidéo indisponible pour le moment.'));
  const player = el('video', { controls: '', loop: '', playsinline: '', ...(still() ? {} : { autoplay: '' }), width: 352, height: 240, 'aria-label': tr('Caméra : {name}', { name: officialOf(name) }) });
  player.muted = true; // sans cela, le navigateur refuse la lecture automatique
  player.addEventListener('error', () => { player.hidden = true; failed.hidden = false; });
  player.src = videoUrl(id);
  return [player, failed];
}

/** Fenêtre par-dessus la carte : la route, la caméra ou l'avertissement touché. Plusieurs peuvent être au même endroit. */
export function openRoad(view, keys, now) {
  const rows = keys.flatMap((key) => {
    const [name, id] = key.split(' ');
    const item = view[name]?.find((one) => one.id === id);
    return item ? [ROWS[name](item, now)] : [];
  });
  openSheet(tr('Routes'), rows);
}

export function openSheet(label, rows) {
  if (!rows.length) return;
  const opener = document.activeElement;
  const close = el('button', { type: 'button', class: 'close', 'aria-label': tr('Fermer') }, icon('close'));
  const dialog = el('dialog', { class: 'sheet', 'aria-label': label }, close, el('ul', { class: 'roads' }, ...rows));
  const end = () => dialog.close();
  close.addEventListener('click', end);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) end(); }); // à côté de la fenêtre
  window.addEventListener('hashchange', end);
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', end);
    dialog.remove();
    opener?.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
}

/** Tout ce que montre la carte, en texte : pour un lecteur d'écran, un clavier, ou un appareil sans carte. */
export function roadsList(view, now) {
  const { segments, cameras, works, events } = view;
  const head = (title) => el('div', { class: 'head' }, el('h2', {}, title));
  const notes = [...(events?.length ? [list('events', events, now)] : []), ...(works?.length ? [list('works', works, now)] : [])];
  const button = (item) => {
    const node = el('button', { type: 'button', class: 'link', 'data-keep': `camera ${item.id}` }, el('span', officialText, officialOf(item.name)));
    node.addEventListener('click', () => openRoad(view, [`cameras ${item.id}`], now));
    return el('li', {}, icon('camera'), node);
  };
  return [
    ...(segments?.length ? [head(tr('État des routes')), list('segments', segments, now)] : []),
    head(tr('Travaux et avertissements')),
    ...(!works || !events ? [el('p', { class: 'when warn' }, tr('Certains travaux ou avertissements sont inconnus pour le moment.'))] : []),
    ...(notes.length || !works || !events ? notes : [el('p', { class: 'when' }, tr('Aucun publié dans la région.'))]),
    ...(cameras.length ? [head(tr('Caméras de circulation')), el('ul', { class: 'roads' }, ...cameras.map(button))] : []),
  ];
}

export function roadsLegend({ segments }) {
  const key = (name, text) => el('span', {}, swatch(name), tr(text));
  return [
    el('p', { class: 'when' }, tr('Touche une route, une caméra ou un avertissement sur la carte.')),
    el('p', { class: 'when keys' }, key('clear', 'dégagée'), key('partly', 'en partie couverte ou glacée'), key('covered', 'couverte ou glacée'), key('dim', 'visibilité réduite ou nulle'), key('closed', 'route fermée'), ...(segments?.some((one) => surfaceOf(one) === 'unknown') ? [key('unknown', 'état inconnu')] : [])),
    el('p', { class: 'when source' }, tr('Avant de partir, vérifie toujours sur '), el('a', { href: SITE, target: '_blank', rel: 'noopener' }, 'Québec 511'), '.'),
  ];
}
