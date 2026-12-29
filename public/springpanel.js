// Signes du printemps : carte de l'onglet Météo, du 15 mars au 30 juin seulement. Une moyenne par demi-mois, lue dans un fichier de l'app.
import { periodOf } from './birds.js';
import { createView, paint, trouble, waiting, warmer } from './block.js';
import { el } from './chart.js';
import { locale, shown, tr } from './lang.js';
import { HOME } from './map.js';
import { facts, note } from './night.js';
import { createSource, get } from './source.js';
import { SIGNS, bestDays, isSpring, parseSpring, signsAt } from './spring.js';

const box = document.getElementById('spring');
const source = createSource({ load: get('printemps.json', (text) => parseSpring(JSON.parse(text))), every: 24 * 3600 });
const season = () => isSpring(new Date());
const warmSpring = warmer(source);
/** Hors saison, rien n'est lu et la carte reste vide. */
export const warm = async () => { if (season()) await warmSpring(); };
const view = createView([source], () => paint(box, () => (season() ? [el('div', { class: 'head' }, el('h2', {}, tr('Signes du printemps'))), ...content()] : [])));
export const show = (visible) => view(visible && season());

/** « 16 avril – 15 mai » */
export const daysText = (days) => shown(new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' }).formatRange(...days));
export const signName = (key) => tr(SIGNS.find(([one]) => one === key)[1]);

function content() {
  const { data, failing } = source.state;
  if (!data) return [failing ? trouble(source, 'printemps', tr('Les signes du printemps sont indisponibles pour le moment.')) : waiting(tr('Lecture…'), 300)];
  const { now, soon } = signsAt(data, periodOf(new Date()), ...HOME);
  const list = (title, keys) => (keys.length ? [el('h3', {}, title), facts(keys.map((key) => [signName(key), tr('surtout {when}', { when: daysText(bestDays(data[key], ...HOME)) })]))] : []);
  return [...list(tr('En ce moment'), now), ...list(tr('Bientôt'), soon), ...(now.length || soon.length ? [] : [el('p', {}, tr('Aucun signe attendu ici dans le prochain mois.'))]),
    note(tr('Moyenne de 2021 à 2026, sur environ 55 km autour d’ici, et non les observations d’aujourd’hui.')),
    note(tr('Regarde sans cueillir : la sanguinaire du Canada est une espèce vulnérable à la récolte.')),
    note(tr('Source : iNaturalist, publié par GBIF, données simplifiées, licence CC BY-NC 4.0.')),
    el('p', {}, el('a', { href: '#radar/printemps' }, tr('Voir les signes du printemps sur la carte')))];
}
