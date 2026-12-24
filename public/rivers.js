// Onglet Rivières : niveaux et caméras de la Ville de Baie-Saint-Paul.
import { OLD_LEVEL, WATCH_LIFE, overview, riverState, titleOf, watching } from './alert.js';
import { parseRivers } from './api.js';
import { createView, onTick, paint, replace, trouble, waiting } from './block.js';
import { createChart, el, icon } from './chart.js';
import { ageText, number } from './format.js';
import { createSource, get } from './source.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const UNVERIFIED = 5 * 60; // s sans réponse du serveur
const PAGE = 'https://www.baiesaintpaul.com/securite/surveillance-hydrometeo/stations-hydrometriques-et-cameras';
const FROZEN = HOUR; // une caméra en marche donne une nouvelle image toutes les 15 min
const STEADY = 0.02; // m : variation trop petite pour parler de hausse ou de baisse
const $ = (id) => document.getElementById(id);
const metres = (v) => `${number(v, 2)} m`;
const seconds = () => Date.now() / 1000;
const clock = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayClock = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayLabel = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short' });

const stamp = (view) => view.now;
const full = createSource({ key: 'rivieres-v2', load: get('api/rivers', parseRivers), every: 60, stamp });
// Version courte pour le bandeau d'alerte, visible sur tous les onglets.
const brief = createSource({ load: get('api/rivers/brief', parseRivers), every: 60, stamp });

let active = false;
let wanted = false; // une carte visée par l'adresse reste à montrer
let slow = false; // la première réponse tarde
let drawn = '';
let drawnData = null;
let ages = []; // textes qui dépendent de l'heure
let charts = new Map();
let updatePush = null;

/** La plus récente des deux lectures. */
const newest = () => ((full.state.at ?? 0) > (brief.state.at ?? 0) ? full : brief).state;
/** Pas de réponse récente du serveur : l'app ne peut rien affirmer. */
const unverified = () => { const { at } = newest(); return at === null || seconds() - at > UNVERIFIED; };
const failing = () => full.state.failing || brief.state.failing;

const view = createView([full], render);
export function show(visible) {
  if (visible) wanted = true;
  if (visible === active) { if (visible) reveal(); return; }
  active = visible;
  brief.setActive(!visible); // une seule des deux lectures à la fois
  view(visible);
  if (!visible || updatePush) return;
  import('./push.js').then(({ createPushCard }) => { updatePush = createPushCard($('push')); refreshPush(); })
    .catch((error) => console.warn('Bloc push :', error));
}

const refreshPush = () => updatePush?.(unverified() ? null : watching(newest().data, seconds()));

/** Montre la carte visée par « #rivieres/station », une seule fois. */
function reveal() {
  if (!wanted || !$('stations').children.length) return;
  wanted = false;
  document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

/** Bandeau visible sur tous les onglets. Heures absolues pour les alertes : le texte ne change qu'avec les mesures. */
function renderAlerts() {
  const { data, at } = newest();
  const stations = data?.stations ?? [];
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
  const doubt = (text, href = '#rivieres') => nodes.push(el('a', { class: 'alert unknown', href }, icon('unknown'), el('span', {}, text)));
  // L'absence d'alerte ne rassure que si l'état a vraiment pu être vérifié.
  if (unverified()) {
    if (failing()) doubt(`Impossible de vérifier l’état des rivières.${at === null ? '' : ` Dernière vérification il y a ${ageText(seconds() - at)}.`}`);
    else if (slow) doubt('Vérification de l’état des rivières…');
  } else if (!stations.length || unknown.length === stations.length) doubt('État des rivières inconnu : aucune mesure récente.');
  else if (unknown.length === 1) doubt(`État inconnu : ${titleOf(unknown[0])}`, `#rivieres/${unknown[0].id}`);
  else if (unknown.length) doubt(`Rivières : état inconnu pour ${unknown.length} stations sur ${stations.length}`);
  else if (!watching(data, seconds())) doubt('Surveillance des rivières interrompue : niveaux illisibles sur le site de la Ville.');
  return nodes;
}

function render() {
  const { data } = full.state;
  const content = data === drawnData ? drawn : JSON.stringify([data?.stations, data?.cameras]);
  drawnData = data;
  if (data && content !== drawn) {
    drawn = content;
    ages = [];
    const open = new Set(charts.keys());
    charts = new Map();
    replace($('stations'), data.stations.map((station) => safe(titleOf(station), () => stationCard(station, open.has(station.id)))));
    charts.forEach((list) => list.forEach((chart) => chart.draw()));
    replace($('cameras'), data.cameras.map((camera) => safe(camera.name, () => cameraCard(camera))));
    $('cameras-title').hidden = !data.cameras.length;
  }
  paint($('rivers-notice'), notice);
  paint($('rivers-summary'), summary);
  ages.forEach((update) => { try { update(); } catch (error) { console.warn('Affichage :', error); } });
  refreshPush();
  reveal();
}

/** Une carte imprévue n'abîme pas les autres. */
function safe(title, draw) {
  try {
    return draw();
  } catch (error) {
    console.warn('Affichage :', error);
    return el('section', { class: 'station' }, el('h2', {}, title ?? 'Station'), el('p', { class: 'when warn' }, 'Cette carte ne peut pas être affichée pour le moment.'));
  }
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

function notice() {
  const { data, failing: down } = full.state;
  const nodes = data?.simulated ? [el('p', {}, 'Données simulées.')] : [];
  if (down) nodes.push(trouble(full, 'rivieres', data ? 'Serveur injoignable. Dernières données connues.' : 'Rivières indisponibles pour le moment.'));
  else if (data) {
    const { ok, failing: unreadable } = data.levels;
    const age = seconds() - ok;
    if (ok === null && !unreadable) nodes.push(el('p', {}, 'Première lecture des niveaux en cours. Elle prend environ une minute.'));
    else if (ok === null || unreadable || age > WATCH_LIFE) {
      // Le serveur réessaie seul, à son rythme : un bouton ne changerait rien.
      nodes.push(el('p', { class: 'when warn' }, `Niveaux illisibles sur le site de la Ville pour le moment.${ok === null ? '' : ` Dernière lecture réussie il y a ${ageText(age)}.`}`),
        el('p', { class: 'when' }, 'Nouvel essai toutes les 15 minutes. ', el('a', { href: PAGE, rel: 'noopener' }, 'Voir la page de la Ville')));
    }
  }
  return nodes.length ? [el('div', { class: 'notice' }, ...nodes)] : [];
}

function summary() {
  const { data, failing: down } = full.state;
  if (!data) return down ? [el('h1', {}, 'État des rivières inconnu')] : [waiting('Lecture des rivières…', 420)];
  const { stations } = data;
  const { alerts, unknown, below } = overview(stations, seconds());
  const sure = !unverified() && watching(data, seconds());
  const title = alerts.length ? `Seuil atteint à ${alerts.length} station${alerts.length > 1 ? 's' : ''}`
    : !below ? 'État des rivières inconnu'
      : !sure ? 'État des rivières non vérifié'
        : below === stations.length ? 'Aucun seuil atteint' : `Aucun seuil atteint à ${below} station${below > 1 ? 's' : ''} sur ${stations.length}`;
  if (!stations.length) return [el('h1', {}, title), el('p', {}, 'Aucun niveau reçu de la Ville.')];
  const details = [`${stations.length} stations, selon les dernières mesures de la Ville.`];
  if (unknown.length) details.push(`État inconnu pour ${unknown.length} : mesure absente ou vieille de plus de 3 h.`);
  return [el('h1', {}, title), el('p', {}, details.join(' '))];
}

const lower = (label) => label.charAt(0).toLowerCase() + label.slice(1);

function stationCard(station, open) {
  const level = station.level;
  const details = el('details', { 'data-keep': `details ${station.id}` }, el('summary', {}, 'Graphiques et seuils'));
  const fill = () => {
    if (details.children.length === 1) details.append(...fullView());
    charts.set(station.id, details.charts);
  };
  details.addEventListener('toggle', () => {
    if (!details.open) { charts.delete(station.id); return; }
    fill();
    details.charts.forEach((chart) => chart.draw());
  });
  details.open = open;
  if (open) fill(); // tout de suite : la page ne saute pas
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
    const now = full.state.data.now ?? seconds();
    const marks = station.thresholds.filter((t) => t.alert);
    const series = [{ key: 'level', label: 'Niveau', color: 'blue' }];
    const make = (spec, view) => {
      const chart = createChart({ id: `${station.id} ${spec.title}`, icon: 'river', unit: 'm', decimals: 2, minSpan: 0.2, marks, series, ...spec }, view, (t) => chart.show(t));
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
  const caption = el('figcaption', {}, el('strong', {}, camera.name), aging(() => cameraText(camera)));
  if (!Number.isFinite(camera.since)) return el('figure', {}, caption);
  const url = `api/rivers/camera/${camera.id}?v=${camera.since}`;
  const holder = el('div', { class: 'picture' });
  let failures = 0;
  let next = 0;
  const load = () => {
    next = Infinity;
    const image = el('img', { src: url, loading: 'lazy', alt: `Caméra : ${camera.name}` });
    image.addEventListener('error', () => {
      failures += 1;
      next = seconds() + Math.min(300, 30 * 2 ** (failures - 1)) * (0.8 + 0.4 * Math.random());
      const button = el('button', { type: 'button', class: 'retry', 'data-keep': `image ${camera.id}` }, 'Réessayer');
      button.addEventListener('click', load);
      replace(holder, [el('p', { class: 'when warn' }, 'Image indisponible pour le moment.'), button]);
    });
    replace(holder, [el('a', { href: url, target: '_blank', rel: 'noopener', 'data-keep': `image ${camera.id}`, 'aria-label': `${camera.name}, agrandir l'image` }, image)]);
  };
  load();
  ages.push(() => { if (navigator.onLine && seconds() >= next) load(); });
  return el('figure', {}, holder, caption);
}

function cameraText({ since, renewed, failing }) {
  if (!Number.isFinite(since)) return [failing ? 'Caméra injoignable.' : 'Première image en cours de lecture.', failing];
  const age = seconds() - since;
  // Avant la première image différente, on ne sait pas depuis quand la caméra montre celle-ci.
  const text = age > FROZEN ? `Image inchangée depuis ${renewed ? '' : 'au moins '}${ageText(age)}`
    : renewed ? `Nouvelle image reçue à ${clock.format(since * 1000)}, il y a ${ageText(age)}`
      : "L'heure de la prise de vue est inscrite sur l'image";
  if (failing) return [`Caméra injoignable. ${text}.`, true];
  return age > FROZEN ? [`${text}. La caméra semble figée : vérifie l'heure inscrite sur l'image.`, true] : [text, false];
}

const renderBanner = () => { paint($('river-alerts'), renderAlerts); if (active) refreshPush(); };
brief.subscribe(renderBanner);
full.subscribe(renderBanner);
onTick(renderBanner);
setTimeout(() => { slow = true; renderBanner(); }, 3000);
brief.setActive(true); // le bandeau d'alerte vaut pour tous les onglets
renderBanner();
new ResizeObserver(() => charts.forEach((list) => list.forEach((chart) => chart.draw()))).observe($('stations'));
