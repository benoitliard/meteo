// Radar météo d'Environnement Canada : la dernière image, puis une heure d'animation à la demande.
import { el } from './chart.js';
import { TIMES_URL, createReader, parseTimes, radarUrl } from './ec.js';
import { ageText, whenText } from './format.js';
import { BBOX, LAKES, LAND, PLACES } from './map.js';

const TICK = 60_000;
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

const times = createReader('ec-radar-v1', TIMES_URL, parseTimes, 6 * 60);
const images = new Map(); // heure -> <img> chargée ; en mémoire seulement
let active = false;
let shown = null; // heure de l'image affichée
let failed = false;
let timer = null; // animation en cours
let loading = false;
let ui = null;

export function showRadar(visible) {
  if (visible === active) return;
  active = visible;
  if (!visible) return stop();
  ui ??= build();
  load();
}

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
  const status = el('p', { class: 'when' });
  const button = el('button', { type: 'button' });
  const slider = el('input', { type: 'range', min: 0, step: 1, 'aria-label': 'Heure de l’image' });
  button.addEventListener('click', toggle);
  slider.addEventListener('input', () => { stop(); show(ready()[slider.value]); });
  $('radar-card').replaceChildren(el('h1', {}, 'Radar'), time, status, map,
    el('div', { class: 'controls' }, button, slider),
    el('dl', { class: 'legend' }, ...LEGEND.map(([name, colors, text]) => el('div', {}, el('dt', {}, name),
      el('dd', {}, ...colors.map((color) => el('i', { style: `background: ${color}` })), ` ${text}`)))));
  return { map, picture, time, status, button, slider };
}

const ready = () => [...images.keys()].sort((a, b) => a - b);

function fetchImage(t) {
  if (images.has(t)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const image = el('img', { alt: '' });
    image.addEventListener('load', () => { images.set(t, image); resolve(true); });
    image.addEventListener('error', () => resolve(false)); // l'heure manque : l'animation la saute
    image.src = radarUrl(t, BBOX);
  });
}

async function load() {
  update();
  await times.refresh();
  const list = times.state.data ?? [];
  const latest = list.at(-1);
  if (latest === undefined || timer || loading) return update();
  const follow = shown === null || shown === ready().at(-1);
  failed = !(await fetchImage(latest)) || times.state.failing;
  // Les images sorties de l'heure affichable quittent la mémoire, sauf s'il ne reste rien d'autre.
  if (images.has(latest)) for (const t of images.keys()) if (!list.includes(t)) images.delete(t);
  if (follow || !images.has(shown)) show(ready().at(-1));
  update();
}

function show(t) {
  if (t === undefined) return;
  shown = t;
  ui.picture.replaceChildren(images.get(t));
  update();
}

async function toggle() {
  if (timer) { stop(); return update(); }
  const list = times.state.data ?? [];
  loading = true;
  update();
  // Une image à la fois, de la plus récente à la plus ancienne : la source interdit les téléchargements en rafale.
  for (const t of list.toReversed()) {
    if (!active) break;
    await fetchImage(t);
    update();
  }
  loading = false;
  if (active && !matchMedia('(prefers-reduced-motion: reduce)').matches && images.size > 1) play();
  update();
}

function play() {
  const next = () => {
    const list = ready();
    const i = (list.indexOf(shown) + 1) % list.length;
    show(list[i]);
    timer = setTimeout(next, i === list.length - 1 ? PAUSE : STEP);
  };
  timer = setTimeout(next, 0);
}

function stop() {
  clearTimeout(timer);
  timer = null;
}

function update() {
  const now = seconds();
  const list = ready();
  const total = times.state.data?.length ?? 0;
  const complete = list.length > 1;
  ui.time.textContent = shown === null ? '–' : whenText(shown, now).replace(/^à /, '');
  ui.map.setAttribute('aria-label', shown === null ? 'Carte sans image radar' : `Carte radar autour de Baie-Saint-Paul, ${whenText(shown, now)}`);
  const old = shown !== null && shown === list.at(-1) && now - shown > OLD;
  ui.status.classList.toggle('warn', old || failed);
  ui.status.textContent = shown === null ? (failed || times.state.failing ? 'Radar injoignable pour le moment.' : 'Chargement du radar…')
    : `Image d’il y a ${ageText(now - shown)}${failed ? '. Radar injoignable pour le moment.' : ''}`;
  ui.button.textContent = loading ? `Chargement ${Math.min(list.length, total)}/${total}` : timer ? 'Pause' : complete ? 'Animer' : 'Voir la dernière heure';
  ui.button.disabled = loading || shown === null;
  ui.slider.hidden = !complete;
  ui.slider.max = list.length - 1;
  ui.slider.value = list.indexOf(shown);
  ui.slider.setAttribute('aria-valuetext', ui.time.textContent);
}

setInterval(() => { if (active && !document.hidden) load(); }, TICK);
document.addEventListener('visibilitychange', () => {
  if (!active) return;
  if (document.hidden) stop(); else load();
});
