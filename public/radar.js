// Carte : le radar d'Environnement Canada (la dernière heure et la prochaine, extrapolée), le vent prévu (48 h), le courant et les glaces prévus du fleuve, la neige au sol ou l'état des routes.
import { createView, paint, trouble, warmer } from './block.js';
import { el, icon } from './chart.js';
import { ICE, SNOW, coverAt, coverColors, levelOf } from './cover.js';
import { POINT } from './current.js';
import { NEXT_TIMES_URL, TIMES_URL, nextUrl, parseNext, parseTimes, radarUrl } from './ec.js';
import { FLOW_BOX, FLOW_SCALE, flowAt, flowColors, towardOf } from './flow.js';
import { ageText, directionName, number, whenText } from './format.js';
import { tr } from './lang.js';
import { HOME, VIEWS, boxOf, levelFor } from './map.js';
import { tint, typesOf } from './nextradar.js';
import { openRoad, roadsLegend, roadsList, summary } from './roadpanel.js';
import { ROADS_BOX, ROADS_OLD, parseRoads, roadFeatures, roadsNow } from './roads.js';
import { createSource, get } from './source.js';
import { SCALE, WIND_BOX, fromOf, windAt, windColors } from './wind.js';
import { createCover, createFlow, createWind } from './windmap.js';

const STEP = 500; // ms par image
const FADE = 250; // ms entre deux images
const PAUSE = 1500; // ms sur la dernière image
const OLD = 30 * 60; // s
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const still = matchMedia('(prefers-reduced-motion: reduce)'); // la personne refuse les animations
// Couleurs de la légende officielle, de faible à abondante.
const LEGEND = [
  ['Pluie', ['#9afd9a', '#00cb00', '#008000'], 'faible à abondante'],
  ['Mixte', ['#e0bde6', '#c36dd2', '#9b27af'], 'pluie et neige'],
  ['Neige', ['#7fdfeb', '#47a4f0', '#0000e0'], 'faible à abondante'],
  ['Verglas', ['#fecbc8', '#fe1e0d'], 'pluie verglaçante'],
  ['Grêle', ['#fec007'], 'grêle et pluie'],
];

const images = new Map(); // « zoom heure calcul » -> <img> chargée ; en mémoire seulement. Calcul 0 : image observée.
let plan = { seen: [], next: null }; // heures observées, puis extrapolation { run, times } ou null
const pending = new Map(); // même clé -> lecture en cours
let mode = 'radar'; // ou « roads », ou une clé de FORECASTS
const WIDEST = VIEWS.length - 1;
let zoom = 0; // rang dans VIEWS de l'image radar affichée
let zoomFailed = false;
let shown = null; // heure de l'image affichée
let timer = null; // animation en cours
let loading = null; // AbortController du chargement demandé : l'heure ou un autre zoom
let ui = null;
let map = null; // carte prête
let mapFailed = false;
const framed = new Set(); // couches dont la carte s'est déjà approchée
const NEAR = [-70.85, 47.18, -70.05, 47.66]; // le fleuve entre Petite-Rivière-Saint-François et Saint-Irénée

const roads = createSource({ key: 'routes-v1', every: 2 * 60, load: get('api/roads', parseRoads) });

const redraw = (name) => () => { if (mode === name) update(); };
/** Glaces ou neige : des classes nommées par des mots, au lieu d'une vitesse. */
const cover = (spec) => ({
  box: spec.box, size: spec.size, levels: spec.levels, on: spec.on,
  colors: (grid, width, height) => coverColors(spec, grid, width, height),
  at: (grid, lon, lat) => coverAt(spec, grid, lon, lat),
});
const depth = (cm) => `${number(cm < 10 ? cm : Math.round(cm / 5) * 5)} cm`; // le modèle n'est pas plus précis
/** Couches prévues, lues heure par heure de la même façon. `point` : lieu dont la valeur est écrite. */
const FORECASTS = {
  wind: {
    line: createWind(redraw('wind')), point: HOME, box: WIND_BOX, size: [260, 360], colors: windColors, scale: SCALE, marks: [0, 20, 40, 60, 80, 100],
    at: windAt, decimals: 0,
    label: (when) => (when ? tr('Carte du vent prévu, {when}', { when }) : tr('Carte sans prévision de vent')),
    say: (value, speeds, home) => tr(home ? 'Vent prévu à Baie-Saint-Paul : {wind}.' : 'Vent prévu au point choisi : {wind}.',
      { wind: Math.hypot(...speeds) < 1 ? value : `${value} ${directionName(fromOf(speeds))}` }),
    about: (run, now) => tr('Prévision calculée il y a {age}', { age: ageText(now - run) }),
    missing: () => tr('Prévision de vent indisponible pour le moment.'), failing: () => tr('Prévision de vent injoignable.'),
    loading: () => tr('Chargement du vent…'), hint: () => tr('Touche la carte pour lire le vent à un autre endroit.'),
  },
  current: {
    line: createFlow(redraw('current')), point: POINT.toReversed(), box: FLOW_BOX, size: [1076, 990], colors: flowColors, scale: FLOW_SCALE, marks: [0, 4, 8, 12, 16],
    at: flowAt, decimals: 1,
    label: (when) => (when ? tr('Carte du courant prévu, {when}', { when }) : tr('Carte sans prévision du courant')),
    say: (value, speeds, home) => (!speeds ? tr('Aucun courant prévu à cet endroit.')
      : tr(home ? 'Courant prévu devant Cap-aux-Corbeaux : {current}.' : 'Courant prévu au point choisi : {current}.',
        { current: Math.hypot(...speeds) < 1 ? value : tr('{v} vers {direction}', { v: value, direction: directionName(towardOf(speeds)) }) })),
    about: () => tr('Prévision en surface, modèle STLE200'),
    missing: () => tr('Prévision du courant indisponible pour le moment.'), failing: () => tr('Prévision du courant injoignable.'),
    loading: () => tr('Chargement du courant…'), hint: () => tr('Touche le fleuve pour lire le courant à un autre endroit.'),
  },
  ice: {
    ...cover(ICE), line: createCover(ICE)(redraw('ice')), point: POINT.toReversed(),
    text: (value) => tr(ICE.levels[levelOf(ICE.levels, value)][1]),
    label: (when) => (when ? tr('Carte des glaces prévues, {when}', { when }) : tr('Carte sans prévision des glaces')),
    say: (value, found, home) => (found === null ? tr('Aucune donnée sur les glaces à cet endroit.')
      : tr(home ? 'Glaces prévues devant Baie-Saint-Paul : {ice}.' : 'Glaces prévues au point choisi : {ice}.', { ice: value.toLocaleLowerCase() })),
    about: (run, now) => tr('Prévision calculée il y a {age}', { age: ageText(now - run) }),
    missing: () => tr('Prévision des glaces indisponible pour le moment.'), failing: () => tr('Prévision des glaces injoignable.'),
    loading: () => tr('Chargement des glaces…'), hint: () => tr('Touche le fleuve pour lire les glaces à un autre endroit.'),
  },
  snow: {
    ...cover(SNOW), line: createCover(SNOW, true)(redraw('snow')), point: HOME,
    text: (value) => (value < 1 ? tr('Presque pas de neige') : depth(value)),
    label: (when) => (when ? tr('Carte de la neige au sol, {when}', { when }) : tr('Carte sans donnée sur la neige')),
    say: (value, found, home) => {
      if (found === null && !home) return tr('Pas de neige au sol à cet endroit.');
      if (found < 1) return tr(home ? 'Presque pas de neige au sol à Baie-Saint-Paul.' : 'Presque pas de neige au sol au point choisi.');
      return tr(home ? 'Environ {depth} de neige au sol à Baie-Saint-Paul.' : 'Environ {depth} de neige au sol au point choisi.', { depth: value });
    },
    about: () => tr('Estimation d’Environnement Canada, et non une mesure'),
    missing: () => tr('Neige au sol indisponible pour le moment.'), failing: () => tr('Neige au sol injoignable.'),
    loading: () => tr('Chargement de la neige…'), hint: () => tr('Touche la carte pour lire la neige à un autre endroit.'),
  },
};
for (const layer of Object.values(FORECASTS)) layer.home = layer.point;
const line = () => FORECASTS[mode]?.line;
const activate = () => { for (const [name, layer] of Object.entries(FORECASTS)) layer.line.source.setActive(visible && mode === name); roads.setActive(visible && mode === 'roads'); };

// Notre serveur garde les heures et les images déjà lues. Sinon, le navigateur lit Environnement Canada.
const readRelay = get('api/radar', (text) => {
  const list = JSON.parse(text);
  if (!list.length) throw new Error('aucune heure');
  return list;
});
const readTimes = (signal) => readRelay(AbortSignal.timeout(5000)).catch(() => get(TIMES_URL, parseTimes)(signal));
const readNext = (signal) => get('api/radar/next', JSON.parse)(AbortSignal.timeout(5000)).catch(() => get(NEXT_TIMES_URL, parseNext)(signal));
/** Calcul dont vient l'image de cette heure ; 0 si elle est observée. */
const runOf = (t) => (plan.next && t > plan.seen.at(-1) ? plan.next.run : 0);
// La lecture réussit seulement si la dernière image arrive aussi. Pas de copie sur l'appareil.
const times = createSource({
  every: 6 * 60, timeout: 40,
  async load(signal) {
    // Sans extrapolation, la dernière heure s'affiche quand même.
    const [seen, coming] = await Promise.all([readTimes(signal), readNext(AbortSignal.any([signal, AbortSignal.timeout(15_000)])).catch(() => null)]);
    const now = seen.at(-1);
    // Une extrapolation en retard sur le radar sert encore pour les heures qui restent.
    const times = now - coming?.run <= OLD ? coming.times.filter((t) => t > now) : [];
    const fresh = { seen, next: times.length ? { run: coming.run, times } : null };
    await fetchImage(now, zoom, signal, 0);
    // Le nouveau calcul remplace l'ancien : ses images à l'écran sont lues avant, sinon l'animation les perdrait.
    if (fresh.next?.run !== plan.next?.run) {
      const late = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
      const wanted = timer ? times : times.filter((t) => t === shown);
      try {
        if (wanted.length) await fetchImage(now, WIDEST, late, 0);
        for (const t of wanted) await fetchImage(t, zoom, late, fresh.next.run);
      } catch { /* l'animation continue avec les images lues */ }
    }
    const follow = shown === null || shown === latest();
    plan = fresh;
    // Les images sorties des heures affichables quittent la mémoire.
    const all = [...seen, ...times];
    for (const key of images.keys()) {
      const [, t, run] = key.split(' ').map(Number);
      if (!all.includes(t) || run !== runOf(t)) images.delete(key);
    }
    if (!timer && (follow || !images.has(keyOf(zoom, shown)))) shown = latest() ?? null;
    fetchOthers();
    return seen;
  },
});

const view = createView([times], update);
roads.subscribe(() => { if (visible && mode === 'roads') update(); });
const warmTimes = warmer(times);
/** La dernière image, puis la même aux autres zooms. Pas l'heure entière : la source interdit les rafales. */
export const warm = async () => { await warmTimes(); await fetchOthers(); };
let visible = false;
export function show(value) {
  visible = value;
  if (visible) { ui ??= build(); if (location.hash === '#radar/glaces') pick('ice'); } else halt();
  activate();
  view(visible);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });

function build() {
  const canvas = el('div', { class: 'map' });
  const spinner = el('div', { class: 'spinner', role: 'status' });
  const zoomButton = (step, d, label) => {
    const node = el('button', { type: 'button', 'aria-label': tr(label) }, el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, el('path', { d })));
    node.addEventListener('click', () => { if (step < 0) map?.map.zoomIn(); else map?.map.zoomOut(); });
    return node;
  };
  const closer = zoomButton(-1, 'M5 12h14M12 5v14', 'Agrandir la carte');
  const wider = zoomButton(1, 'M5 12h14', 'Voir une région plus large');
  const time = el('p', { class: 'radar-time' });
  const status = el('div');
  const button = el('button', { type: 'button', class: 'play' }); // dans la carte, comme le zoom
  const slider = el('input', { type: 'range', min: 0, step: 1 });
  const legend = el('div');
  const controls = el('div', { class: 'controls' }, slider);
  const keys = el('div'); // légende des routes
  const list = el('div');
  const all = el('details', { class: 'all-roads' }, el('summary', {}, tr('Voir en liste')), list);
  button.addEventListener('click', () => (line() ? line().toggle() : toggle()));
  slider.addEventListener('input', () => {
    if (line()) { line().choose(line().times()[slider.value]); return; }
    stop();
    shown = ready()[slider.value] ?? shown;
    update();
  });
  slider.addEventListener('change', () => { if (mode === 'radar') fetchOthers(); });
  const layer = (name, text) => {
    const input = el('input', { type: 'radio', name: 'layer', value: name, ...(name === mode ? { checked: '' } : {}) });
    input.addEventListener('change', () => changeMode(name));
    return el('label', {}, input, el('span', {}, text));
  };
  $('radar-card').replaceChildren(el('h1', { class: 'sr' }, tr('Carte')),
    el('fieldset', { class: 'layers' }, el('legend', { class: 'sr' }, tr('Couche de la carte')), layer('radar', tr('Radar')), layer('wind', tr('Vent')), layer('current', tr('Courant')), layer('ice', tr('Glaces')), layer('snow', tr('Neige')), layer('roads', tr('Routes'))),
    time, status,
    el('div', { class: 'map-box' }, canvas, spinner, button, el('div', { class: 'zoom' }, closer, wider)),
    controls, legend, keys, all);
  loadMap(canvas);
  return { canvas, spinner, closer, wider, time, status, button, slider, controls, legend, keys, list, all };
}

/** La bibliothèque de carte pèse lourd : elle est lue à la première ouverture de l'onglet. */
async function loadMap(container) {
  try {
    const [{ createMap }, { createParticles }] = await Promise.all([import('./basemap.js'), import('./particles.js')]);
    const ready = await createMap(container);
    const particles = createParticles(ready.map);
    const label = el('div', { class: 'wind-pin' });
    const pin = new ready.Marker({ element: label, anchor: 'bottom' }).setLngLat(HOME);
    ready.map.on('click', ({ lngLat, point }) => {
      if (mode === 'roads') { openRoad(roadsNow(roads.state.data, seconds()), map.roadsAt(point), seconds()); return; }
      if (!line()) return;
      const layer = FORECASTS[mode];
      layer.point = [lngLat.lng, lngLat.lat];
      layer.outside = Boolean(layer.on) && map.groundAt(point) !== layer.on; // la neige est sur la terre, les glaces sur le fleuve
      update();
    });
    ready.map.on('moveend', () => { matchZoom(); update(); });
    map = { ...ready, particles, label, pin };
    frame();
  } catch (error) {
    console.warn('Carte :', error);
    mapFailed = true;
    container.replaceChildren(el('p', { class: 'when warn' }, tr('Cet appareil ne peut pas afficher la carte.')));
  }
  update();
}

/** Un lien de l'app ouvre directement une couche. */
function pick(name) {
  if (mode === name) return;
  $('radar-card').querySelector(`input[value="${name}"]`).checked = true;
  changeMode(name);
}

function changeMode(name) {
  halt();
  mode = name;
  activate();
  if (mode === 'radar') matchZoom();
  frame();
  update();
}

/** Le fleuve est mince et les routes sont courtes : à la première ouverture de ces couches, la carte s'en approche. */
function frame() {
  const box = { current: NEAR, ice: NEAR, roads: ROADS_BOX }[mode];
  if (!map || !box || framed.has(mode)) return;
  framed.add(mode);
  const [west, , east] = map.view();
  if (mode === 'roads' || east - west > 1.5) map.map.fitBounds(box, { duration: still.matches ? 0 : 800 });
}

const keyOf = (level, t, run = runOf(t)) => `${level} ${t} ${run}`;
const timeOf = (key) => Number(key.split(' ')[1]);
/** Heures chargées pour le zoom affiché. */
const ready = () => [...images.keys()].filter((key) => key.startsWith(`${zoom} `) && key === keyOf(zoom, timeOf(key))).map(timeOf).sort((a, b) => a - b);
/** Heure de la dernière image observée et chargée. */
const latest = () => ready().findLast((t) => !runOf(t));

/** Une heure absente ou une image cassée donne une erreur, jamais un blocage. */
function fetchImage(t, level, signal, run = runOf(t)) {
  const key = keyOf(level, t, run);
  if (images.has(key)) return Promise.resolve();
  if (pending.has(key)) return pending.get(key);
  const reading = new Promise((resolve, reject) => {
    const image = el('img', { alt: '', crossorigin: 'anonymous' }); // sinon WebGL refuse une image d'un autre site
    // Une fois chargée, l'image ne dépend plus du délai : sinon il l'effacerait, et la carte ferait croire à un temps sec.
    const give = () => { image.removeAttribute('src'); reject(signal.reason); };
    image.addEventListener('load', () => { signal.removeEventListener('abort', give); images.set(key, image); resolve(); });
    let direct = false;
    image.addEventListener('error', () => {
      if (direct || signal.aborted) return reject(new Error('image illisible'));
      direct = true;
      image.src = run ? nextUrl(run, t, VIEWS[level].bbox) : radarUrl(t, VIEWS[level].bbox);
    });
    signal.addEventListener('abort', give);
    image.src = run ? `api/radar/next/${run}/${level}/${t}.png` : `api/radar/${level}/${t}.png`;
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
  // Une image à la fois, de la plus récente à la plus ancienne, puis la suite prévue : la source interdit les téléchargements en rafale.
  const { seen, next } = plan;
  // La prévision a besoin de la vue la plus large : elle dit où il pleut et où il neige.
  const parts = [seen.toReversed().map((t) => [t, zoom]), next ? [[seen.at(-1), WIDEST], ...next.times.map((t) => [t, zoom])] : []];
  for (const part of parts) {
    let misses = 0;
    for (const [t, level] of part) {
      if (mine.signal.aborted || misses === 2) break; // deux échecs de suite : inutile d'insister
      const late = setTimeout(() => mine.abort(new Error('délai dépassé')), 20_000);
      try { await fetchImage(t, level, mine.signal); misses = 0; } catch { misses += 1; }
      clearTimeout(late);
      update();
      if (misses && level === WIDEST && level !== zoom) break; // type inconnu : pas de prévision
    }
  }
  if (loading === mine) loading = null;
  if (!mine.signal.aborted && ready().length > 1 && !still.matches) play();
  update();
}

/** Lit l'image radar qui convient à la vue. L'ancienne reste à sa place exacte en attendant. */
async function matchZoom() {
  if (!map || mode !== 'radar' || shown === null) return;
  const next = levelFor(map.view());
  if (next === zoom) { zoomFailed = false; return; }
  stop();
  loading?.abort(new Error('autre zoom'));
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
  for (const layer of Object.values(FORECASTS)) layer.line.stop();
  loading?.abort(new Error('vue cachée'));
  loading = null;
}

function update() {
  if (!ui) return;
  if (ui.mode !== mode) { ui.mode = mode; ui.legend.replaceChildren(...(line() ? [FORECASTS[mode].levels ? levelLegend(FORECASTS[mode]) : scaleLegend(FORECASTS[mode])] : mode === 'radar' ? [radarLegend()] : [])); }
  const onRoads = mode === 'roads';
  ui.controls.hidden = onRoads || mode === 'snow'; // une seule heure : ni curseur ni animation
  ui.time.hidden = Boolean(FORECASTS[mode]?.levels); // glaces et neige changent lentement : l'état passe avant l'heure
  ui.button.hidden = ui.controls.hidden;
  for (const node of [ui.keys, ui.all]) node.hidden = !onRoads;
  if (!onRoads) setRoads(null, null);
  if (map) {
    ui.closer.disabled = map.map.getZoom() >= map.map.getMaxZoom() - 0.01;
    // La région entière est visible : la carte ne s'éloigne plus.
    const [west, , east] = map.view();
    const [minWest, , maxEast] = boxOf(VIEWS.at(-1));
    ui.wider.disabled = east - west >= (maxEast - minWest) * 0.99;
  } else ui.closer.disabled = ui.wider.disabled = true;
  if (onRoads) updateRoads(); else if (line()) updateForecast(FORECASTS[mode]); else updateRadar();
}

function setBusy(busy, text) {
  const waiting = busy || !(map || mapFailed);
  ui.spinner.hidden = !waiting;
  ui.spinner.textContent = waiting ? text : ''; // lu, jamais montré
}
function setLabel(text) { map?.map.getCanvas().setAttribute('aria-label', text); }
/** Ne renvoie l'image à la carte graphique que si elle change. */
function setLayer(id, key, image, box) {
  if (!map || map[id] === key) return;
  map[id] = key;
  map.setLayer(id, image(), box);
}

/** Pendant l'animation, une image se fond dans la suivante. Ailleurs, elle change d'un coup. */
function setRadar(key, image) {
  if (!map || map.radar === key) return;
  map.radar = key;
  map.setRadar(image && runOf(shown) ? tinted(image) : image, boxOf(VIEWS[zoom]), timer ? FADE : 0);
}

/** Ne redonne les routes à la carte que si elles changent. */
function setRoads(key, data) {
  if (!map || (map.roads ?? null) === key) return;
  map.roads = key;
  map.setRoads(data);
}

function updateRoads() {
  const now = seconds();
  const { data, failing, loading } = roads.state;
  const view = roadsNow(data, now);
  const { segments } = view;
  const read = segments && data.segments.at;
  setRadar(null);
  for (const name of Object.keys(FORECASTS)) setLayer(name, null, () => null);
  map?.particles.show(null);
  map?.pin.remove();
  const drawn = roadFeatures(view);
  setRoads(JSON.stringify(drawn), drawn);

  ui.time.textContent = read ? whenText(read, now, true) : failing ? '–' : '\u00a0';
  setLabel(tr('Carte des routes de Charlevoix'));
  paint(ui.status, () => {
    if (!data) return [failing ? trouble(roads, 'routes', tr('État des routes indisponible pour le moment.')) : el('p', { class: 'when' }, '\u00a0')];
    const old = read && now - read > ROADS_OLD;
    return [el('p', { class: 'wind-now' }, summary(view)),
      failing ? trouble(roads, 'routes', tr('État des routes injoignable.'))
        : el('p', { class: `when${old ? ' warn' : ''}` }, read ? tr('Québec 511, lu il y a {age}', { age: ageText(now - read) }) : 'Québec 511')];
  });
  paint(ui.keys, () => (data ? roadsLegend(view) : []));
  paint(ui.list, () => (data ? roadsList(view, now) : []));
  ui.all.hidden = !data;
  if (mapFailed) ui.all.open = true;
  setBusy(!data && !failing && loading, tr('Chargement des routes…'));
}

function pixels(image) {
  const canvas = el('canvas', { width: image.naturalWidth, height: image.naturalHeight });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  return { canvas, context, picture: context.getImageData(0, 0, canvas.width, canvas.height) };
}

/** Image prévue, aux couleurs de la légende. Refaite à chaque affichage : garder chaque copie remplirait la mémoire du téléphone. */
let types = { key: null, cells: typesOf([], 0) };
function tinted(image) {
  const key = keyOf(WIDEST, plan.seen.at(-1));
  if (types.key !== key && images.has(key)) { // sinon, la répartition précédente sert encore
    const { picture } = pixels(images.get(key));
    types = { key, cells: typesOf(picture.data, picture.width) };
  }
  const { canvas, context, picture } = pixels(image);
  const width = (level) => { const [west, , east] = boxOf(VIEWS[level]); return east - west; };
  tint(picture.data, picture.width, types.cells, width(zoom) / width(WIDEST));
  context.putImageData(picture, 0, 0);
  return canvas;
}

function updateRadar() {
  const now = seconds();
  const list = ready();
  const complete = list.length > 1;
  const { failing } = times.state;
  const image = images.get(keyOf(zoom, shown));
  for (const name of Object.keys(FORECASTS)) setLayer(name, null, () => null);
  setRadar(image ? keyOf(zoom, shown) : null, image);
  map?.particles.show(null);
  map?.pin.remove();
  ui.time.textContent = shown === null ? (failing ? '–' : '\u00a0') : whenText(shown, now, true);
  setLabel(tr(shown === null ? 'Carte sans image radar' : 'Carte radar autour de Baie-Saint-Paul, {when}', { when: shown && whenText(shown, now) }));
  paint(ui.status, () => {
    const coming = shown !== null && runOf(shown) > 0;
    const old = shown !== null && shown === latest() && now - shown > OLD;
    const age = shown === null ? '' : coming ? comingText(shown - now) : tr(old ? 'Image ancienne, prise il y a {age}' : 'Image prise il y a {age}', { age: ageText(now - shown) });
    if (failing) return [trouble(times, 'radar', tr(shown === null ? 'Radar indisponible pour le moment. La carte ne dit rien des précipitations.' : '{age}. Radar injoignable.', { age }))];
    return [el('p', { class: `when${old || zoomFailed ? ' warn' : ''}` }, zoomFailed ? tr('{age}. Radar injoignable.', { age }) : age || '\u00a0')];
  });
  setBusy(Boolean(loading) || (shown === null && !failing), tr('Chargement du radar…'));
  setButton(Boolean(timer), tr(complete || !still.matches ? 'Animer' : 'Voir les autres images'));
  ui.button.disabled = Boolean(loading) || shown === null;
  setSlider(list, shown, tr('Heure de l’image'));
}

/** Une prévision de radar peut être déjà passée : la source publie avec quelques minutes de retard. */
const comingText = (wait) => (wait < 60 ? tr('Prévision, maintenant') : tr('Prévision, dans {age}', { age: ageText(wait) }));

/** Icône seule ; son nom reste lu par un lecteur d'écran et montré au survol. */
function setButton(playing, action) {
  const name = playing ? tr('Pause') : action;
  if (ui.button.title === name) return;
  ui.button.title = name;
  ui.button.setAttribute('aria-label', name);
  ui.button.replaceChildren(icon(playing ? 'pause' : 'play'));
}

function setSlider(list, value, label) {
  ui.slider.hidden = list.length < 2;
  ui.slider.max = list.length - 1;
  ui.slider.value = list.indexOf(value);
  ui.slider.setAttribute('aria-label', label);
  ui.slider.setAttribute('aria-valuetext', ui.time.textContent);
}

function updateForecast(layer) {
  const now = seconds();
  const { source, playing, wanted, failed } = layer.line;
  const { failing } = source.state;
  const view = layer.line.shown();
  setRadar(null);
  for (const [name, other] of Object.entries(FORECASTS)) if (other !== layer) setLayer(name, null, () => null);
  setLayer(mode, view ? `${view.run} ${view.t}` : null, () => (view ? colorImage(layer, view.grid) : null), layer.box);
  map?.particles.show(layer.levels ? null : view?.grid ?? null, layer === FORECASTS.current);

  const speeds = view && !layer.outside ? layer.at(view.grid, ...layer.point) : null; // pour les glaces et la neige : un seul nombre
  const value = layer.text ? speeds !== null && layer.text(speeds) : speeds && `${number(Math.hypot(...speeds), layer.decimals)} km/h`;
  if (map && view) {
    map.label.replaceChildren(value || '–');
    map.pin.setLngLat(layer.point).addTo(map.map);
  } else map?.pin.remove();

  ui.time.textContent = view ? whenText(view.t, now, true) : failing ? '–' : '\u00a0';
  setLabel(layer.label(view && whenText(view.t, now)));
  paint(ui.status, () => {
    if (!view) return [failing ? trouble(source, mode, layer.missing()) : el('p', { class: 'when' }, '\u00a0')];
    const lines = [el('p', { class: layer.levels ? 'wind-now state' : 'wind-now' }, layer.say(value, speeds, layer.point === layer.home))];
    const when = layer.levels ? [whenText(view.t, now, true)] : [];
    if (when.length && (failing || failed)) lines.push(el('p', { class: 'when' }, ...when));
    if (failing) lines.push(trouble(source, mode, layer.failing()));
    else if (failed) lines.push(el('p', { class: 'when warn' }, tr('Cette heure ne s’est pas chargée.')));
    else lines.push(el('p', { class: 'when' }, [...when, layer.about(view.run, now)].join(' · ')));
    return lines;
  });
  setBusy(!playing && (wanted !== null || (!view && !failing)), layer.loading());
  setButton(playing, tr('Animer'));
  ui.button.disabled = !view;
  setSlider(layer.line.times(), wanted ?? view?.t, tr('Heure de la prévision'));
}

function colorImage({ size: [width, height], colors }, grid) {
  const canvas = el('canvas', { width, height });
  canvas.getContext('2d').putImageData(new ImageData(colors(grid, width, height), width, height), 0, 0);
  return canvas;
}

const radarLegend = () => el('dl', { class: 'legend' }, ...LEGEND.map(([name, colors, text]) => el('div', {}, el('dt', {}, tr(name)),
  el('dd', {}, ...colors.map((color) => el('i', { style: `background: ${color}` })), ` ${tr(text)}`))));

const levelLegend = ({ levels, hint }) => el('div', {}, el('ul', { class: 'levels' }, ...levels.filter(([, , color]) => color).map(([, words, color]) => el('li', {},
  el('i', { style: `background: rgb(${color})` }), tr(words)))), el('p', { class: 'when' }, hint()));

function scaleLegend({ scale, marks, hint }) {
  const top = scale.at(-1)[0];
  const stops = scale.map(([speed, color]) => `rgb(${color}) ${speed / top * 100}%`).join(', ');
  return el('div', { class: 'wind-legend' },
    el('div', { class: 'bar', style: `background: linear-gradient(to right, ${stops})` }),
    el('div', { class: 'ends' }, ...marks.map((speed) => el('span', {}, speed === top ? `${speed} km/h` : String(speed)))),
    el('p', { class: 'when' }, hint()));
}
