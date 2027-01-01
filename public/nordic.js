// Centres de ski de fond à moins de 60 km de Baie-Saint-Paul. Sans DOM : importé aussi par le serveur et par les tests.
// Liste : Ski de fond Québec, Tourisme Charlevoix, la Ville et la Sépaq. Positions : OpenStreetMap, au point de départ quand il y figure.
import { kmBetween } from './energy.js';
import { HOME } from './map.js';

const HOUR = 3600;
export const NORDIC_READ = 12 * HOUR; // plus vieille, notre lecture ne vaut plus rien
/** Âge permis selon la date que le centre donne. Au plus 6 jours : l'app nomme le jour de la semaine. */
export const NORDIC_LIFE = { dated: 36 * HOUR, edited: 6 * 24 * HOUR, planned: 24 * HOUR }; // `planned` : jusqu'à la fin du jour prévu
export const SEPAQ_SNOW = 'https://www.sepaq.com/fr/conditions-neige';

/** De la plus proche à la plus lointaine. */
export const CENTRES = [
  ['Centre éducatif Saint-Aubin', -70.5147, 47.4395, 'https://www.baiesaintpaul.com/loisirs-culture-et-vie-collective/installations-recreatives-et-plein-air/etats-des-sites'],
  ['Les Vallons des Éboulements', -70.3515, 47.5135, 'https://vallonsdeseboulements.com/conditions/'],
  ['Sentier des Caps de Charlevoix', -70.6283, 47.2798, 'https://www.sentierdescaps.com/ski-de-fond/'],
  ['Les Sources Joyeuses', -70.2159, 47.6268, 'https://lessourcesjoyeuses.com/'],
  ['Mont Grand-Fonds', -70.103, 47.771, 'https://montgrandfonds.com/fr/live'],
  ['Parc national des Grands-Jardins', -70.8284, 47.6873, 'https://www.sepaq.com/fr/destinations/parcs-nationaux/grands-jardins/activites/ski-nordique'],
  ['Parc du Mont-Sainte-Anne', -70.8866, 47.122, 'https://www.sepaq.com/fr/destinations/parc-mont-sainte-anne/activites/ski-fond'],
  ['Parc national des Hautes-Gorges-de-la-Rivière-Malbaie', -70.4293, 47.8547, 'https://www.sepaq.com/fr/destinations/parcs-nationaux/hautes-gorges-riviere-malbaie/activites/ski-fond'],
  ['Sentier de ski de fond Saint-Fidèle', -69.9947, 47.7374, 'https://www.facebook.com/StFidele/'],
].map(([name, lon, lat, url]) => ({ name, url, away: kmBetween(HOME, [lon, lat]) })).sort((a, b) => a.away - b.away);

/** L'état d'un centre, ou null s'il est trop vieux : un vieux « ouvert » ne s'affiche pas. */
export function nordicNow(state, now) {
  if (!state || !(now - state.read < NORDIC_READ)) return null;
  return state.kind === null || now - state.stated < NORDIC_LIFE[state.kind] ? state : null;
}
