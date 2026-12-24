// Onglet Rivières : niveaux et caméras de la Ville de Baie-Saint-Paul.
import { OLD_LEVEL, overview, riverState } from './alert.js';
import { createChart, el, icon } from './chart.js';
import { ageText, number } from './format.js';

const REFRESH = 60_000;
const HOUR = 3600;
const DAY = 24 * HOUR;
const OLD_CHECK = 45 * 60; // trois lectures manquées
const FROZEN = HOUR; // une caméra en marche donne une nouvelle image toutes les 15 min
const STEADY = 0.02; // m : variation trop petite pour parler de hausse ou de baisse
const CACHE = 'rivieres-v1';
const $ = (id) => document.getElementById(id);
const metres = (v) => `${number(v, 2)} m`;
const seconds = () => Date.now() / 1000;
const clock = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayClock = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayLabel = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short' });

let active = false;
let wanted = false; // une carte visée par l'adresse reste à montrer
let data = null;
let brief = null; // dernière réponse reçue, complète ou courte : sert au bandeau d'alerte
let offline = false;
let drawn = '';
let ages = []; // textes qui dépendent de l'heure
let charts = new Map();

export function showRivers(visible) {
  if (visible === active) { if (visible) { wanted = true; reveal(); } return; }
  active = visible;
  if (!visible) return;
  wanted = true;
  if (!data) {
    try { data = JSON.parse(localStorage.getItem(CACHE)); } catch { localStorage.removeItem(CACHE); }
    if (data) render();
  }
  load();
}

async function load() {
  const full = active;
  try {
    const response = await fetch(full ? 'api/rivers' : 'api/rivers/brief');
    if (!response.ok) throw new Error(response.status);
    brief = await response.json();
    offline = false;
    if (full) {
      data = brief;
      localStorage.setItem(CACHE, JSON.stringify(data));
    }
  } catch {
    offline = true;
  }
  if (active) render(); else renderAlerts();
}

/** Montre la carte visée par « #rivieres/station », une seule fois. */
function reveal() {
  if (!wanted || !$('stations').children.length) return;
  wanted = false;
  document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

/** Bandeau visible sur tous les onglets. Heures absolues : le texte ne change qu'avec les mesures. */
function renderAlerts() {
  const stations = (brief ?? data)?.stations ?? [];
  const { alerts, unknown } = overview(stations, seconds());
  const nodes = alerts.map(({ station, state }) => {
    const last = state.tier === state.tiers;
    // La Ville marque son premier palier en vert ; dans une alerte, le vert rassurerait à tort.
    const color = state.threshold.color === 'green' ? 'yellow' : state.threshold.color || 'red';
    return el('a', { class: 'alert', href: `#rivieres/${station.id}`, style: `border-color: var(--${color})` },
      icon(last ? 'overflow' : 'alert'),
      el('span', {},
        el('strong', {}, `${stateText(station, state)}`),
        el('span', {}, titleOf(station)),
        el('span', {}, [metres(station.level), trendText(station), `mesuré à ${clock.format(station.ts * 1000)}`].filter(Boolean).join(' · ')),
        ...(state.tiers > 1 ? [el('span', { class: 'tier' }, `Palier ${state.tier} sur ${state.tiers}`)] : [])));
  });
  if (unknown.length || !stations.length) {
    const text = !stations.length || unknown.length === stations.length ? 'État des rivières inconnu : aucune mesure récente.'
      : unknown.length === 1 ? `État inconnu : ${titleOf(unknown[0])}` : `État inconnu pour ${unknown.length} stations sur ${stations.length}`;
    nodes.push(el('a', { class: 'alert unknown', href: unknown.length === 1 ? `#rivieres/${unknown[0].id}` : '#rivieres' }, icon('unknown'), el('span', {}, text)));
  }
  const box = $('river-alerts');
  const next = el('div', {}, ...nodes);
  if (box.innerHTML !== next.innerHTML) box.replaceChildren(...nodes); // inchangé : un lecteur d'écran ne relit rien
}

function render() {
  const content = JSON.stringify([data?.stations, data?.cameras]);
  if (data && content !== drawn) {
    drawn = content;
    ages = [];
    const open = new Set(charts.keys());
    charts = new Map();
    $('stations').replaceChildren(...data.stations.map((s) => stationCard(s, open.has(s.id))));
    $('cameras').replaceChildren(...data.cameras.map(cameraCard));
    $('cameras-title').hidden = false;
  }
  refreshAges();
  reveal();
}

function refreshAges() {
  renderAlerts();
  renderNotice();
  if (data?.stations.length) renderSummary();
  ages.forEach((update) => update());
}

/** Paragraphe dont le texte vieillit ; `read` rend [texte, avertissement]. */
function aging(read) {
  const node = el('p', { class: 'when' });
  const update = () => {
    const [text, warn] = read();
    node.textContent = text;
    node.classList.toggle('warn', warn);
  };
  update();
  ages.push(update);
  return node;
}

function renderNotice() {
  const messages = data?.simulated ? ['Données simulées. '] : [];
  if (offline) messages.push(data ? 'Serveur injoignable. Dernières données connues.' : 'Serveur injoignable.');
  else if (data) {
    const { ok, failing } = data.levels;
    if (ok === null) messages.push(failing ? 'Niveaux illisibles sur le site de la Ville pour le moment.' : 'Première lecture des niveaux en cours. Elle prend environ une minute.');
    else if (failing || seconds() - ok > OLD_CHECK) messages.push(`Niveaux illisibles sur le site de la Ville pour le moment. Dernière lecture réussie il y a ${ageText(seconds() - ok)}.`);
  }
  const notice = $('rivers-notice');
  notice.hidden = !messages.length;
  if (notice.textContent !== messages.join('')) notice.replaceChildren(...messages);
}

function renderSummary() {
  const { stations } = data;
  const { alerts, unknown, below } = overview(stations, seconds());
  const title = alerts.length ? `Seuil atteint à ${alerts.length} station${alerts.length > 1 ? 's' : ''}`
    : !below ? 'État des rivières inconnu'
      : below === stations.length ? 'Aucun seuil atteint' : `Aucun seuil atteint à ${below} station${below > 1 ? 's' : ''} sur ${stations.length}`;
  const details = [`${stations.length} stations, selon les dernières mesures de la Ville.`];
  if (unknown.length) details.push(`État inconnu pour ${unknown.length} : mesure absente ou vieille de plus de 3 h.`);
  $('rivers-summary').replaceChildren(el('h1', {}, title), el('p', {}, details.join(' ')));
}

const lower = (label) => label.charAt(0).toLowerCase() + label.slice(1);
const plain = (name) => name.toLowerCase().replace(/[^\p{L}]+/gu, ' ');

/** Le titre de la Ville omet parfois le cours d'eau. */
const titleOf = ({ title, river }) => (!river || plain(title).includes(plain(river)) ? title : `${river} – ${title.charAt(0).toLowerCase()}${title.slice(1)}`);

function stationCard(station, open) {
  const level = station.level;
  const details = el('details', {}, el('summary', {}, 'Graphiques et seuils'));
  details.addEventListener('toggle', () => {
    if (!details.open) { charts.delete(station.id); return; }
    if (details.children.length === 1) details.append(...fullView(station));
    charts.set(station.id, details.charts ??= []);
    details.charts.forEach((chart) => chart.draw());
  });
  details.open = open;
  return el('section', { class: 'station', id: `rivieres/${station.id}` },
    el('h2', {}, titleOf(station)),
    el('p', { class: 'place' }, station.place),
    el('div', { class: 'now' },
      el('p', { class: 'level' }, level === null ? '–' : metres(level)),
      el('p', { class: 'trend' }, trendText(station))),
    ...(level === null ? [] : [gauge(station), stateLine(station)]),
    aging(() => measureText(station)),
    ...spark(station),
    details);

  function fullView() {
    const now = data.now;
    const marks = station.thresholds.filter((t) => t.alert);
    const series = [{ key: 'level', label: 'Niveau', color: 'blue' }];
    const make = (spec, view) => {
      const chart = createChart({ icon: 'river', unit: 'm', decimals: 2, minSpan: 0.2, marks, series, ...spec }, view, (t) => chart.show(t));
      return chart;
    };
    const recent = station.readings.map(({ t, level: v }) => ({ t, end: t, level: v, label: dayClock.format(t * 1000) }));
    const daily = station.daily.map(({ day, level: v }) => {
      const [y, m, d] = day.split('-').map(Number);
      const start = new Date(y, m - 1, d);
      return { t: start / 1000, end: new Date(y, m - 1, d + 1) / 1000, level: v, label: dayLabel.format(start) };
    });
    details.charts = [
      ...(recent.length > 1 ? [make({ title: 'Mesures, 7 jours', rows: recent }, { from: now - 7 * DAY, to: now, step: 6 * HOUR, hours: 168 })] : []),
      make({ title: 'Par jour, 30 jours', rows: daily }, { from: now - 30 * DAY, to: now, step: DAY, hours: 720 }),
    ];
    const notes = [...station.notes, 'Graphique par jour : une valeur par jour, publiée par la Ville.'];
    return [
      ...details.charts.map((chart) => chart.card),
      el('dl', { class: 'thresholds' }, ...station.thresholds.map((t) => el('div', {},
        el('i', { style: `background: var(--${t.alert && t.color ? t.color : 'axis'})` }), el('dt', {}, t.label), el('dd', {}, metres(t.value))))),
      ...notes.map((note) => el('p', { class: 'notes' }, note)),
    ];
  }
}

function measureText(station) {
  if (station.level === null) return ['Aucune mesure valide.', true];
  if (station.ts === null) return ['Heure de la mesure inconnue.', true];
  const age = seconds() - station.ts;
  const old = age > OLD_LEVEL;
  const when = age < 20 * HOUR ? `à ${clock.format(station.ts * 1000)}` : `le ${dayClock.format(station.ts * 1000)}`;
  return [`${old ? 'Mesure ancienne : prise' : 'Mesuré'} ${when}, il y a ${ageText(age)}`, old];
}

/** Compare la dernière mesure à celle d'environ 3 h plus tôt. */
function trendText({ before, ts, level }) {
  if (level === null || ts === null) return '';
  if (!before) return 'Tendance à venir';
  const change = level - before.level;
  const span = ageText(ts - before.t);
  if (Math.abs(change) < STEADY) return `→ Stable depuis ${span}`;
  return `${change > 0 ? '↗ +' : '↘ −'}${metres(Math.abs(change))} en ${span}`;
}

function stateText(station, state) {
  if (state.kind === 'unknown') return 'État inconnu';
  if (state.kind === 'none') return 'Aucun seuil officiel publié pour cette station';
  if (state.kind === 'below') return `${metres(state.next.value - station.level)} sous le ${lower(state.next.label)}`;
  const { label, value } = state.threshold;
  // Le palier est gardé jusqu'à 5 cm sous le seuil : on dit alors où en est vraiment le niveau.
  return station.level >= value ? `${label} atteint` : `${label} : niveau redescendu à ${metres(value - station.level)} sous le seuil`;
}

function stateLine(station) {
  const node = el('p', { class: 'state' });
  const update = () => {
    const state = riverState(station, seconds());
    node.replaceChildren(...(state.kind === 'alert' ? [icon(state.tier === state.tiers ? 'overflow' : 'alert')] : []), stateText(station, state));
    node.closest('.station')?.classList.toggle('stale', state.kind === 'unknown');
  };
  update();
  ages.push(update);
  return node;
}

function gauge({ level, min, max, thresholds }) {
  if (min === null || max === null || max <= min) return '';
  const alerts = thresholds.filter((t) => t.alert && t.value > min && t.value < max);
  const edges = [min, ...alerts.map((t) => t.value), max];
  const position = Math.max(0, Math.min(1, (level - min) / (max - min))) * 100;
  return el('div', { class: 'gauge', 'aria-hidden': 'true' },
    ...edges.slice(1).map((edge, i) => el('i', {
      style: `flex: ${edge - edges[i]} 1 0; background: var(--${alerts[i - 1]?.color || 'axis'})`,
    })),
    el('b', { style: `left: ${position}%` }));
}

/** Petite courbe des 30 derniers jours ; un jour sans valeur la coupe. */
function spark({ daily }) {
  if (daily.length < 2) return [];
  const day = (text) => Date.parse(text) / 86400e3;
  const values = daily.map((p) => p.level);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const span = Math.max(high - low, 0.2);
  const last = day(daily.at(-1).day);
  const d = daily.map((p, i) => {
    const joined = i && day(p.day) - day(daily[i - 1].day) === 1;
    return `${joined ? 'L' : 'M'}${(300 - (last - day(p.day)) * 10).toFixed(1)} ${(38 - ((p.level - (low + high - span) / 2) / span) * 32).toFixed(1)}`;
  }).join('');
  return [
    el('svg', { class: 'spark', viewBox: '0 0 300 44', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, el('path', { class: 'line', d })),
    el('p', { class: 'when' }, `${daily.length > 29 ? '30 jours' : `${daily.length} jours mesurés`} : de ${number(low, 2)} à ${metres(high)}`),
  ];
}

function cameraCard(camera) {
  const url = `api/rivers/camera/${camera.id}?v=${camera.since}`;
  const image = camera.since === null ? [] : [el('a', { href: url, target: '_blank', rel: 'noopener', 'aria-label': `${camera.name}, agrandir l'image` },
    el('img', { src: url, loading: 'lazy', alt: `Caméra : ${camera.name}` }))];
  return el('figure', {}, ...image, el('figcaption', {}, el('strong', {}, camera.name), aging(() => cameraText(camera))));
}

function cameraText({ since, renewed, failing }) {
  if (since === null) return [failing ? 'Caméra injoignable.' : 'Première image en cours de lecture.', failing];
  const age = seconds() - since;
  // Avant la première image différente, on ne sait pas depuis quand la caméra montre celle-ci.
  const text = age > FROZEN ? `Image inchangée depuis ${renewed ? '' : 'au moins '}${ageText(age)}`
    : renewed ? `Nouvelle image reçue à ${clock.format(since * 1000)}, il y a ${ageText(age)}`
      : "L'heure de la prise de vue est inscrite sur l'image";
  if (failing) return [`Caméra injoignable. ${text}.`, true];
  return age > FROZEN ? [`${text}. La caméra semble figée : vérifie l'heure inscrite sur l'image.`, true] : [text, false];
}

load(); // le bandeau d'alerte vaut aussi pour l'onglet météo
new ResizeObserver(() => charts.forEach((list) => list.forEach((chart) => chart.draw()))).observe($('stations'));
setInterval(() => { if (!document.hidden) load(); }, REFRESH);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
