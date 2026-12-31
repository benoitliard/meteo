// Carte : le radar d'Environnement Canada (la dernière heure et la prochaine, extrapolée), le vent, la température et les nuages prévus (48 h), la neige à venir, la fumée et les feux, le courant, les vagues, l'eau et les glaces du fleuve, la neige au sol, l'essence, le ski ou l'état des routes.
import { CLOUDS, CLOUD_LEVELS, SMOKE, TEMPERATURE, airAt, airColors } from './airmap.js';
import { DARK_GRID, DARK_LEVELS, darkAt, darkColors, levelOf as darkness } from './dark.js';
import { DEPTH_GRID, DEPTH_LEVELS, DEPTH_YEAR, depthAt, depthColors, roundDepth } from './depth.js';
import { AURORA, DARK, auroraAt, auroraColors, sunAltitude } from './aurora.js';
import { BIRDS, BIRD_BOX, BIRD_SCALE, bestMonths, birdColors, birdOf, daysOf, oneIn, periodOf, seasonOf, shareAt } from './birds.js';
import { createView, paint, trouble, warmer } from './block.js';
import { el, icon } from './chart.js';
import { ICE, SNOW, coverAt, coverColors, levelOf } from './cover.js';
import { POINT } from './current.js';
import { NEXT_TIMES_URL, TIMES_URL, nextUrl, parseNext, parseTimes, radarUrl } from './ec.js';
import { energyFeatures, parseEnergy } from './energy.js';
import { energyList, energySummary, openEnergy, priceText } from './energypanel.js';
import { FIRES_URL, OLDEST_URL, SMOKE_LEVELS, bansAt, fireFeatures, nearestFire, parseBanView, parseFires } from './fires.js';
import { FLOW_BOX, FLOW_SCALE, flowAt, flowColors, towardOf } from './flow.js';
import { ageText, atTime, dayLabel, directionName, monthDay, number, whenText } from './format.js';
import { hillFeatures, isSkiSeason } from './hills.js';
import { locale, shown as fit, tr } from './lang.js';
import { HOME, VIEWS, boxOf, levelFor } from './map.js';
import { tint, typesOf } from './nextradar.js';
import { currentOutages, customers, outageFeatures, outagesNear } from './outages.js';
import { currentQuakes, lately, nearHome, quakeFeatures, quakesEnd, quakesOld } from './quakes.js';
import { SIGNS, WEEKS, bestDays, isSpring, oneIn as signIn, signAt, signsAt } from './spring.js';
import { daysText, signName } from './springpanel.js';
import { createQuakes, openQuakes, quakeLink, quakeList, quakesNear, quakesNotice } from './quakepanel.js';
import { createOutages, nearText, openOutages, outageList, siteLink } from './power.js';
import { openRoad, openSheet, roadsLegend, roadsList, summary } from './roadpanel.js';
import { ROADS_OLD, parseRoads, roadFeatures, roadsNow } from './roads.js';
import { SATELLITE_BOX } from './satellite.js';
import { WATER, WAVES, seaAt, seaColors } from './sea.js';
import { createHills, hillList, hillNote, openHills, snowLabel } from './ski.js';
import { FINE, SNOWFALL_SCALE, SOME } from './snowfall.js';
import { createSource, get } from './source.js';
import { TRAIL_STATE, isSledSeason, nearestTrail, parseTrails, trailMarks } from './trails.js';
import { SCALE, WIND_BOX, fromOf, windAt, windColors } from './wind.js';
import { createAir, createAurora, createBirds, createCover, createDark, createDepth, createFlow, createSatellite, createSea, createSnowfall, createSpring, createWind } from './windmap.js';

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
let mode = 'radar'; // ou « roads », « ski », ou une clé de FORECASTS
/** Onglets, dans l'ordre de Météo simple. Le troisième élément : les couches réunies sous un seul onglet. */
const TABS = [['radar', 'Radar'], ['temperature', 'Température'], ['satellite', 'Satellite'], ['wind', 'Vent'], ['clouds', 'Nuages'], ['neige', 'Neige', [['snowfall', 'Neige à venir'], ['snow', 'Neige au sol']]], ['roads', 'Circulation'], ['aurora', 'Aurores'], ['dark', 'Ciel noir'], ['ski', 'Ski'], ['trails', 'Motoneige'], ['outages', 'Pannes'], ['quakes', 'Séismes'],
  ['fleuve', 'Fleuve', [['current', 'Courant'], ['waves', 'Vagues'], ['water', 'Eau'], ['ice', 'Glaces'], ['depth', 'Profondeur']]], ['smoke', 'Feux et fumée'], ['spring', 'Printemps'], ['birds', 'Oiseaux']];
/** Le ski, la motoneige et le printemps ont leur saison. */
const inSeason = ([name]) => (name !== 'ski' || isSkiSeason(seconds())) && (name !== 'spring' || isSpring(new Date())) && (name !== 'trails' || isSledSeason(new Date()));
const tabOf = (name) => TABS.find(([tab, , kinds]) => tab === name || kinds?.some(([kind]) => kind === name))[0];
const lastKind = { neige: 'snowfall', fleuve: 'current' }; // un onglet rouvre la dernière sorte choisie
/** La même carte sert à l'onglet Saint-Laurent, avec ces couches seulement. L'ordre est celui de Météo simple. */
const RIVER_KINDS = [['waves', 'Vagues'], ['current', 'Courant'], ['ice', 'Glaces'], ['water', 'Eau'], ['wind', 'Vent'], ['depth', 'Profondeur']];
const RIVER_BOUNDS = [-71.3, 46.8, -66.75, 49.8]; // de Québec à Matane : au-delà, la grille des vagues s'arrête
const places = { radar: { mode: 'radar', camera: null }, river: { mode: 'waves', camera: null } }; // chaque onglet retrouve sa couche et sa vue
let place = 'radar'; // onglet où se trouve la carte
const ENERGY = [['gas', 'Prix de l’essence'], ['sites', 'Bornes de recharge']];
const over = { gas: false, sites: false }; // cases cochées par-dessus les routes
const WIDEST = VIEWS.length - 1;
let zoom = 0; // rang dans VIEWS de l'image radar affichée
let zoomFailed = false;
let shown = null; // heure de l'image affichée
let timer = null; // animation en cours
let loading = null; // AbortController du chargement demandé : l'heure ou un autre zoom
let ui = null;
let map = null; // carte prête
let mapFailed = false;

const roads = createSource({ key: 'routes-v1', every: 2 * 60, load: get('api/roads', parseRoads) });

const energy = createSource({ every: 30 * 60, load: get('api/energy', parseEnergy) });
const isEnergy = () => mode === 'roads' && (over.gas || over.sites); // deux cases, une seule lecture
const hills = createHills();
const outages = createOutages();
const quakes = createQuakes();
const sleds = createSource({ every: 24 * 3600, load: get('motoneige.json', (text) => { const { trails } = parseTrails(JSON.parse(text)); return { trails, nearest: nearestTrail(trails, HOME) }; }) });
// Foyers : le navigateur lit Environnement Canada. Interdictions : notre serveur. Une panne laisse l'autre servir.
const fires = createSource({ every: 30 * 60, timeout: 40, load: async (signal) => {
  const [body, oldest] = await Promise.all([FIRES_URL, OLDEST_URL].map((url) => get(url, String)(signal)));
  return parseFires(body, oldest, seconds());
} });
const bans = createSource({ every: 30 * 60, load: get('api/bans', parseBanView), stamp: (data) => data.at });
/** Une liste trop vieille ne permet plus de dire « aucun ». */
const recent = ({ data, at }, stamp = at) => (data && seconds() - stamp < 6 * 3600 ? data : null);
const knownFires = () => recent(fires.state);
const knownBans = () => recent(bans.state, bans.state.data?.at)?.bans ?? null;

const redraw = (name) => () => { if (mode === name) update(); };
/** Glaces ou neige : des classes nommées par des mots, au lieu d'une vitesse. */
const cover = (spec) => ({
  box: spec.box, size: spec.size, levels: spec.levels, on: spec.on,
  colors: (grid, width, height) => coverColors(spec, grid, width, height),
  at: (grid, lon, lat) => coverAt(spec, grid, lon, lat),
});
/** Température ou nuages : un nombre par case, et une échelle de couleurs. */
const air = (name, spec) => ({
  line: createAir(spec)(redraw(name)), point: HOME, box: spec.box, size: [260, 360], scale: spec.scale, marks: spec.marks, unit: spec.unit, plain: true,
  colors: (grid, width, height) => airColors(spec, grid, width, height), at: airAt,
  about: (run, now) => tr('Prévision calculée il y a {age}', { age: ageText(now - run) }),
});
/** Vagues ou eau : un nombre par case, sur le fleuve seulement. */
const sea = (name, spec) => ({
  line: createSea(spec)(redraw(name)), point: [...POINT].reverse(), box: spec.box, size: spec.size, scale: spec.scale, marks: spec.marks, unit: spec.unit, plain: true, on: 'sea',
  colors: (grid, width, height) => seaColors(spec, grid, width, height), at: seaAt,
  about: (run, now) => tr('Prévision calculée il y a {age}', { age: ageText(now - run) }),
});
const depth = (cm) => `${number(cm < 10 ? cm : Math.round(cm / 5) * 5)} cm`; // le modèle n'est pas plus précis
let bird = birdOf(new Date());
let birdPicked = false; // oiseau choisi par la personne
let sign = SIGNS[0][0];
let signPicked = false; // signe choisi par la personne
const birdName = () => tr(BIRDS.find(([key]) => key === bird)[1]);
const monthName = (month) => new Date(Date.UTC(2025, month, 15)).toLocaleDateString(locale, { timeZone: 'UTC', month: 'long' });
/** « avril à mai, septembre à novembre » */
const monthsText = (spans) => spans.map(([from, to]) => (from === to ? monthName(from) : tr('{from} à {to}', { from: monthName(from), to: monthName(to) }))).join(fit(', '));
/** Couches prévues, lues heure par heure de la même façon. `point` : lieu dont la valeur est écrite. */
const FORECASTS = {
  // Des images déjà prises, avec les mêmes gestes : curseur et animation.
  satellite: {
    line: createSatellite(redraw('satellite')), point: HOME, box: SATELLITE_BOX, photo: true, plain: true, at: ({ nearest }) => nearest, text: String,
    label: (when) => (when ? tr('Image satellite autour de Baie-Saint-Paul, {when}', { when }) : tr('Carte sans image satellite')),
    say: (value, nearest) => (nearest === null ? tr('Aucun éclair à moins de 300 km de Baie-Saint-Paul.') : tr('Éclair le plus proche de Baie-Saint-Paul : {km} km.', { km: number(nearest) })),
    about: (run, now, t) => tr('Image prise il y a {age}', { age: ageText(now - t) }),
    missing: () => tr('Image satellite indisponible pour le moment.'), failing: () => tr('Satellite injoignable.'),
    loading: () => tr('Chargement du satellite…'),
    hint: () => tr('Nuages vus par le satellite GOES-Est. Bleu, puis jaune : des sommets très froids, donc très hauts. La nuit, l’image vient de la chaleur des nuages.'),
  },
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
  temperature: {
    ...air('temperature', TEMPERATURE),
    text: (value) => `${number(Math.round(value) || 0)} °C`,
    label: (when) => (when ? tr('Carte de la température prévue, {when}', { when }) : tr('Carte sans prévision de température')),
    say: (value, found, home) => tr(home ? 'Température prévue à Baie-Saint-Paul : {temperature}.' : 'Température prévue au point choisi : {temperature}.', { temperature: value }),
    missing: () => tr('Prévision de température indisponible pour le moment.'), failing: () => tr('Prévision de température injoignable.'),
    loading: () => tr('Chargement de la température…'), hint: () => tr('Touche la carte pour lire la température à un autre endroit.'),
  },
  clouds: {
    ...air('clouds', CLOUDS),
    text: (value) => `${number(Math.max(0, Math.min(100, Math.round(value / 5) * 5)))} %`, // le modèle n'est pas plus précis
    label: (when) => (when ? tr('Carte des nuages prévus, {when}', { when }) : tr('Carte sans prévision des nuages')),
    say: (value, found, home) => tr(home ? 'Prévu à Baie-Saint-Paul : {sky}.' : 'Prévu au point choisi : {sky}.', { sky: tr(CLOUD_LEVELS.findLast(([from]) => Math.max(0, found) >= from)[1]) }),
    missing: () => tr('Prévision des nuages indisponible pour le moment.'), failing: () => tr('Prévision des nuages injoignable.'),
    loading: () => tr('Chargement des nuages…'), hint: () => tr('Part du ciel couverte de nuages. Touche la carte pour la lire à un autre endroit.'),
  },
  aurora: {
    line: createAurora(redraw('aurora')), point: HOME, box: AURORA.box, size: [260, 360], scale: AURORA.scale, marks: AURORA.marks, unit: AURORA.unit, plain: true, single: true,
    colors: auroraColors, at: auroraAt, text: (value) => `${number(Math.round(value))} %`,
    label: (when) => (when ? tr('Carte des aurores, {when}', { when }) : tr('Carte sans prévision des aurores')),
    say: (value, found, home) => tr(home ? 'Chances d’aurores à Baie-Saint-Paul : {v}.' : 'Chances d’aurores au point choisi : {v}.', { v: value }),
    about: (run, now, t) => (sunAltitude(t, FORECASTS.aurora.point) < DARK ? tr('Prévision de la NOAA') : tr('Le ciel n’y sera pas assez noir à cette heure-là.')),
    missing: () => tr('Carte des aurores indisponible pour le moment.'), failing: () => tr('Carte des aurores injoignable.'),
    loading: () => tr('Chargement des aurores…'),
    hint: () => tr('Chances de voir une aurore dans l’heure qui vient, si le ciel est noir et dégagé. Une aurore forte se voit aussi de plus loin, bas vers le nord. Touche la carte pour lire un autre endroit.'),
  },
  // Une estimation par an, d'après les lumières vues par satellite.
  dark: {
    line: createDark(redraw('dark')), point: HOME, box: DARK_GRID.box, size: [828, 830], plain: true, single: true,
    colors: darkColors, at: darkAt, text: (value) => capital(tr(darkness(value)[1])),
    when: (year) => tr('Lumières de {year}', { year: String(year) }),
    label: (when) => (when ? tr('Carte du ciel noir. {when}', { when }) : tr('Carte sans données sur le ciel noir')),
    say: (value, found, home) => tr(home ? 'La nuit, à Baie-Saint-Paul : {text}.' : 'La nuit, au point choisi : {text}.', { text: tr(darkness(found)[1]) }),
    about: () => tr('Estimation, et non une mesure'),
    missing: () => tr('Carte du ciel noir indisponible pour le moment.'), failing: () => tr('Carte du ciel noir injoignable.'),
    loading: () => tr('Chargement du ciel noir…'),
    legend: () => darkLegend(),
  },
  // Un total, et non une heure : ce qui tombera d'ici là.
  snowfall: {
    ...air('snowfall', FINE), line: createSnowfall(redraw('snowfall')), scale: SNOWFALL_SCALE, marks: [0, 25, 50, 75, 100], unit: 'cm',
    colors: (grid, width, height) => airColors({ scale: SNOWFALL_SCALE }, grid, width, height),
    when: (t) => tr('D’ici {when}', { when: t - seconds() > 6 * 86400 ? `${dayLabel(t)} ${atTime(t)}` : whenText(t, seconds(), true) }), // plus loin, « lundi » serait ambigu
    text: (value) => (value < SOME ? tr('presque rien') : depth(Math.max(1, value))),
    label: (when) => (when ? tr('Carte de la neige à venir. {when}', { when }) : tr('Carte sans prévision de neige')),
    say: (value, found, home) => tr(home ? 'Neige à venir à Baie-Saint-Paul : {text}.' : 'Neige à venir au point choisi : {text}.', { text: found < SOME ? value : tr('environ {v}', { v: value }) }),
    about: (run, now, t) => (t - now > 5 * 86400 ? tr('Si loin, c’est une tendance.') : tr('Estimation d’Environnement Canada, et non une mesure')),
    missing: () => tr('Prévision de neige indisponible pour le moment.'), failing: () => tr('Prévision de neige injoignable.'),
    loading: () => tr('Chargement de la neige…'),
    hint: () => tr('Neige qui tombera d’ici l’heure choisie : environ 1 cm par millimètre d’eau. Une neige légère en donne plus, une neige mouillée moins. Touche la carte pour lire un autre endroit.'),
  },
  smoke: {
    ...air('smoke', SMOKE),
    text: (value) => `${number(Math.max(0, Math.round(value)) || 0)} µg/m³`,
    label: (when) => (when ? tr('Carte de la fumée et des feux, {when}', { when }) : tr('Carte sans prévision de fumée')),
    say: (value, found, home) => tr(home ? 'Fumée prévue à Baie-Saint-Paul : {text}.' : 'Fumée prévue au point choisi : {text}.', { text: tr(SMOKE_LEVELS.findLast(([from]) => Math.max(0, found) >= from)[1]) }),
    missing: () => tr('Prévision de la fumée indisponible pour le moment.'), failing: () => tr('Prévision de la fumée injoignable.'),
    loading: () => tr('Chargement de la fumée…'),
    legend: () => smokeLegend(),
  },
  // Une moyenne sur cinq ans, deux périodes par mois, avec les mêmes gestes.
  birds: {
    line: createBirds(redraw('birds'), sortBirds), point: HOME, box: BIRD_BOX, size: [288, 208], plain: true, slider: true,
    key: () => bird, colors: ({ period, birds }, width, height) => birdColors(birds[bird].grids[period], width, height),
    at: ({ period, birds }, ...place) => ({ share: shareAt(birds[bird], period, ...place), best: bestMonths(birds[bird], ...place) }),
    when: (period) => fit(new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' }).formatRange(...daysOf(period))),
    text: ({ share }) => (share !== null && oneIn(share) ? tr('1 sur {n}', { n: number(oneIn(share)) }) : '–'),
    label: (when) => (when ? tr('Carte des observations d’oiseaux, {when}', { when }) : tr('Carte sans données sur les oiseaux')),
    say: (value, { share }, home) => {
      const n = share !== null && oneIn(share);
      const text = share === null ? tr('trop peu de gens observent ici pour le dire') : n ? tr('environ 1 observation d’oiseau sur {n}', { n: number(n) }) : tr('presque aucune observation');
      return tr(home ? '{bird} près de Baie-Saint-Paul : {text}.' : '{bird} au point choisi : {text}.', { bird: birdName(), text });
    },
    about: (run, now, t, { best }) => `${best.all ? `${tr('On en voit presque toute l’année ici.')} ` : best.spans.length ? `${tr('Meilleurs mois ici : {months}.', { months: monthsText(best.spans) })} ` : ''}${tr('Moyenne de 2021 à 2025')}`,
    missing: () => tr('Données sur les oiseaux indisponibles pour le moment.'), failing: () => tr('Données sur les oiseaux injoignables.'),
    loading: () => tr('Chargement des oiseaux…'),
    legend: () => birdLegend(),
  },
  // Même lecture que les oiseaux, de mars à juin.
  spring: {
    line: createSpring(redraw('spring'), sortSigns), point: HOME, box: BIRD_BOX, size: [288, 208], plain: true, slider: true,
    key: () => sign, colors: ({ period, signs }, width, height) => birdColors(signs[sign].grids[WEEKS.indexOf(period)], width, height),
    at: ({ period, signs }, ...place) => ({ share: signAt(signs[sign], period, ...place), best: bestDays(signs[sign], ...place) }),
    when: (period) => daysText(daysOf(period)),
    text: ({ share }) => (share !== null && signIn(share) ? tr('1 sur {n}', { n: number(signIn(share)) }) : '–'),
    label: (when) => (when ? tr('Carte des signes du printemps, {when}', { when }) : tr('Carte sans données sur le printemps')),
    say: (value, { share }, home) => {
      const n = share !== null && signIn(share);
      const text = share === null ? tr('trop peu de gens observent la nature ici pour le dire') : n ? tr('environ 1 observation de la nature sur {n}', { n: number(n) }) : tr('presque aucune observation');
      return tr(home ? '{bird} près de Baie-Saint-Paul : {text}.' : '{bird} au point choisi : {text}.', { bird: signName(sign), text });
    },
    about: (run, now, t, { best }) => `${best ? `${tr('Meilleur moment ici : {when}.', { when: daysText(best) })} ` : ''}${tr('Moyenne de 2021 à 2026')}`,
    missing: () => tr('Les signes du printemps sont indisponibles pour le moment.'), failing: () => tr('Les signes du printemps sont indisponibles pour le moment.'),
    loading: () => tr('Chargement des signes du printemps…'),
    legend: () => shareLegend(`${tr('Moyenne de 2021 à 2026, et non les observations d’aujourd’hui. La couleur montre la part de cette espèce parmi toutes les observations de la nature. Sans couleur : presque aucune, ou trop peu de gens pour le dire. Touche la carte pour lire un autre endroit.')} ${tr('Source : iNaturalist, publié par GBIF, données simplifiées, licence CC BY-NC 4.0.')}`),
  },
  current: {
    line: createFlow(redraw('current')), point: [...POINT].reverse(), box: FLOW_BOX, size: [1076, 990], colors: flowColors, scale: FLOW_SCALE, marks: [0, 4, 8, 12, 16],
    at: flowAt, decimals: 1,
    label: (when) => (when ? tr('Carte du courant prévu, {when}', { when }) : tr('Carte sans prévision du courant')),
    say: (value, speeds, home) => (!speeds ? tr('Aucun courant prévu à cet endroit.')
      : tr(home ? 'Courant prévu devant Cap-aux-Corbeaux : {current}.' : 'Courant prévu au point choisi : {current}.',
        { current: Math.hypot(...speeds) < 1 ? value : tr('{v} vers {direction}', { v: value, direction: directionName(towardOf(speeds)) }) })),
    about: () => tr('Prévision en surface, modèle STLE200'),
    missing: () => tr('Prévision du courant indisponible pour le moment.'), failing: () => tr('Prévision du courant injoignable.'),
    loading: () => tr('Chargement du courant…'), hint: () => tr('Touche le fleuve pour lire le courant à un autre endroit.'),
  },
  waves: {
    ...sea('waves', WAVES),
    text: (value) => `${number(value, 1)} m`,
    label: (when) => (when ? tr('Carte des vagues prévues, {when}', { when }) : tr('Carte sans prévision des vagues')),
    say: (value, found, home) => (found === null ? tr('Aucune donnée sur les vagues à cet endroit : la terre, la glace ou la rive.')
      : tr(home ? 'Vagues prévues devant Baie-Saint-Paul : {v}.' : 'Vagues prévues au point choisi : {v}.', { v: value })),
    missing: () => tr('Prévision des vagues indisponible pour le moment.'), failing: () => tr('Prévision des vagues injoignable.'),
    loading: () => tr('Chargement des vagues…'),
    hint: () => tr('Hauteur moyenne des plus hautes vagues : une vague seule peut être presque deux fois plus haute.'),
  },
  water: {
    ...sea('water', WATER),
    text: (value) => `${number(Math.round(value) || 0)} °C`,
    label: (when) => (when ? tr('Carte de la température de l’eau prévue, {when}', { when }) : tr('Carte sans température de l’eau')),
    say: (value, found, home) => (found === null ? tr('Aucune donnée sur l’eau à cet endroit.')
      : tr(home ? 'Eau prévue devant Baie-Saint-Paul : {v}.' : 'Eau prévue au point choisi : {v}.', { v: value })),
    missing: () => tr('Température de l’eau indisponible pour le moment.'), failing: () => tr('Température de l’eau injoignable.'),
    loading: () => tr('Chargement de la température…'), hint: () => tr('Température de l’eau en surface. Touche le fleuve pour lire un autre endroit.'),
  },
  ice: {
    ...cover(ICE), line: createCover(ICE)(redraw('ice')), point: [...POINT].reverse(),
    text: (value) => tr(ICE.levels[levelOf(ICE.levels, value)][1]),
    label: (when) => (when ? tr('Carte des glaces prévues, {when}', { when }) : tr('Carte sans prévision des glaces')),
    say: (value, found, home) => (found === null ? tr('Aucune donnée sur les glaces à cet endroit.')
      : tr(home ? 'Glaces prévues devant Baie-Saint-Paul : {ice}.' : 'Glaces prévues au point choisi : {ice}.', { ice: value.toLocaleLowerCase() })),
    about: (run, now) => tr('Prévision calculée il y a {age}', { age: ageText(now - run) }),
    missing: () => tr('Prévision des glaces indisponible pour le moment.'), failing: () => tr('Prévision des glaces injoignable.'),
    loading: () => tr('Chargement des glaces…'), hint: () => tr('Touche le fleuve pour lire les glaces à un autre endroit.'),
  },
  // Une seule grille : elle ne change ni avec l'heure, ni avec la marée.
  depth: {
    line: createDepth(redraw('depth')), point: [...POINT].reverse(), box: DEPTH_GRID.box, size: [2300, 1618], plain: true, single: true, on: 'sea',
    colors: depthColors, at: depthAt, text: (value) => tr('{v} m', { v: number(roundDepth(value)) }),
    when: () => tr('Profondeur de l’eau'),
    label: (when) => (when ? tr('Carte des profondeurs du Saint-Laurent') : tr('Carte sans données sur la profondeur')),
    say: (value, found, home) => (found === null ? tr('Aucune profondeur connue à cet endroit.')
      : tr(home ? 'Devant Baie-Saint-Paul : environ {v}.' : 'Au point choisi : environ {v}.', { v: value })),
    about: () => tr('Ne sert pas à la navigation.'),
    missing: () => tr('Carte des profondeurs indisponible pour le moment.'), failing: () => tr('Carte des profondeurs injoignable.'),
    loading: () => tr('Chargement des profondeurs…'),
    legend: () => depthLegend(),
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
const activate = () => { for (const [name, layer] of Object.entries(FORECASTS)) layer.line.source.setActive(visible && mode === name); roads.setActive(visible && mode === 'roads'); energy.setActive(visible && isEnergy()); hills.setActive(visible && mode === 'ski'); outages.setActive(visible && mode === 'outages'); quakes.setActive(visible && mode === 'quakes'); sleds.setActive(visible && mode === 'trails'); for (const source of [fires, bans]) source.setActive(visible && mode === 'smoke'); };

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
times.subscribe(() => { if (visible && !zoomFailed) matchZoom(); }); // un grand écran dépasse la première image
roads.subscribe(() => { if (visible && mode === 'roads') update(); });
energy.subscribe(() => { if (visible && isEnergy()) update(); });
hills.subscribe(() => { if (visible && mode === 'ski') update(); });
outages.subscribe(() => { if (visible && mode === 'outages') update(); });
quakes.subscribe(() => { if (visible && mode === 'quakes') update(); });
sleds.subscribe(() => { if (visible && mode === 'trails') update(); });
for (const source of [fires, bans]) source.subscribe(() => { if (visible && mode === 'smoke') update(); });
const warmTimes = warmer(times);
/** La dernière image, puis la même aux autres zooms. Pas l'heure entière : la source interdit les rafales. */
export const warm = async () => { await warmTimes(); await fetchOthers(); };
/** Un lien de l'app ouvre directement une couche. */
const LINKS = { '#radar/glaces': 'ice', '#radar/profondeur': 'depth', '#radar/ski': 'ski', '#radar/pannes': 'outages', '#radar/seismes': 'quakes', '#radar/motoneige': 'trails', '#radar/printemps': 'spring' };
let visible = false;
export function show(value) {
  visible = value;
  if (visible) { ui ??= build(); settle(location.hash.split('/')[0] === '#fleuve' ? 'river' : 'radar'); if (LINKS[location.hash]) pick(LINKS[location.hash]); } else { enlarge(false); halt(); }
  aimCamera();
  activate();
  view(visible);
  times.setActive(visible && place === 'radar'); // l'onglet Saint-Laurent n'offre pas le radar
}
document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });

/** Déplace la carte dans l'onglet ouvert : une seule carte en mémoire, une seule lecture par couche. */
function settle(next) {
  if (next === place) return;
  enlarge(false);
  if (aimed === place) places[place].camera = { center: map.map.getCenter(), zoom: map.map.getZoom() };
  places[place].mode = mode;
  place = next;
  const river = place === 'river';
  $(river ? 'river-map' : 'radar').prepend($('radar-card'));
  ui.tabs.hidden = ui.page.hidden = river;
  ui.head.hidden = !river;
  changeMode(places[place].mode);
}
let aimed = null; // onglet pour lequel la carte est cadrée
/** Cadre la carte quand elle est à l'écran : cachée, elle n'a pas de taille. */
function aimCamera() {
  if (!map || !visible || aimed === place) return;
  aimed = place;
  map.map.resize();
  const { camera } = places[place];
  if (camera) map.map.jumpTo(camera); else map.map.fitBounds(place === 'river' ? RIVER_BOUNDS : boxOf(VIEWS[0]), { duration: 0 });
}

function build() {
  const canvas = el('div', { class: 'map' });
  const spinner = el('div', { class: 'spinner', role: 'status' });
  const mapButton = (d, label, act) => {
    const node = el('button', { type: 'button', 'aria-label': tr(label), title: tr(label) }, el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, el('path', { d })));
    node.addEventListener('click', act);
    return node;
  };
  const closer = mapButton('M5 12h14M12 5v14', 'Agrandir la carte', () => map?.map.zoomIn());
  const wider = mapButton('M5 12h14', 'Voir une région plus large', () => map?.map.zoomOut());
  const locate = mapButton('M2 12h3M19 12h3M12 2v3M12 19v3M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0', 'Voir ma position', () => findMe());
  locate.hidden = !navigator.geolocation;
  const spot = el('p', { class: 'when', role: 'status', hidden: '' }); // position : recherche ou échec
  const birds = el('select', { class: 'bird', 'aria-label': tr('Oiseau') }, ...BIRDS.map(([key, name]) => el('option', { value: key }, tr(name))));
  const signs = el('select', { class: 'bird', 'aria-label': tr('Signe du printemps') }, ...SIGNS.map(([key, name]) => el('option', { value: key }, tr(name))));
  const time = el('p', { class: 'radar-time' });
  const status = el('div');
  const button = el('button', { type: 'button', class: 'play' }); // dans la carte, comme le zoom
  const full = el('button', { type: 'button' }); // carte en grand
  full.addEventListener('click', () => enlarge(!large));
  const slider = el('input', { type: 'range', min: 0, step: 1 });
  const legend = el('div', { class: 'map-legend' });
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
  const choice = (type, attrs, text, act) => {
    const input = el('input', { type, ...attrs });
    const label = el('label', {}, input, el('span', {}, tr(text)));
    input.addEventListener('change', () => act(input, label));
    return label;
  };
  const tabs = el('div', { class: 'layers', role: 'radiogroup', 'aria-label': tr('Couche de la carte') }, ...TABS.filter(inSeason).map(([name, text, kinds]) =>
    choice('radio', { name: 'layer', value: name, ...(name === mode ? { checked: '' } : {}) }, text, () => changeMode(kinds ? lastKind[name] : name))));
  // Sous les onglets : les sortes d'une même couche, ou ce qui s'ajoute aux routes.
  const row = (tab, label, ...choices) => el('div', { class: 'extras', 'data-tab': tab, role: tab === 'roads' ? 'group' : 'radiogroup', 'aria-label': tr(label), hidden: '' }, ...choices);
  const rows = [
    ...TABS.filter(([, , kinds]) => kinds).map(([tab, text, kinds]) => row(tab, text, ...kinds.map(([name, kind]) =>
      choice('radio', { name: `kind-${tab}`, value: name, ...(name === lastKind[tab] ? { checked: '' } : {}) }, kind, () => changeMode(name))))),
    el('div', { class: 'layers', 'data-tab': 'river', role: 'radiogroup', 'aria-label': tr('Couche de la carte'), hidden: '' }, ...RIVER_KINDS.map(([name, text]) =>
      choice('radio', { name: 'river-layer', value: name }, text, () => changeMode(name)))),
    row('roads', 'Ajouter à la carte', ...ENERGY.map(([key, text]) => choice('checkbox', { value: key }, text, ({ checked }) => { over[key] = checked; ui.mode = null; activate(); update(); }))),
  ];
  const page = el('h1', { class: 'sr' }, tr('Carte'));
  const head = el('div', { class: 'head', hidden: '' }, el('h2', {}, tr('Carte'))); // dans l'onglet Saint-Laurent, la page a déjà son titre
  $('radar-card').replaceChildren(head, page,
    tabs, ...rows,
    birds, signs,
    el('div', { class: 'map-head' }, el('div', {}, time, status, spot), full),
    el('div', { class: 'map-box' }, canvas, spinner, button, el('div', { class: 'zoom' }, closer, wider, locate)),
    controls, legend, keys, all);
  birds.value = bird;
  birds.addEventListener('change', () => { bird = birds.value; birdPicked = true; update(); });
  signs.value = sign;
  signs.addEventListener('change', () => { sign = signs.value; signPicked = true; update(); });
  drawFull(full);
  document.addEventListener('keydown', ({ key }) => { if (key === 'Escape' && !document.querySelector('dialog[open]')) enlarge(false); });
  loadMap(canvas);
  return { page, head, tabs, rows, birds, signs, canvas, spinner, closer, wider, locate, spot, full, time, status, button, slider, controls, legend, keys, list, all };
}

let me = null; // point bleu : position de l'appareil, jamais envoyée
async function findMe() {
  if (!map) return;
  const say = (text) => { ui.spot.textContent = text; ui.spot.hidden = !text; };
  ui.locate.disabled = true;
  say(tr('Recherche de ta position…'));
  try {
    const { coords: { longitude, latitude } } = await new Promise((resolve, reject) => { navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 15_000, maximumAge: 60_000 }); });
    const [west, south, east, north] = boxOf(VIEWS.at(-1));
    if (longitude < west || latitude < south || longitude > east || latitude > north) say(tr('Ta position est hors de la carte.'));
    else {
      say('');
      const center = [longitude, latitude];
      me ??= new map.Marker({ element: el('div', { class: 'me' }) });
      me.setLngLat(center).addTo(map.map);
      // Une fois sur place, la couche lit aussi ce point.
      map.map.once('moveend', () => {
        if (!line() || FORECASTS[mode].photo) return;
        const layer = FORECASTS[mode];
        layer.point = center;
        layer.outside = Boolean(layer.on) && map.groundAt(map.map.project(center)) !== layer.on;
        update();
      });
      map.map.easeTo({ center, zoom: Math.max(9, map.map.getZoom()), duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600 });
    }
  } catch ({ code }) { say(tr(code === 1 ? 'Position refusée. Autorise-la dans les réglages de ton navigateur.' : 'Position introuvable pour le moment.')); }
  ui.locate.disabled = false;
}

let large = false; // la carte remplit la fenêtre
let aside = []; // le reste de la page, hors d'atteinte pendant ce temps
function drawFull(button) {
  const label = tr(large ? 'Réduire la carte' : 'Carte en grand');
  button.replaceChildren(icon(large ? 'shrink' : 'expand'));
  button.setAttribute('aria-label', label);
  button.title = label;
}
function enlarge(next) {
  if (!ui || next === large) return;
  large = next;
  const card = $('radar-card');
  card.classList.toggle('large', large);
  document.documentElement.classList.toggle('still', large);
  if (large) for (let one = card; one !== document.body; one = one.parentElement) aside.push(...[...one.parentElement.children].filter((other) => other !== one && !other.inert));
  for (const other of aside) other.inert = large;
  if (!large) aside = [];
  drawFull(ui.full);
  card.querySelector('.layers:not([hidden]) input:checked').parentElement.scrollIntoView({ block: 'nearest', inline: 'center' }); // en grand, les couches tiennent sur une ligne qui défile
  if (visible) ui.full.focus({ preventScroll: true });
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
      if (isEnergy()) { const keys = map.energyAt(point); if (keys.length) { openEnergy(energy.state.data, keys, tr(keys.every((key) => key.startsWith('gas')) ? 'Essence' : keys.every((key) => key.startsWith('sites')) ? 'Bornes' : 'Essence et bornes')); return; } }
      if (mode === 'roads') { openRoad(roadsNow(roads.state.data, seconds()), map.roadsAt(point), seconds()); return; }
      if (mode === 'ski') { if (hills.state.data?.hills) openHills(hills.state.data.hills, map.energyAt(point)); return; }
      if (mode === 'quakes') { const list = currentQuakes(quakes.state.data, seconds()); if (list) openQuakes(lately(list, quakesEnd(quakes.state.data, seconds())), map.quakesAt(point)); return; }
      if (mode === 'trails') { if (sleds.state.data) openTrails(sleds.state.data.trails, map.trailsAt(point)); return; }
      if (mode === 'outages') { const list = currentOutages(outages.state.data, seconds()); if (list) openOutages(list, map.outagesAt(point)); return; }
      if (mode === 'smoke') { const keys = map.firesAt(point); if (keys.length) { openFires(keys); return; } }
      if (!line() || FORECASTS[mode].photo) return;
      const layer = FORECASTS[mode];
      layer.point = [lngLat.lng, lngLat.lat];
      layer.outside = Boolean(layer.on) && map.groundAt(point) !== layer.on; // la neige est sur la terre, les glaces sur le fleuve
      update();
    });
    ready.map.on('moveend', () => { matchZoom(); update(); });
    map = { ...ready, particles, label, pin };
    aimCamera();
  } catch (error) {
    console.warn('Carte :', error);
    mapFailed = true;
    container.replaceChildren(el('p', { class: 'when warn' }, tr('Cet appareil ne peut pas afficher la carte.')));
  }
  update();
  matchZoom();
}

/** Choisit une couche à la place de la personne. */
function pick(name) {
  if (mode === name || !ui.tabs.querySelector(`input[value="${tabOf(name)}"]`)) return; // le ski et le printemps disparaissent hors saison
  changeMode(name);
}

/** La carte garde sa place et son zoom : la personne compare les couches au même endroit. */
function changeMode(name) {
  halt();
  mode = name;
  const tab = tabOf(name);
  if (tab !== name && place === 'radar') lastKind[tab] = name;
  const input = ui.tabs.querySelector(`input[value="${tab}"]`);
  if (input) input.checked = true;
  for (const row of ui.rows) {
    const river = row.dataset.tab === 'river';
    row.hidden = place === 'river' ? !river : row.dataset.tab !== tab;
    for (const one of row.querySelectorAll('[type=radio]')) one.checked = one.value === (river ? mode : lastKind[row.dataset.tab]);
  }
  // Sur un téléphone, la ligne dépasse. Elle seule défile : la page reste où elle est.
  const chosen = $('radar-card').querySelector('.layers:not([hidden]) input:checked')?.parentElement;
  if (chosen) { const [one, line] = [chosen, chosen.parentElement].map((node) => node.getBoundingClientRect()); chosen.parentElement.scrollLeft += one.left + one.width / 2 - line.left - line.width / 2; }
  activate();
  if (mode === 'radar') matchZoom();
  update();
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
  const parts = [[...seen].reverse().map((t) => [t, zoom]), next ? [[seen.at(-1), WIDEST], ...next.times.map((t) => [t, zoom])] : []];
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

let aim = null; // zoom en cours de lecture
/** Lit l'image radar qui convient à la vue. L'ancienne reste à sa place exacte en attendant. */
async function matchZoom() {
  if (!map || mode !== 'radar' || shown === null) return;
  const next = levelFor(map.view());
  if (next === zoom) {
    zoomFailed = false;
    if (aim !== null) { loading?.abort(new Error('zoom revenu')); loading = null; aim = null; update(); } // la vue est revenue : l'autre zoom ne sert plus
    return;
  }
  if (next === aim) return;
  aim = next;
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
  if (aim === next) aim = null;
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
  if (ui.mode !== mode) { ui.mode = mode; ui.legend.replaceChildren(...(line() ? [FORECASTS[mode].legend ? FORECASTS[mode].legend() : FORECASTS[mode].photo ? photoLegend(FORECASTS[mode]) : FORECASTS[mode].levels ? levelLegend(FORECASTS[mode]) : scaleLegend(FORECASTS[mode])] : mode === 'radar' ? [radarLegend()] : mode === 'ski' || mode === 'outages' || mode === 'quakes' || mode === 'trails' ? [ENERGY_LEGENDS[mode]()] : ENERGY.filter(([key]) => over[key]).map(([key]) => ENERGY_LEGENDS[key]()))); }
  const onRoads = mode === 'roads';
  const onSpots = mode === 'ski' || mode === 'outages' || mode === 'quakes' || mode === 'trails'; // des repères à toucher, sans heure à choisir
  ui.birds.hidden = mode !== 'birds';
  ui.signs.hidden = mode !== 'spring';
  ui.controls.hidden = onRoads || onSpots || mode === 'snow' || FORECASTS[mode]?.single; // une seule heure : ni curseur ni animation
  ui.time.hidden = Boolean(FORECASTS[mode]?.levels); // glaces et neige changent lentement : l'état passe avant l'heure
  ui.button.hidden = ui.controls.hidden;
  ui.keys.hidden = !onRoads;
  ui.all.hidden = !onRoads && !onSpots;
  if (!onRoads) setRoads(null, null);
  if (mode !== 'smoke') setFires(null, null);
  if (mode !== 'outages') setOutages(null, null);
  if (mode !== 'quakes') setQuakes(null, null);
  if (mode !== 'trails') setTrails(null, () => null);
  if (mode !== 'ski' && !isEnergy()) setEnergy(null, null);
  if (map) {
    ui.closer.disabled = map.map.getZoom() >= map.map.getMaxZoom() - 0.01;
    // La région entière est visible : la carte ne s'éloigne plus.
    const [west, , east] = map.view();
    const [minWest, , maxEast] = boxOf(VIEWS.at(-1));
    ui.wider.disabled = east - west >= (maxEast - minWest) * 0.99;
  } else ui.closer.disabled = ui.wider.disabled = true;
  if (onRoads) updateRoads(); else if (mode === 'ski') updateSki(); else if (mode === 'outages') updateOutages(); else if (mode === 'quakes') updateQuakes(); else if (mode === 'trails') updateTrails(); else if (line()) updateForecast(FORECASTS[mode]); else updateRadar();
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

function setFires(key, data) {
  if (!map || (map.fires ?? null) === key) return;
  map.fires = key;
  map.setFires(data);
}

function setQuakes(key, data) {
  if (!map || (map.quakes ?? null) === key) return;
  map.quakes = key;
  map.setQuakes(data);
}
/** `data` : une fonction, car les tracés sont lourds. */
function setTrails(key, data) {
  if (!map || (map.trails ?? null) === key) return;
  map.trails = key;
  map.setTrails(data());
}
function setOutages(key, data) {
  if (!map || (map.outages ?? null) === key) return;
  map.outages = key;
  map.setOutages(data);
}

/** Repères seuls : ni image, ni particules, ni point choisi. */
function clearLayers() {
  setRadar(null);
  for (const name of Object.keys(FORECASTS)) setLayer(name, null, () => null);
  map?.particles.show(null);
  map?.pin.remove();
}

function setEnergy(key, data) {
  if (!map || (map.energy ?? null) === key) return;
  map.energy = key;
  map.setEnergy(data);
}

/** Essence et bornes cochées, par-dessus les routes : [clé, liste ou null si inconnue]. */
const extras = () => ENERGY.filter(([key]) => over[key]).map(([key]) => [key, energy.state.data?.[key] ?? null]);
function drawExtras() {
  const known = extras().filter(([, list]) => list);
  setEnergy(known.length ? `${known.map(([key]) => key)} ${energy.state.at}` : null, known.length ? energyFeatures(Object.fromEntries(known), priceText) : null);
}
/** Une phrase par case cochée. Une panne n'efface jamais l'état des routes. */
function extraLines() {
  const { data, failing } = energy.state;
  const lines = extras().flatMap(([key, list]) => {
    if (!list) return failing || data ? [trouble(energy, key, tr(key === 'gas' ? 'Prix de l’essence indisponibles pour le moment.' : 'Bornes indisponibles pour le moment.'))] : [];
    return [el('p', {}, energySummary[key](list), ...(key === 'gas' ? [' ', el('span', { class: 'when' }, tr('Prix du {date}, à 7 h', { date: monthDay(Date.parse(`${data.date}T16:00:00Z`) / 1000) }))] : []))];
  });
  return failing && extras().some(([, list]) => list) ? [...lines, trouble(energy, 'energie', tr('Serveur injoignable. Dernières données connues.'))] : lines;
}
const extraLists = () => extras().flatMap(([key, list]) => (list ? [el('h2', {}, tr(key === 'gas' ? 'Prix de l’essence' : 'Bornes de recharge')), energyList(key, list)] : []));

function updateSki() {
  const now = seconds();
  const { data, failing, loading, at } = hills.state;
  const list = data?.hills ?? null;
  clearLayers();
  setEnergy(list && `ski ${at}`, list && hillFeatures(list, snowLabel, [tr('Dern. 24 h'), tr('D’ici 3 jours'), tr('D’ici 7 jours')]));
  const missing = failing || (data && !list);
  ui.time.textContent = !data?.weather ? (missing || list ? '–' : '\u00a0') : tr('Neige tombée et neige à venir');
  setLabel(tr('Carte des montagnes de ski'));
  paint(ui.status, () => {
    if (!list) return [missing ? trouble(hills, 'ski', tr('La météo des montagnes est indisponible pour le moment.')) : el('p', { class: 'when' }, '\u00a0')];
    return [data.weather ? el('p', { class: 'when' }, hillNote(data.hour, now)) : trouble(hills, 'ski-meteo', tr('La météo des montagnes est indisponible pour le moment.'), null), ...(failing ? [trouble(hills, 'ski', tr('Serveur injoignable. Dernières données connues.'))] : [])];
  });
  paint(ui.list, () => (list ? [hillList(list, now)] : []));
  ui.all.hidden = !list;
  if (mapFailed) ui.all.open = true;
  setBusy(!data && !failing && loading, tr('Chargement…'));
}

function updateQuakes() {
  const now = seconds();
  const { data, failing, loading } = quakes.state;
  const all = currentQuakes(data, now);
  const list = all && lately(all, quakesEnd(data, now));
  clearLayers();
  setQuakes(list && `séismes ${data.t}`, list && quakeFeatures(list));
  const missing = !list && (failing || data);
  const natural = list?.filter(({ human }) => !human).length;
  ui.time.textContent = list ? tr(natural > 1 ? '{n} séismes en 30 jours' : natural ? '{n} séisme en 30 jours' : 'Aucun séisme en 30 jours', { n: number(natural) }) : missing ? '–' : '\u00a0';
  setLabel(tr('Carte des séismes et des dynamitages'));
  paint(ui.status, () => {
    if (!list) return [missing ? trouble(quakes, 'séismes', tr('La liste des séismes est indisponible pour le moment.')) : el('p', { class: 'when' }, '\u00a0')];
    const old = quakesOld(data, now);
    const near = nearHome(all, quakesEnd(data, now));
    return [...quakesNotice(data, now), ...(old && !near.recent.length ? [] : [el('p', { class: 'wind-now' }, quakesNear(near))]),
      el('p', { class: 'when' }, [data.partial ? tr('Nombre de dynamitages inconnu pour le moment.') : tr('Dynamitages et mines : {n}.', { n: number(list.length - natural) }), !old && tr('Liste lue {when}.', { when: whenText(data.t, now) })].filter(Boolean).join(' '))];
  });
  paint(ui.list, () => (list?.length ? [quakeList([...list].sort((a, b) => a.away - b.away).slice(0, LISTED))] : []));
  ui.all.hidden = !list?.length;
  if (mapFailed) ui.all.open = true;
  setBusy(!data && !failing && loading, tr('Chargement…'));
}
const trailName = ({ kind, number: n }) => (kind === 'tq' ? tr('Sentier Trans-Québec {n}', { n }) : kind === 'regional' ? tr('Sentier régional {n}', { n }) : tr('Sentier local'));
const trailLink = () => el('a', { class: 'out', href: TRAIL_STATE, rel: 'noopener' }, tr('Ouvert ou fermé ? Carte de la FCMQ'), icon('out'));
const openTrails = (trails, keys) => openSheet(tr('Motoneige'), keys.map((key) => trails[key.slice(1)]).filter(Boolean).slice(0, 8).map((trail) => el('li', { class: 'spot' },
  el('p', {}, el('strong', {}, trailName(trail))), ...(trail.club ? [el('p', { lang: 'fr', dir: 'ltr' }, trail.club)] : []), el('p', {}, trailLink()))));
function updateTrails() {
  const { data, failing, loading } = sleds.state;
  clearLayers();
  setTrails(data && 'sentiers', () => trailMarks(data.trails, () => ({})));
  ui.time.textContent = data ? tr('Tracé des sentiers, ouverts ou non') : failing ? '–' : '\u00a0';
  setLabel(tr('Carte des sentiers de motoneige'));
  paint(ui.status, () => {
    if (!data) return [failing ? trouble(sleds, 'motoneige', tr('Les sentiers de motoneige sont indisponibles pour le moment.')) : el('p', { class: 'when' }, '\u00a0')];
    const { km } = data.nearest;
    return [el('p', { class: 'wind-now' }, km < 1 ? tr('Un sentier passe à moins de 1 km.') : tr('Le sentier le plus proche est à {km} km.', { km: number(km) }).replace(' km', '\u00a0km')), el('p', { class: 'when' }, tr('Touche un sentier pour voir son club.'))];
  });
  ui.all.hidden = true;
  setBusy(!data && !failing && loading, tr('Chargement…'));
}
const LISTED = 20; // pannes en texte, les plus proches d'abord : une tempête en compte plus de mille
function updateOutages() {
  const now = seconds();
  const { data, failing, loading } = outages.state;
  const list = currentOutages(data, now);
  clearLayers();
  setOutages(list && `pannes ${data.t}`, list && outageFeatures(list));
  const missing = !list && (failing || data);
  ui.time.textContent = list ? tr(list.length > 1 ? '{n} pannes au Québec' : list.length ? '{n} panne au Québec' : 'Aucune panne signalée au Québec', { n: number(list.length) }) : missing ? '–' : '\u00a0';
  setLabel(tr('Carte des pannes d’électricité'));
  paint(ui.status, () => {
    if (!list) return [missing ? trouble(outages, 'pannes', tr('Impossible de vérifier les pannes pour le moment.')) : el('p', { class: 'when' }, '\u00a0')];
    return [el('p', { class: 'wind-now' }, nearText(list)),
      el('p', { class: 'when' }, `${list.length ? `${tr('Clients sans courant au Québec : {n}.', { n: number(customers(list)) })} ` : ''}${tr('Liste faite {when}.', { when: whenText(data.t, now) })}`)];
  });
  paint(ui.list, () => (list?.length ? [outageList(outagesNear(list, HOME, Infinity).slice(0, LISTED), now)] : []));
  ui.all.hidden = !list?.length;
  if (mapFailed) ui.all.open = true;
  setBusy(!data && !failing && loading, tr('Chargement…'));
}

function openFires(keys) {
  const now = seconds();
  openSheet(tr('Feux et fumée'), keys.flatMap((key) => (knownFires()?.[key] ? [knownFires()[key]] : [])).map(({ t, count }) => el('li', { class: 'spot' },
    el('p', {}, el('strong', {}, tr('Foyer vu par satellite'))), el('p', {}, tr('Dernière détection {when}.', { when: whenText(t, now) })),
    el('p', {}, tr(count > 1 ? '{n} détections en deux jours.' : '{n} détection en deux jours.', { n: number(count) })),
    el('p', { class: 'when' }, tr('Un point chaud est parfois un brûlage agricole ou une usine.')))));
}
/** Foyers et interdictions autour du point lu. Une source muette est dite : la carte ne laisse pas croire qu'il n'y a rien. */
function fireLines(point) {
  const [near, here] = [knownFires(), knownBans()];
  const waiting = (source) => source.state.at === null && !source.state.failing;
  const km = near && nearestFire(near, point);
  const inside = here ? bansAt(here, point) : [];
  return [
    ...(near ? [el('p', {}, km !== null && km < 300 ? tr('Foyer le plus proche : {n} km.', { n: number(Math.max(1, Math.round(km))) }) : tr('Aucun foyer vu à moins de 300 km.'))]
      : waiting(fires) ? [] : [el('p', { class: 'when warn' }, tr('Les foyers sont inconnus pour le moment.'))]),
    ...(inside.includes('open') ? [el('p', { class: 'wind-now' }, tr('Feux à ciel ouvert interdits ici.'))] : []), ...(inside.includes('access') ? [el('p', { class: 'wind-now' }, tr('Accès à la forêt interdit ici.'))] : []),
    ...(here || waiting(bans) ? [] : [el('p', { class: 'when warn' }, tr('Impossible de vérifier les interdictions de feu.'))]),
  ];
}

function updateRoads() {
  const now = seconds();
  const { data, failing, loading } = roads.state;
  const view = roadsNow(data, now);
  const { segments } = view;
  const read = segments && data.segments.at;
  clearLayers();
  const drawn = roadFeatures(view);
  setRoads(JSON.stringify(drawn), drawn);
  drawExtras();

  ui.time.textContent = read ? whenText(read, now, true) : failing ? '–' : '\u00a0';
  setLabel(tr('Carte des routes de Charlevoix'));
  paint(ui.status, () => {
    if (!data) return [failing ? trouble(roads, 'routes', tr('État des routes indisponible pour le moment.')) : el('p', { class: 'when' }, '\u00a0'), ...extraLines()];
    const old = read && now - read > ROADS_OLD;
    return [el('p', { class: 'wind-now' }, summary(view)),
      failing ? trouble(roads, 'routes', tr('État des routes injoignable.'))
        : el('p', { class: `when${old ? ' warn' : ''}` }, read ? tr('Québec 511, lu il y a {age}', { age: ageText(now - read) }) : 'Québec 511'), ...extraLines()];
  });
  paint(ui.keys, () => (data ? roadsLegend(view) : []));
  const lists = extraLists();
  paint(ui.list, () => [...(data ? [roadsList(view, now)].flat() : []), ...lists]);
  ui.all.hidden = !data && !lists.length;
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
  setLayer(mode, view ? `${view.run} ${view.t} ${layer.key?.() ?? ''}` : null, () => (!view ? null : layer.photo ? view.grid.canvas : colorImage(layer, view.grid)), layer.box);
  map?.particles.show(layer.levels || layer.plain ? null : view?.grid ?? null, layer === FORECASTS.current);

  if (mode === 'smoke') { const [near, here] = [knownFires(), knownBans()]; setFires(`${near && fires.state.at} ${here && bans.state.at}`, fireFeatures(near, here)); }

  const speeds = view && !layer.outside ? layer.at(view.grid, ...layer.point) : null; // sauf pour le vent et le courant : un seul nombre
  const value = layer.text ? speeds !== null && layer.text(speeds) : speeds && `${number(Math.hypot(...speeds), layer.decimals)} km/h`;
  if (map && view && !layer.photo) {
    map.label.replaceChildren(value || '–');
    map.pin.setLngLat(layer.point).addTo(map.map);
  } else map?.pin.remove();

  ui.time.textContent = view ? layer.when?.(view.t) ?? whenText(view.t, now, true) : failing ? '–' : '\u00a0';
  setLabel(layer.label(view && (layer.when?.(view.t) ?? whenText(view.t, now))));
  paint(ui.status, () => {
    const extra = mode === 'smoke' ? fireLines(layer.point) : [];
    if (!view) return [failing ? trouble(source, mode, layer.missing()) : el('p', { class: 'when' }, '\u00a0'), ...extra];
    const lines = [el('p', { class: layer.levels ? 'wind-now state' : 'wind-now' }, layer.say(value, speeds, layer.point === layer.home))];
    const when = layer.levels ? [whenText(view.t, now, true)] : [];
    if (when.length && (failing || failed)) lines.push(el('p', { class: 'when' }, ...when));
    if (failing) lines.push(trouble(source, mode, layer.failing()));
    else if (failed) lines.push(el('p', { class: 'when warn' }, tr('Cette heure ne s’est pas chargée.')));
    else lines.push(el('p', { class: 'when' }, [...when, layer.about(view.run, now, view.t, speeds)].join(' · ')));
    return [...lines, ...extra];
  });
  setBusy(!playing && (wanted !== null || (!view && !failing)), layer.loading());
  setButton(playing, tr('Animer'));
  ui.button.disabled = !view;
  setSlider(layer.line.times(), wanted ?? view?.t, layer.slider ? tr('Période de l’année') : tr(layer.photo ? 'Heure de l’image' : 'Heure de la prévision'));
}

function colorImage({ size: [width, height], colors }, grid) {
  const canvas = el('canvas', { width, height });
  canvas.getContext('2d').putImageData(new ImageData(colors(grid, width, height), width, height), 0, 0);
  return canvas;
}

const radarLegend = () => el('dl', { class: 'legend' }, ...LEGEND.map(([name, colors, text]) => el('div', {}, el('dt', {}, tr(name)),
  el('dd', {}, ...colors.map((color) => el('i', { style: `background: ${color}` })), ` ${tr(text)}`))));

const photoLegend = ({ hint }) => el('div', {}, el('ul', { class: 'levels' }, el('li', {}, el('i', { style: 'background: #ffd23c' }), tr('éclairs des 10 dernières minutes'))), el('p', { class: 'when' }, hint()));
const ENERGY_LEGENDS = {
  gas: () => el('p', { class: 'when' }, tr('Ordinaire, en cents le litre, à 7 h ce jour-là : le prix a pu changer. Touche un prix pour les détails.')),
  ski: () => el('p', { class: 'when' }, tr('Ligne blanche : la neige tombée en 24 h, selon la station. Un tiret : la station ne le dit pas. Lignes bleues : le total prévu par Environnement Canada, à partir de maintenant. Un point bleu est une montagne : approche la carte pour voir sa boîte.')),
  trails: () => el('div', {}, el('ul', { class: 'levels' }, ...[['trail-tq', 'sentier Trans-Québec'], ['trail-regional', 'sentier régional'], ['trail-local', 'sentier local']].map(([kind, text]) => el('li', {}, el('i', { class: kind }), tr(text)))),
    el('p', { class: 'when' }, `${tr('La carte ne dit pas si un sentier est ouvert, ni s’il est entretenu. Avant de partir, vérifie auprès du club ou de la fédération. Sur un téléphone, la carte de la fédération mène à une application payante.')} ${tr('Source : AQréseau+, gouvernement du Québec, tracés simplifiés, licence CC-BY 4.0.')}`),
    el('p', {}, trailLink())),
  quakes: () => el('div', {}, el('ul', { class: 'levels' }, el('li', {}, el('i', { class: 'quake' }), tr('séisme : plus le point est gros, plus il est fort')), el('li', {}, el('i', { class: 'blast' }), tr('dynamitage ou mine'))),
    el('p', { class: 'when' }, tr('Touche un point pour les détails. Au Québec et autour, secousses détectées depuis 30 jours. Les petits dynamitages peuvent manquer.')),
    el('p', {}, quakeLink())),
  outages: () => el('div', {}, el('ul', { class: 'levels' }, el('li', {}, el('i', { class: 'outage' }), tr('panne : plus le point est gros, plus elle touche de clients'))),
    el('p', { class: 'when' }, tr('Touche un point pour les détails. Chaque panne est placée à un seul point, au milieu du secteur touché. Certaines villes ont leur propre réseau, comme Saguenay ou Sherbrooke : leurs pannes peuvent manquer.')),
    el('p', {}, siteLink())),
  sites: () => el('div', {}, el('ul', { class: 'levels' }, el('li', {}, el('i', { class: 'plug' }), tr('borne rapide')), el('li', {}, el('i', { class: 'plug slow' }), tr('borne de niveau 2'))),
    el('p', { class: 'when' }, tr('Bornes du Circuit électrique seulement. La carte ne dit pas si elles sont libres. Touche une borne pour les détails.'))),
};

/** Les oiseaux du moment d'abord, selon les observations autour de Baie-Saint-Paul. */
function sortBirds(birds) {
  const { now, later } = seasonOf(birds, periodOf(new Date()), ...HOME);
  if (!ui || !now.length) return;
  if (!birdPicked) [bird] = now;
  ui.birds.replaceChildren(...[[tr('En ce moment'), now], [tr('Surtout à un autre moment'), later]].filter(([, keys]) => keys.length)
    .map(([label, keys]) => el('optgroup', { label }, ...keys.map((key) => el('option', { value: key }, tr(BIRDS.find(([one]) => one === key)[1]))))));
  ui.birds.value = bird;
}
/** D'abord un signe du moment, sinon un qui s'en vient. Les signes absents d'ici restent offerts : la carte montre où ils sont. */
function sortSigns(signs) {
  const { now, soon, rest, none } = signsAt(signs, periodOf(new Date()), ...HOME);
  if (!ui) return;
  if (!signPicked) [sign] = [...now, ...soon, ...rest, ...none];
  ui.signs.value = sign;
}
const birdLegend = () => shareLegend(`${tr('Moyenne de 2021 à 2025, et non les oiseaux d’aujourd’hui. La couleur montre la part de cette espèce parmi toutes les observations d’oiseaux. Sans couleur : presque aucune, ou trop peu de gens pour le dire. Touche la carte pour lire un autre endroit.')} ${tr('Source : eBird, publié par GBIF, données simplifiées, licence CC-BY 4.0.')}`);
const shareLegend = (text) => el('div', { class: 'wind-legend' },
  el('div', { class: 'bar', style: `background: linear-gradient(to right, ${BIRD_SCALE.map(([value, [r, g, b, a]]) => `rgb(${r} ${g} ${b} / ${a / 255}) ${value * 100}%`).join(', ')})` }),
  el('div', { class: 'ends' }, el('span', {}, tr('peu')), el('span', {}, tr('beaucoup'))),
  el('p', { class: 'when' }, text));

const levelLegend = ({ levels, hint }) => el('div', {}, el('ul', { class: 'levels' }, ...levels.filter(([, , color]) => color).map(([, words, color]) => el('li', {},
  el('i', { style: `background: rgb(${color})` }), tr(words)))), el('p', { class: 'when' }, hint()));

const capital = (text) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
const darkLegend = () => el('div', {}, el('ul', { class: 'levels' }, ...DARK_LEVELS.map(([, words, color]) => el('li', {}, el('i', { style: `background: rgb(${color})` }), capital(tr(words))))),
  el('p', { class: 'when' }, `${tr('Lumière des villes dans le ciel, au-dessus de la tête, estimée d’après les lumières vues par satellite. Plus le ciel est noir, plus tu vois d’étoiles et d’aurores.')} ${tr('L’estimation ne compte ni les montagnes, ni la Lune, ni les nuages. Touche la carte pour lire un autre endroit.')}`));

const depthLegend = () => el('div', {}, el('ul', { class: 'levels' }, ...DEPTH_LEVELS.map(([from, color], i) => {
  const to = DEPTH_LEVELS[i + 1]?.[0];
  return el('li', {}, el('i', { style: `background: rgb(${color})` }), !from ? tr('moins de {v} m', { v: to }) : to ? tr('{from} à {to} m', { from, to }) : tr('plus de {v} m', { v: from }));
})), el('p', { class: 'when' }, `${tr('Profondeur approximative, par rapport au niveau moyen de l’eau. Elle ne suit pas la marée. Touche le fleuve pour lire un autre endroit.')} ${tr('Source : GEBCO {year}.', { year: String(DEPTH_YEAR) })}`));

const smokeLegend = () => el('div', {},
  el('ul', { class: 'levels' }, el('li', {}, el('i', { class: 'fire' }), tr('foyer vu par satellite')), el('li', {}, el('i', { class: 'ban open' }), tr('feux à ciel ouvert interdits')), el('li', {}, el('i', { class: 'ban access' }), tr('accès à la forêt interdit'))),
  scaleLegend({ ...SMOKE, hint: () => tr('Fumée des feux de forêt près du sol. Touche la carte pour lire un autre endroit. Les foyers datent de deux jours au plus, et les nuages en cachent.') }),
  el('p', { class: 'when' }, tr('Ta municipalité peut avoir ses propres règles. Avant de faire un feu, vérifie :'), ' ', el('a', { href: 'https://sopfeu.qc.ca', rel: 'noopener' }, 'sopfeu.qc.ca')),
  el('p', { class: 'when' }, tr('Selon la SOPFEU :'), ' ', el('a', { href: 'https://sopfeu.qc.ca/prevention/danger-incendie/', rel: 'noopener' }, tr('danger d’incendie')), ', ', el('a', { href: 'https://sopfeu.qc.ca/carte/', rel: 'noopener' }, tr('feux en cours')), '.'));

function scaleLegend({ scale, marks, hint, unit = 'km/h' }) {
  const [from, top] = [scale[0][0], scale.at(-1)[0]];
  const stops = scale.map(([value, [r, g, b, a = 255]]) => `rgb(${r} ${g} ${b} / ${a / 255}) ${(value - from) / (top - from) * 100}%`).join(', ');
  return el('div', { class: 'wind-legend' },
    el('div', { class: 'bar', style: `background: linear-gradient(to right, ${stops})` }),
    el('div', { class: 'ends' }, ...marks.map((value) => el('span', {}, value === top ? `${number(value)} ${unit}` : number(value)))),
    el('p', { class: 'when' }, hint()));
}
