// Radar météo d'Environnement Canada : la dernière image, puis une heure d'animation à la demande.
import { createView, paint, trouble } from './block.js';
import { el } from './chart.js';
import { TIMES_URL, parseTimes, radarUrl } from './ec.js';
import { ageText, whenText } from './format.js';
import { tr } from './lang.js';
import { BBOX, LAKES, LAND, PLACES } from './map.js';
import { createSource, get } from './source.js';

const STEP = 500; // ms par image
const PAUSE = 1500; // ms sur la dernière image
const OLD = 30 * 60; // s
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
// Couleurs de la légende officielle, de faible à abondante.
const LEGEND = [
  ['Pluie', ['#9afd9a', '#00cb00', '#008000'], 'faible à abondante'],
  ['Mixte', ['#e0bde6', '#c36dd2', '#9b27af'], 'pluie et neige'],
  ['Neige', ['#7fdfeb', '#47a4f0', '#0000e0'], 'faible à abondante'],
  ['Verglas', ['#fecbc8', '#fe1e0d'], 'pluie verglaçante'],
  ['Grêle', ['#fec007'], 'grêle et pluie'],
];

const images = new Map(); // heure -> <img> chargée ; en mémoire seulement
let shown = null; // heure de l'image affichée
let timer = null; // animation en cours
let loading = null; // AbortController du chargement de l'heure
let ui = null;

const readTimes = get(TIMES_URL, parseTimes);
// La lecture réussit seulement si la dernière image arrive aussi. Pas de copie sur l'appareil.
const times = createSource({
  every: 6 * 60, timeout: 40,
  async load(signal) {
    const list = await readTimes(signal);
    const follow = shown === null || shown === ready().at(-1);
    await fetchImage(list.at(-1), signal);
    // Les images sorties de l'heure affichable quittent la mémoire.
    for (const t of images.keys()) if (!list.includes(t)) images.delete(t);
    if (!timer && (follow || !images.has(shown))) shown = ready().at(-1);
    return list;
  },
});

const view = createView([times], update);
export function show(visible) {
  if (visible) ui ??= build();
  else halt();
  view(visible);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });

function build() {
  const layer = () => el('svg', { viewBox: '0 0 700 700', 'aria-hidden': 'true' });
  const base = layer();
  base.append(el('path', { class: 'land', d: LAND }), el('path', { class: 'lake', d: LAKES }));
  const top = layer();
  top.append(el('path', { class: 'shore', d: LAND }), ...PLACES.flatMap(({ name, x, y, home, right }) => [
    el('circle', { cx: x, cy: y, r: home ? 9 : 6 }),
    el('text', { x: x + (right ? 14 : -14), y: y + 9, 'text-anchor': right ? 'start' : 'end' }, name),
  ]));
  const picture = el('div');
  const map = el('div', { class: 'map', role: 'img' }, base, picture, top);
  const time = el('p', { class: 'radar-time' });
  const status = el('div');
  const button = el('button', { type: 'button' });
  const slider = el('input', { type: 'range', min: 0, step: 1, 'aria-label': tr('Heure de l’image') });
  button.addEventListener('click', toggle);
  slider.addEventListener('input', () => { stop(); shown = ready()[slider.value] ?? shown; update(); });
  $('radar-card').replaceChildren(el('h1', { class: 'sr' }, tr('Radar')), time, status, map,
    el('div', { class: 'controls' }, button, slider),
    el('dl', { class: 'legend' }, ...LEGEND.map(([name, colors, text]) => el('div', {}, el('dt', {}, tr(name)),
      el('dd', {}, ...colors.map((color) => el('i', { style: `background: ${color}` })), ` ${tr(text)}`)))));
  return { map, picture, time, status, button, slider };
}

const ready = () => [...images.keys()].sort((a, b) => a - b);

/** Une heure absente ou une image cassée donne une erreur, jamais un blocage. */
function fetchImage(t, signal) {
  if (images.has(t)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const image = el('img', { alt: '' });
    image.addEventListener('load', () => { images.set(t, image); resolve(); });
    image.addEventListener('error', () => reject(new Error('image illisible')));
    signal.addEventListener('abort', () => { image.removeAttribute('src'); reject(signal.reason); });
    image.src = radarUrl(t, BBOX);
  });
}

async function toggle() {
  if (loading) return;
  if (timer) { stop(); return update(); }
  const mine = new AbortController();
  loading = mine;
  update();
  // Une image à la fois, de la plus récente à la plus ancienne : la source interdit les téléchargements en rafale.
  let misses = 0;
  for (const t of (times.state.data ?? []).toReversed()) {
    if (mine.signal.aborted || misses === 2) break; // deux échecs de suite : inutile d'insister
    const late = setTimeout(() => mine.abort(new Error('délai dépassé')), 20_000);
    try { await fetchImage(t, mine.signal); misses = 0; } catch { misses += 1; }
    clearTimeout(late);
    update();
  }
  if (loading === mine) loading = null;
  if (!mine.signal.aborted && images.size > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  update();
}

function play() {
  const next = () => {
    const list = ready();
    const i = (list.indexOf(shown) + 1) % list.length;
    shown = list[i];
    update();
    timer = setTimeout(next, i === list.length - 1 ? PAUSE : STEP);
  };
  timer = setTimeout(next, 0);
}

function stop() {
  clearTimeout(timer);
  timer = null;
}

/** La vue est cachée : ni animation ni téléchargement. */
function halt() {
  stop();
  loading?.abort(new Error('vue cachée'));
  loading = null;
}

function update() {
  if (!ui) return;
  const now = seconds();
  const list = ready();
  const total = times.state.data?.length ?? 0;
  const complete = list.length > 1;
  const { failing } = times.state;
  const image = images.get(shown);
  if (image && image.parentNode !== ui.picture) ui.picture.replaceChildren(image);
  ui.time.textContent = shown === null ? '–' : whenText(shown, now, true);
  ui.map.setAttribute('aria-label', tr(shown === null ? 'Carte sans image radar' : 'Carte radar autour de Baie-Saint-Paul, {when}', { when: shown && whenText(shown, now) }));
  paint(ui.status, () => {
    const old = shown !== null && shown === list.at(-1) && now - shown > OLD;
    const age = shown === null ? '' : tr(old ? 'Image ancienne, prise il y a {age}' : 'Image prise il y a {age}', { age: ageText(now - shown) });
    if (failing) return [trouble(times, 'radar', tr(shown === null ? 'Radar indisponible pour le moment. La carte ne dit rien des précipitations.' : '{age}. Radar injoignable.', { age }))];
    return [el('p', { class: `when${old ? ' warn' : ''}` }, age || tr('Chargement du radar…'))];
  });
  ui.button.textContent = loading ? tr('Chargement {n}/{total}', { n: Math.min(list.length, total), total }) : timer ? tr('Pause') : tr(complete ? 'Animer' : 'Voir la dernière heure');
  ui.button.disabled = Boolean(loading) || shown === null;
  ui.slider.hidden = !complete;
  ui.slider.max = list.length - 1;
  ui.slider.value = list.indexOf(shown);
  ui.slider.setAttribute('aria-valuetext', ui.time.textContent);
}
