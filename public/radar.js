// Radar météo d'Environnement Canada : la dernière image, puis une heure d'animation à la demande.
import { createView, paint, trouble, warmer } from './block.js';
import { el } from './chart.js';
import { TIMES_URL, parseTimes, radarUrl } from './ec.js';
import { ageText, whenText } from './format.js';
import { tr } from './lang.js';
import { VIEWS } from './map.js';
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

const images = new Map(); // « zoom heure » -> <img> chargée ; en mémoire seulement
const pending = new Map(); // même clé -> lecture en cours
let zoom = 0; // rang dans VIEWS
let zoomFailed = false;
let shown = null; // heure de l'image affichée
let timer = null; // animation en cours
let loading = null; // AbortController du chargement demandé : l'heure ou un autre zoom
let ui = null;

// Notre serveur garde les heures et les images déjà lues. Sinon, le navigateur lit Environnement Canada.
const readRelay = get('api/radar', (text) => {
  const list = JSON.parse(text);
  if (!list.length) throw new Error('aucune heure');
  return list;
});
const readTimes = (signal) => readRelay(AbortSignal.timeout(5000)).catch(() => get(TIMES_URL, parseTimes)(signal));
// La lecture réussit seulement si la dernière image arrive aussi. Pas de copie sur l'appareil.
const times = createSource({
  every: 6 * 60, timeout: 40,
  async load(signal) {
    const list = await readTimes(signal);
    const follow = shown === null || shown === ready().at(-1);
    await fetchImage(list.at(-1), zoom, signal);
    // Les images sorties de l'heure affichable quittent la mémoire.
    for (const key of images.keys()) if (!list.includes(timeOf(key))) images.delete(key);
    if (!timer && (follow || !images.has(keyOf(zoom, shown)))) shown = ready().at(-1) ?? null;
    fetchOthers();
    return list;
  },
});

const view = createView([times], update);
const warmTimes = warmer(times);
/** La dernière image, puis la même aux autres zooms. Pas l'heure entière : la source interdit les rafales. */
export const warm = async () => { await warmTimes(); await fetchOthers(); };
export function show(visible) {
  if (visible) ui ??= build();
  else halt();
  view(visible);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });

function build() {
  const layer = () => el('svg', { viewBox: '0 0 700 700', 'aria-hidden': 'true' });
  const base = layer();
  const top = layer();
  const picture = el('div');
  const map = el('div', { class: 'map', role: 'img' }, base, picture, top);
  const spinner = el('div', { class: 'spinner', role: 'status' });
  const zoomButton = (step, d, label) => {
    const node = el('button', { type: 'button', 'aria-label': tr(label) }, el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, el('path', { d })));
    node.addEventListener('click', () => changeZoom(step));
    return node;
  };
  const closer = zoomButton(-1, 'M5 12h14M12 5v14', 'Agrandir la carte');
  const wider = zoomButton(1, 'M5 12h14', 'Voir une région plus large');
  const time = el('p', { class: 'radar-time' });
  const status = el('div');
  const button = el('button', { type: 'button' });
  const slider = el('input', { type: 'range', min: 0, step: 1, 'aria-label': tr('Heure de l’image') });
  button.addEventListener('click', toggle);
  slider.addEventListener('input', () => { stop(); shown = ready()[slider.value] ?? shown; update(); });
  slider.addEventListener('change', fetchOthers);
  $('radar-card').replaceChildren(el('h1', { class: 'sr' }, tr('Radar')), time, status,
    el('div', { class: 'map-box' }, map, spinner, el('div', { class: 'zoom' }, closer, wider)),
    el('div', { class: 'controls' }, button, slider),
    el('dl', { class: 'legend' }, ...LEGEND.map(([name, colors, text]) => el('div', {}, el('dt', {}, tr(name)),
      el('dd', {}, ...colors.map((color) => el('i', { style: `background: ${color}` })), ` ${tr(text)}`)))));
  return { base, top, map, picture, spinner, closer, wider, time, status, button, slider };
}

function drawMap() {
  const { land, lakes, places } = VIEWS[zoom];
  ui.base.replaceChildren(el('path', { class: 'land', d: land }), el('path', { class: 'lake', d: lakes }));
  ui.top.replaceChildren(el('path', { class: 'shore', d: land }), ...places.flatMap(({ name, x, y, home, right }) => [
    el('circle', { cx: x, cy: y, r: home ? 9 : 6 }),
    el('text', { x: x + (right ? 14 : -14), y: y + 9, 'text-anchor': right ? 'start' : 'end' }, name),
  ]));
}

const keyOf = (level, t) => `${level} ${t}`;
const timeOf = (key) => Number(key.split(' ')[1]);
/** Heures chargées pour le zoom affiché. */
const ready = () => [...images.keys()].filter((key) => key.startsWith(`${zoom} `)).map(timeOf).sort((a, b) => a - b);

/** Une heure absente ou une image cassée donne une erreur, jamais un blocage. */
function fetchImage(t, level, signal) {
  const key = keyOf(level, t);
  if (images.has(key)) return Promise.resolve();
  if (pending.has(key)) return pending.get(key);
  const reading = new Promise((resolve, reject) => {
    const image = el('img', { alt: '' });
    image.addEventListener('load', () => { images.set(key, image); resolve(); });
    let direct = false;
    image.addEventListener('error', () => {
      if (direct || signal.aborted) return reject(new Error('image illisible'));
      direct = true;
      image.src = radarUrl(t, VIEWS[level].bbox);
    });
    signal.addEventListener('abort', () => { image.removeAttribute('src'); reject(signal.reason); });
    image.src = `api/radar/${level}/${t}.png`;
  }).finally(() => pending.delete(key));
  pending.set(key, reading);
  return reading;
}

/** Lit d'avance l'image affichée aux autres zooms, une à la fois, du plus proche au plus loin. Un échec ne se voit pas : le bouton la redemandera. */
let others = null;
function fetchOthers() {
  others ??= (async () => {
    const levels = [...VIEWS.keys()].sort((a, b) => Math.abs(a - zoom) - Math.abs(b - zoom));
    for (const level of levels) {
      if (shown === null || document.hidden || navigator.connection?.saveData) continue;
      try { await fetchImage(shown, level, AbortSignal.timeout(20_000)); } catch { /* voir plus haut */ }
    }
  })().finally(() => { others = null; });
  return others;
}

async function toggle() {
  if (loading) return;
  if (timer) { stop(); fetchOthers(); return update(); }
  const mine = new AbortController();
  loading = mine;
  update();
  // Une image à la fois, de la plus récente à la plus ancienne : la source interdit les téléchargements en rafale.
  let misses = 0;
  for (const t of (times.state.data ?? []).toReversed()) {
    if (mine.signal.aborted || misses === 2) break; // deux échecs de suite : inutile d'insister
    const late = setTimeout(() => mine.abort(new Error('délai dépassé')), 20_000);
    try { await fetchImage(t, zoom, mine.signal); misses = 0; } catch { misses += 1; }
    clearTimeout(late);
    update();
  }
  if (loading === mine) loading = null;
  if (!mine.signal.aborted && ready().length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  update();
}

/** La carte change seulement quand son image est là : une carte vide ferait croire à un temps sec. */
async function changeZoom(step) {
  const next = zoom + step;
  if (loading || shown === null || !VIEWS[next]) return;
  stop();
  const mine = new AbortController();
  loading = mine;
  update();
  const late = setTimeout(() => mine.abort(new Error('délai dépassé')), 20_000);
  try {
    await fetchImage(shown, next, mine.signal);
    if (loading === mine) { zoom = next; zoomFailed = false; }
  } catch { zoomFailed = loading === mine; } // la vue cachée n'est pas une panne
  clearTimeout(late);
  if (loading === mine) loading = null;
  update();
  fetchOthers();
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
  const complete = list.length > 1;
  const { failing } = times.state;
  if (ui.zoom !== zoom) { ui.zoom = zoom; drawMap(); }
  const image = images.get(keyOf(zoom, shown));
  if (image && image.parentNode !== ui.picture) ui.picture.replaceChildren(image);
  ui.time.textContent = shown === null ? (failing ? '–' : '\u00a0') : whenText(shown, now, true);
  ui.map.setAttribute('aria-label', tr(shown === null ? 'Carte sans image radar' : 'Carte radar autour de Baie-Saint-Paul, {when}', { when: shown && whenText(shown, now) }));
  paint(ui.status, () => {
    const old = shown !== null && shown === list.at(-1) && now - shown > OLD;
    const age = shown === null ? '' : tr(old ? 'Image ancienne, prise il y a {age}' : 'Image prise il y a {age}', { age: ageText(now - shown) });
    if (failing) return [trouble(times, 'radar', tr(shown === null ? 'Radar indisponible pour le moment. La carte ne dit rien des précipitations.' : '{age}. Radar injoignable.', { age }))];
    return [el('p', { class: `when${old || zoomFailed ? ' warn' : ''}` }, zoomFailed ? tr('{age}. Radar injoignable.', { age }) : age || '\u00a0')];
  });
  const busy = Boolean(loading) || (shown === null && !failing);
  ui.spinner.hidden = !busy;
  ui.spinner.textContent = busy ? tr('Chargement du radar…') : ''; // lu, jamais montré
  for (const [button, step] of [[ui.closer, -1], [ui.wider, 1]]) button.disabled = busy || shown === null || !VIEWS[zoom + step];
  ui.button.textContent = timer ? tr('Pause') : tr(complete ? 'Animer' : 'Voir la dernière heure');
  ui.button.disabled = Boolean(loading) || shown === null;
  ui.slider.hidden = !complete;
  ui.slider.max = list.length - 1;
  ui.slider.value = list.indexOf(shown);
  ui.slider.setAttribute('aria-valuetext', ui.time.textContent);
}
