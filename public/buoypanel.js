// Bouées du Saint-Laurent, dans l'onglet Saint-Laurent. L'Observatoire voit l'adresse IP de qui les lit : rien n'est lu avant que la personne descende jusqu'à la liste.
import { createView, paint, trouble, waiting } from './block.js';
import { BUOY_FRESH, buoysUrl, nearestTown, parseBuoys } from './buoys.js';
import { el } from './chart.js';
import { directionName, number, whenText } from './format.js';
import { locale, shown, tr } from './lang.js';
import { createSource, get } from './source.js';

const box = document.getElementById('buoys');
const source = createSource({ key: 'bouees-v1', load: get(() => buoysUrl(Date.now() / 1000), parseBuoys), every: 3600 });
const dateOf = (t) => new Date(t * 1000).toLocaleDateString(locale, { timeZone: 'America/Toronto', dateStyle: 'long' });
const head = () => el('div', { class: 'head' }, el('h2', {}, tr('Bouées de l’Observatoire')));
const reading = () => waiting(tr('Lecture des bouées…'), 160);

const view = createView([source], () => paint(box, () => [head(), ...content(Date.now() / 1000)]));
let near = false;
let open = false;
const watcher = new IntersectionObserver(([{ isIntersecting }]) => {
  if (!isIntersecting) return;
  near = true;
  unwatch();
  view(open);
});
// Au chargement, la page est encore courte et la liste passe à l'écran : seul un geste de la personne compte.
const GESTURES = ['scroll', 'wheel', 'touchmove'];
function moved({ type }) {
  if (type === 'scroll' && scrollY === 0) return; // l'app remonte en haut quand l'onglet change
  unwatch();
  watcher.observe(box);
}
function unwatch() {
  watcher.disconnect();
  for (const type of GESTURES) removeEventListener(type, moved);
}

export const warm = null; // jamais lues d'avance
export function show(value) {
  if (near) { open = value; return view(value); }
  if (value === open) return;
  open = value;
  unwatch();
  if (!value) return;
  paint(box, () => [head(), reading()]);
  for (const type of GESTURES) addEventListener(type, moved, { passive: true });
}

function content(now) {
  const { data, failing } = source.state;
  if (!data) return [failing ? trouble(source, 'bouees', tr('Bouées indisponibles pour le moment.')) : reading()];
  const live = data.filter(({ t }) => now - t < BUOY_FRESH);
  const month = new Date(now * 1000).getMonth() + 1;
  return [
    ...(failing ? [trouble(source, 'bouees', tr('Bouées indisponibles pour le moment.'))] : []),
    ...(live.length ? [el('ul', { class: 'zones' }, ...live.map((buoy) => row(buoy, now)))] : [
      el('p', { class: 'ahead' }, tr(month >= 11 || month <= 4 ? 'Les bouées sont retirées de l’eau pour l’hiver.' : 'Aucune bouée n’envoie de mesure récente.')),
      ...(data.length ? [el('p', { class: 'when' }, tr('Dernière mesure : {date}.', { date: dateOf(Math.max(...data.map(({ t }) => t))) })),
        el('details', { 'data-keep': 'bouees' }, el('summary', {}, tr('Voir les dernières mesures')), el('ul', { class: 'zones' }, ...data.map((buoy) => row(buoy, now))))] : []),
    ]),
    el('p', { class: 'when source' }, tr('Pêches et Océans Canada, par l’Observatoire global du Saint-Laurent. Mesures provisoires, sans contrôle de qualité.')),
  ];
}

function row(buoy, now) {
  const { id, t, wind, gust, from, air, water, waves, highest } = buoy;
  const parts = [
    waves !== null && tr('vagues de {v} m', { v: number(waves, 1) }), highest !== null && tr('la plus haute {v} m', { v: number(highest, 1) }),
    wind !== null && [tr('vent {v} km/h', { v: number(wind) }), from !== null && directionName(from)].filter(Boolean).join(' '), gust !== null && tr('rafales {v}', { v: number(gust) }),
    water !== null && tr('eau à {v} °C', { v: number(water) }), air !== null && tr('air à {v} °C', { v: number(air) }),
  ].filter(Boolean).join(shown(', '));
  return el('li', {}, el('h3', {}, tr('Au large, à {km} km de {name}', nearestTown(buoy.at))),
    el('p', {}, parts ? parts.charAt(0).toLocaleUpperCase() + parts.slice(1) : tr('Aucune mesure utilisable.')),
    el('p', { class: 'when' }, `${tr('Bouée {id}', { id })}. ${now - t < BUOY_FRESH ? whenText(t, now, true) : dateOf(t)}`));
}
