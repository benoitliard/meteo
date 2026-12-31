// Séismes et dynamitages : carte de l'onglet Météo. La liste et la fenêtre servent aussi à la carte.
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el, icon } from './chart.js';
import { atTime, clock, monthDay, number } from './format.js';
import { official, tr } from './lang.js';
import { facts, note } from './night.js';
import { BLAST_NEAR, NEAR, currentQuakes, nearHome, parseQuakeCopy, parseQuakes, quakesEnd, quakesOld, quakesUrl } from './quakes.js';
import { openSheet } from './roadpanel.js';
import { createSource, get } from './source.js';

const MOST = 5;
const box = document.getElementById('quakes');
const direct = get(quakesUrl, (text) => parseQuakes(text));
const copy = get('api/quakes', parseQuakeCopy);
/** La source d'abord ; en panne, la copie de notre serveur. Si les deux manquent, l'erreur de la source compte. */
const load = (signal) => direct(signal).catch((error) => { if (signal?.aborted) throw error; return copy(signal).catch(() => { throw error; }); });
export const createQuakes = () => createSource({ key: 'seismes', load, every: 15 * 60, stamp: (data) => data.t });
const source = createQuakes();
export const warm = warmer(source);
export const show = createView([source], () => paint(box, () => [el('div', { class: 'head' }, el('h2', {}, tr('Séismes et dynamitages'))), ...content()]));

const SITE = official === 'fr' ? 'https://www.seismescanada.rncan.gc.ca/index-fr.php' : 'https://www.earthquakescanada.nrcan.gc.ca/index-en.php';
export const quakeLink = () => el('a', { class: 'out', href: SITE, rel: 'noopener' }, tr('Voir Séismes Canada'), icon('out'));
const size = ({ magnitude }) => number(magnitude, 1);

/** Une secousse en texte : la même dans la page, dans la liste et dans la fenêtre. */
function row({ t, depth, town, km, felt, human, magnitude, away }) {
  const name = human ? tr(human) : tr('séisme');
  const details = [km === null ? `${town.replace(/\.$/, '')}.` : tr('Repère : {town}, à {km} km.', { town, km: number(km) }), !human && depth > 0 && tr('Profondeur : {km} km.', { km: number(Math.max(1, Math.round(depth))) }), felt && tr('Des gens l’ont ressenti.')].filter(Boolean).join(' ');
  return el('li', { class: 'spot' },
    el('p', {}, el('strong', {}, `${name[0].toUpperCase()}${name.slice(1)}`), ' ', el('small', { class: 'when' }, tr('à {km} km', { km: number(Math.max(1, away)) }))),
    el('p', {}, `${tr('Magnitude {v}', { v: size({ magnitude }) })}, ${monthDay(t)} ${atTime(t, clock(t))}`),
    el('p', { class: 'when' }, details));
}
export const quakeList = (list) => el('ul', { class: 'roads' }, ...list.map(row));
export const openQuakes = (list, keys) => openSheet(tr('Séismes'), keys.map((key) => list[key]).filter(Boolean).slice(0, 20).map(row));
/** Avertissement au-dessus d'une liste qui n'avance plus. */
export const quakesNotice = (data, now) => (quakesOld(data, now) ? [el('p', { class: 'when warn' }, tr('Liste arrêtée le {date}. Un séisme plus récent peut manquer.', { date: `${monthDay(data.t)} ${atTime(data.t, clock(data.t))}` }))] : []);
/** Une phrase pour Baie-Saint-Paul. */
export function quakesNear({ recent }) {
  const values = { n: number(recent.length), km: number(NEAR) };
  return tr(recent.length > 1 ? '{n} séismes à moins de {km} km en 30 jours.' : recent.length ? '{n} séisme à moins de {km} km en 30 jours.' : 'Aucun séisme à moins de {km} km en 30 jours.', values);
}

function content() {
  const { data, failing } = source.state;
  const now = Date.now() / 1000;
  const list = currentQuakes(data, now);
  if (!list) return [failing || data ? trouble(source, 'séismes', tr('La liste des séismes est indisponible pour le moment.')) : waiting(tr('Lecture…'), 200), el('p', {}, quakeLink())];
  const near = nearHome(list, quakesEnd(data, now));
  const quiet = quakesOld(data, now); // une vieille liste ne prouve pas l'absence
  const { strongest, felt, blasts } = near;
  const fact = (name, one) => (one ? [[name, tr('magnitude {v}', { v: size(one) }), tr('le {date}, à {km} km d’ici', { date: monthDay(one.t), km: number(Math.max(1, one.away)) })]] : []);
  return [...quakesNotice(data, now), ...(quiet && !near.recent.length ? [] : [el('p', {}, el('strong', {}, quakesNear(near)))]),
    ...(strongest || felt ? [facts([...fact(tr('Le plus fort'), strongest), ...fact(tr('Le dernier ressenti'), felt)])] : []),
    note(tr('Sous une magnitude de 2, presque aucun séisme n’est ressenti.')),
    el('h3', {}, tr('Dynamitages')),
    el('p', {}, data.partial || (quiet && !blasts.length) ? tr('Nombre de dynamitages inconnu pour le moment.') : blasts.length ? tr(blasts.length > 1 ? '{n} dynamitages détectés à moins de {km} km depuis un an.' : '{n} dynamitage détecté à moins de {km} km depuis un an.', { n: number(blasts.length), km: number(BLAST_NEAR) }) : tr('Aucun dynamitage détecté à moins de {km} km depuis un an.', { km: number(BLAST_NEAR) })),
    ...(blasts.length && !data.partial ? [quakeList(blasts.slice(0, MOST))] : []),
    note(tr('Carrières, mines et chantiers. Les sismographes ne voient que les plus forts, et la source ne dit pas à quel chantier ils servent.')),
    el('p', {}, quakeLink()), el('p', {}, el('a', { href: '#radar/seismes' }, tr('Voir les séismes et les dynamitages sur la carte')))];
}
