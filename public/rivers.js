// Onglet Rivières : niveaux et caméras de la Ville de Baie-Saint-Paul.
import { OLD_LEVEL, WATCH_LIFE, overview, riverState, titleOf, watching } from './alert.js';
import { parseRivers } from './api.js';
import { createView, onTick, paint, replace, trouble, waiting, warmer } from './block.js';
import { createChart, el, icon } from './chart.js';
import { ageText, atTime, dayClock, dayLabel, number } from './format.js';
import { lang, tr } from './lang.js';
import { openPhoto } from './photo.js';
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
/** Texte de la Ville resté en français dans une page traduite. */
const cityText = lang === 'fr' ? {} : { lang: 'fr' };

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
export const warm = warmer(full);
export const { first } = brief; // le bandeau d'alerte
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
  const nodes = alerts.map(({ station, state }) => el('a', { class: 'band over', href: `#rivieres/${station.id}` },
    el('strong', {}, titleOf(station)),
    el('span', {}, stateText(station, state)),
    el('span', { class: 'tier' }, [metres(station.level), trendText(station), tr('mesuré {when}', { when: atTime(station.ts) }),
      state.tiers > 1 && tr('palier {n} sur {total}', { n: state.tier, total: state.tiers })].filter(Boolean).join(' · '))));
  const doubt = (text, href = '#rivieres') => nodes.push(el('a', { class: 'doubt', href }, icon('unknown'), el('span', {}, text)));
  // L'absence d'alerte ne rassure que si l'état a vraiment pu être vérifié.
  if (unverified()) {
    if (failing()) doubt(`${tr('Impossible de vérifier l’état des rivières.')}${at === null ? '' : tr(' Dernière vérification il y a {age}.', { age: ageText(seconds() - at) })}`);
    else if (slow) doubt(tr('Vérification de l’état des rivières…'));
  } else if (!stations.length || unknown.length === stations.length) doubt(tr('État des rivières inconnu : aucune mesure récente.'));
  else if (unknown.length === 1) doubt(tr('État inconnu : {name}', { name: titleOf(unknown[0]) }), `#rivieres/${unknown[0].id}`);
  else if (unknown.length) doubt(tr('Rivières : état inconnu pour {n} stations sur {total}', { n: unknown.length, total: stations.length }));
  else if (!watching(data, seconds())) doubt(tr('Surveillance des rivières interrompue : niveaux illisibles sur le site de la Ville.'));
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
    return el('section', { class: 'station' }, el('h2', {}, title ?? tr('Station')), el('p', { class: 'when warn' }, tr('Cette carte ne peut pas être affichée pour le moment.')));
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
  const nodes = data?.simulated ? [el('p', {}, tr('Données simulées.'))] : [];
  if (down) nodes.push(trouble(full, 'rivieres', tr(data ? 'Serveur injoignable. Dernières données connues.' : 'Rivières indisponibles pour le moment.')));
  else if (data) {
    const { ok, failing: unreadable } = data.levels;
    const age = seconds() - ok;
    if (ok === null && !unreadable) nodes.push(el('p', {}, tr('Première lecture des niveaux en cours. Elle prend environ une minute.')));
    else if (ok === null || unreadable || age > WATCH_LIFE) {
      // Le serveur réessaie seul, à son rythme : un bouton ne changerait rien.
      nodes.push(el('p', { class: 'blind' }, tr('L’app ne reçoit pas les niveaux de la Ville en ce moment.')),
        el('p', {}, tr('Elle ne peut envoyer aucune alerte. Consulte la page de la Ville et ses avis officiels. En cas d’urgence, compose le 911.')),
        el('a', { class: 'go', href: PAGE, rel: 'noopener' }, tr('Voir les niveaux sur le site de la Ville')),
        el('p', { class: 'when' }, `${tr('Nouvel essai toutes les 15 minutes.')}${ok === null ? '' : tr(' Dernière lecture réussie il y a {age}.', { age: ageText(age) })}`));
    }
  }
  return nodes.length ? [el('div', { class: 'notice' }, ...nodes)] : [];
}

function summary() {
  const { data, failing: down } = full.state;
  if (!data) return down ? [el('h1', { class: 'lead' }, tr('État des rivières inconnu'))] : [waiting(tr('Lecture des rivières…'), 420)];
  const { stations } = data;
  const { alerts, unknown, out, below } = overview(stations, seconds());
  const sure = !unverified() && watching(data, seconds());
  const title = alerts.length ? tr(alerts.length > 1 ? 'Seuil atteint à {n} stations' : 'Seuil atteint à {n} station', { n: alerts.length })
    : !below ? tr('État des rivières inconnu')
      : !sure ? tr('État des rivières non vérifié')
        : below === stations.length ? tr('Aucun seuil atteint')
          : tr(below > 1 ? 'Aucun seuil atteint à {n} stations sur {total}' : 'Aucun seuil atteint à {n} station sur {total}', { n: below, total: stations.length });
  if (!stations.length) return [el('h1', { class: 'lead' }, title), el('p', {}, tr('Aucun niveau reçu de la Ville.'))];
  const details = [tr('{n} stations, selon les dernières mesures de la Ville.', { n: stations.length })];
  if (unknown.length) details.push(tr('État inconnu pour {n} : mesure absente, douteuse ou vieille de plus de 3 h.', { n: unknown.length }));
  if (out) details.push(tr('Stations hors service : {n}.', { n: out }));
  details.push(tr('Échelle publiée par la Ville : le trait marque le niveau, chaque couleur commence à un seuil.'));
  return [el('h1', { class: 'lead' }, title), el('p', {}, details.join(' '))];
}

const lower = (label) => label.charAt(0).toLowerCase() + label.slice(1);

function stationCard(station, open) {
  const level = station.level;
  const details = el('details', { 'data-keep': `details ${station.id}` }, el('summary', {}, tr('Graphiques')));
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
    el('div', { class: 'row' }, el('h2', {}, titleOf(station)), el('p', { class: 'level' }, level === null ? '–' : metres(level))),
    ...(level === null ? [] : [...gauge(station), stateLine(station)]),
    ...(trendText(station) ? [el('p', { class: 'when' }, trendText(station))] : []),
    aging(() => measureText(station)),
    ...(station.doubtful ? [el('p', { class: 'when warn' }, doubtText(station))] : []),
    ...(station.thresholds.length ? [thresholdList(station)] : []),
    details);

  function fullView() {
    const now = full.state.data.now ?? seconds();
    const passed = (t) => t.alert && level !== null && level >= t.value;
    const marks = station.thresholds.filter((t) => t.alert).map((t) => ({ value: t.value, color: passed(t) ? 'danger' : 'soft' }));
    const series = [{ key: 'level', label: tr('Niveau'), color: 'water' }];
    const make = (spec, view) => {
      const chart = createChart({ id: `${station.id} ${spec.title}`, unit: 'm', decimals: 2, minSpan: 0.2, marks, series, ...spec }, view, (t) => chart.show(t));
      return chart;
    };
    const recent = station.readings.map(({ t, level: v }) => ({ t, end: t, level: v, label: dayClock(t) }));
    const daily = station.daily.map(({ day, level: v }) => {
      const [y, m, d] = day.split('-').map(Number);
      const start = new Date(y, m - 1, d);
      return { t: start / 1000, end: new Date(y, m - 1, d + 1) / 1000, level: v, label: dayLabel(start / 1000) };
    });
    details.charts = [
      ...(recent.length > 1 ? [make({ title: tr('Mesures, 7 jours'), rows: recent }, { from: now - 7 * DAY, to: now, step: 6 * HOUR, hours: 168 })] : []),
      make({ title: tr('Par jour, 30 jours'), rows: daily }, { from: now - 30 * DAY, to: now, step: DAY, hours: 720 }),
    ];
    const notes = [...station.notes, tr('Graphique par jour : une valeur par jour, publiée par la Ville.')];
    return [
      el('p', { class: 'place', ...cityText }, station.place),
      ...details.charts.map((chart) => chart.card),
      ...notes.map((note) => el('p', { class: 'notes', ...(tr(note) === note ? cityText : {}) }, tr(note))),
    ];
  }
}

function measureText(station) {
  if (station.out) return [tr('Station hors service : la sonde a été retirée. Aucune alerte de débordement n’est possible ici.'), true];
  if (station.level === null) return [tr('Aucune mesure valide.'), true];
  if (station.ts === null) return [tr('Heure de la mesure inconnue.'), true];
  const age = seconds() - station.ts;
  const old = age > OLD_LEVEL;
  const when = age < 20 * HOUR ? atTime(station.ts) : tr('le {time}', { time: dayClock(station.ts) });
  return [tr(old ? 'Mesure ancienne : prise {when}, il y a {age}' : 'Mesuré {when}, il y a {age}', { when, age: ageText(age) }), old];
}

/** Compare la dernière mesure à celle d'environ 3 h plus tôt. */
function trendText({ before, ts, level, doubtful }) {
  if (level === null || ts === null || doubtful) return '';
  if (!before) return tr('Tendance à venir');
  const change = level - before.level;
  const span = ageText(ts - before.t);
  if (Math.abs(change) < STEADY) return tr('→ Stable depuis {span}', { span });
  return tr('{change} en {span}', { change: `${change > 0 ? '↗ +' : '↘ −'}${metres(Math.abs(change))}`, span });
}

/** Sonde en panne : la marée prédite montre l'erreur. */
function doubtText({ tide }) {
  const reason = tr('La sonde semble en panne : elle ne suit pas la marée.');
  return tide === null ? reason : `${reason} ${tr('Marée prédite à cette heure : {v}.', { v: metres(tide) })}`;
}

function stateText(station, state) {
  if (station.doubtful) return tr('Mesure douteuse');
  if (state.kind === 'unknown') return tr('État inconnu');
  if (state.kind === 'none') return tr('Aucun seuil officiel publié pour cette station');
  if (state.kind === 'below') return tr('{gap} sous le {label}', { gap: metres(state.next.value - station.level), label: lower(tr(state.next.label)) });
  const { value } = state.threshold;
  const label = tr(state.threshold.label);
  // Le palier est gardé jusqu'à 5 cm sous le seuil : on dit alors où en est vraiment le niveau.
  return station.level >= value ? tr('{label} atteint', { label })
    : tr('{label} : niveau redescendu à {gap} sous le seuil', { label, gap: metres(value - station.level) });
}

function stateLine(station) {
  const node = el('p', { class: 'state' });
  const update = () => {
    const state = riverState(station, seconds());
    node.replaceChildren(stateText(station, state));
    node.closest('.station')?.classList.toggle('stale', state.kind === 'unknown');
    node.closest('.station')?.classList.toggle('over', state.kind === 'alert');
  };
  update();
  ages.push(update);
  return node;
}

/** Couleur d'un seuil d'alerte. Un repère de marée n'en a pas. */
const tint = (t) => (t.alert && t.color ? `var(--tier-${t.color})` : 'var(--tier-none)');

/** Tous les seuils de la station. Une mesure trop ancienne ne permet pas de dire qu'un seuil est dépassé. */
function thresholdList(station) {
  const list = el('dl', { class: 'thresholds' });
  const update = () => {
    const known = riverState(station, seconds()).kind !== 'unknown';
    list.replaceChildren(...station.thresholds.map((t) => {
      const passed = known && t.alert && station.level >= t.value;
      return el('div', passed ? { class: 'passed' } : {},
        el('dt', {}, el('i', { style: `background: ${tint(t)}`, 'aria-hidden': 'true' }), `${tr(t.label)}${passed ? tr(', dépassé') : ''}`),
        el('dd', {}, metres(t.value)));
    }));
  };
  update();
  ages.push(update);
  return list;
}

/**
 * Échelle que la Ville publie pour la station. Chaque couleur commence à un seuil ; le trait marque le niveau.
 * Hors de cette échelle, le trait reste au bout, et un texte le dit.
 */
function gauge({ level, min, max, thresholds }) {
  if (min === null || max === null || max <= min) return [];
  const outside = level < min ? tr('Sous l’échelle') : level > max ? tr('Au-dessus de l’échelle') : '';
  const zones = thresholds.filter((t) => t.alert && t.value < max).sort((a, b) => a.value - b.value);
  const percent = (value) => `${(((value - min) / (max - min)) * 100).toFixed(1)}%`;
  return [
    el('div', { class: 'gauge', 'aria-hidden': 'true' }, ...zones.map((t) => el('i', { style: `left: ${percent(Math.max(min, t.value))}; background: ${tint(t)}` })),
      el('u', { style: `left: ${percent(Math.min(max, Math.max(min, level)))}` })),
    el('div', { class: 'ends', 'aria-hidden': 'true' }, el('span', {}, metres(min)), el('span', {}, outside), el('span', {}, metres(max))),
  ];
}

function cameraCard(camera) {
  const caption = el('figcaption', {}, el('strong', {}, tr(camera.name)), aging(() => cameraText(camera)));
  if (!Number.isFinite(camera.since)) return el('figure', {}, caption);
  const url = `api/rivers/camera/${camera.id}?v=${camera.since}`;
  const holder = el('div', { class: 'picture' });
  let failures = 0;
  let next = 0;
  const load = () => {
    next = Infinity;
    const image = el('img', { src: url, loading: 'lazy', alt: tr('Caméra : {name}', { name: tr(camera.name) }) });
    image.addEventListener('error', () => {
      failures += 1;
      next = seconds() + Math.min(300, 30 * 2 ** (failures - 1)) * (0.8 + 0.4 * Math.random());
      const button = el('button', { type: 'button', class: 'retry', 'data-keep': `image ${camera.id}` }, tr('Réessayer'));
      button.addEventListener('click', load);
      replace(holder, [el('p', { class: 'when warn' }, tr('Image indisponible pour le moment.')), button]);
    });
    const link = el('a', { href: url, target: '_blank', rel: 'noopener', 'data-keep': `image ${camera.id}`, 'aria-label': tr('{name}, agrandir l’image', { name: tr(camera.name) }) }, image);
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || !window.HTMLDialogElement) return; // le lien ordinaire sert
      event.preventDefault();
      openPhoto({ url, title: tr(camera.name), since: camera.since, opener: () => document.querySelector(`#cameras [data-keep="image ${camera.id}"]`) });
    });
    replace(holder, [link]);
  };
  load();
  ages.push(() => { if (navigator.onLine && seconds() >= next) load(); });
  return el('figure', {}, holder, caption);
}

function cameraText({ since, renewed, failing }) {
  if (!Number.isFinite(since)) return [tr(failing ? 'Caméra injoignable.' : 'Première image en cours de lecture.'), failing];
  const age = seconds() - since;
  // Avant la première image différente, on ne sait pas depuis quand la caméra montre celle-ci.
  const text = age > FROZEN ? tr(renewed ? 'Image inchangée depuis {age}' : 'Image inchangée depuis au moins {age}', { age: ageText(age) })
    : renewed ? tr('Nouvelle image reçue {when}, il y a {age}', { when: atTime(since), age: ageText(age) })
      : tr('L’heure de la prise de vue est inscrite sur l’image');
  if (failing) return [`${tr('Caméra injoignable.')} ${text}.`, true];
  return age > FROZEN ? [tr('{text}. La caméra semble figée : vérifie l’heure inscrite sur l’image.', { text }), true] : [text, false];
}

const renderBanner = () => { paint($('river-alerts'), renderAlerts); if (active) refreshPush(); };
brief.subscribe(renderBanner);
full.subscribe(renderBanner);
onTick(renderBanner);
setTimeout(() => { slow = true; renderBanner(); }, 3000);
brief.setActive(true); // le bandeau d'alerte vaut pour tous les onglets
renderBanner();
new ResizeObserver(() => charts.forEach((list) => list.forEach((chart) => chart.draw()))).observe($('stations'));
