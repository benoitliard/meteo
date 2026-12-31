// Montagnes de ski à moins de 120 km de Baie-Saint-Paul. Sans DOM : importé aussi par le serveur et par les tests.
// Positions : Wikidata (CC0), Ressources naturelles Canada et OpenStreetMap.
import { kmBetween } from './energy.js';
import { HOME } from './map.js';

const HOUR = 3600;
/** Page des caméras de la station : un lien seulement, les images sont à elle. */
export const CAMERA_PAGES = { 'Mont Grand-Fonds': 'https://montgrandfonds.com/fr/webcam' };
/** De la plus proche à la plus lointaine. */
export const MOUNTAINS = [
  ['Le Massif de Charlevoix', -70.61, 47.28, 'https://www.lemassif.com/fr'], ['Mont Grand-Fonds', -70.103, 47.771, 'https://montgrandfonds.com/fr/'],
  ['Mont-Sainte-Anne', -70.908, 47.074, 'https://mont-sainte-anne.com/'], ['Stoneham', -71.388, 47.03, 'https://ski-stoneham.com/'], ['Le Relais', -71.298, 46.937, 'https://www.skirelais.com/'],
  ['Mont Édouard', -70.283, 48.152, 'https://www.montedouard.com/'], ['Massif du Sud', -70.485, 46.614, 'https://massifdusud.com/'],
  ['Ski Saint-Raymond', -71.808, 46.912, 'https://villesaintraymond.com/ski-saint-raymond'], ['Mont-Bélu', -70.834, 48.321, 'https://www.montbelu.com/'], ['Mont Orignal', -70.587, 46.412, 'https://www.montorignal.com/'],
].map(([name, lon, lat, url]) => ({ name, at: [lon, lat], url, away: kmBetween(HOME, [lon, lat]) })).sort((a, b) => a.away - b.away);

/** De la mi-novembre à la fin d'avril. */
export function isSkiSeason(now) {
  const [month, day] = new Date((now - 5 * HOUR) * 1000).toISOString().slice(5, 10).split('-').map(Number);
  return month <= 4 || month === 12 || (month === 11 && day >= 15);
}
export const RUNS_FRESH = 12 * HOUR; // plus vieux, le compte ne vaut plus rien
/** Mot de la station -> notre texte. Un mot inconnu ne s'affiche pas. */
export const COVERS = {
  complète: 'couverture complète', excellente: 'couverture excellente', 'très bonne': 'très bonne couverture', bonne: 'bonne couverture',
  moyenne: 'couverture moyenne', partielle: 'couverture partielle', limitée: 'couverture limitée', faible: 'faible couverture',
};

/** Réponse du serveur -> montagnes complètes. `hills` null : hors saison. */
export function parseHills(text) {
  const { now, hour, weather, hills, nordic = {} } = JSON.parse(text);
  if (!Number.isFinite(now) || (hills !== null && hills?.length !== MOUNTAINS.length)) throw new Error('réponse inattendue');
  return { now, hour, weather, nordic, hills: hills && MOUNTAINS.map((one, i) => ({ ...hills[i], ...one })) };
}
/** Boîtes de la carte : neige tombée en 24 h selon la station, puis à venir d'ici 3 et 7 jours. La plus enneigée passe devant. */
export function hillFeatures(hills, label, words) {
  return { type: 'FeatureCollection', features: hills.map(({ name, at, soon, later, runs }, i) => {
    const rows = [runs?.snow ?? null, soon, later].map((v, k) => [words[k], label(v)]);
    return { type: 'Feature', properties: { kind: 'hill', key: `hill ${i}`, order: -(later ?? soon ?? -1), head: name, rows, icon: `hill ${name} ${rows.join()}` }, geometry: { type: 'Point', coordinates: at } };
  }) };
}
