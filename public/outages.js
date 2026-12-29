// Pannes d'électricité en cours, selon Hydro-Québec. Sans DOM : importé aussi par le serveur et par les tests.
import { kmBetween } from './energy.js';

export const OUTAGE_SITE = 'https://infopannes.hydroquebec.com/';
export const NEAR = 15; // km
const OLD = 3600; // s : la source refait sa liste toutes les 15 minutes. Plus vieille, elle ne dit plus rien.

/** Codes documentés par Hydro-Québec. Un code absent d'ici reste inconnu : rien n'est deviné. */
export const STATES = { A: 'travaux assignés', L: 'équipe au travail', R: 'équipe en route' };
export const CAUSES = [
  [[11, 12, 13, 14, 15, 58, 70, 72, 73, 74, 79], 'bris d’équipement'], [[21, 22, 24, 25, 26], 'mauvais temps'],
  [[31, 32, 33, 34, 41, 42, 43, 44, 54, 55, 56, 57], 'accident ou incident'], [[51], 'végétation'], [[52, 53], 'animal'],
];

/** `t` : heure de la liste. Chaque panne : { at, clients, since, until, state, cause }. */
export function parseOutageView(text) {
  const view = JSON.parse(text);
  if (!Number.isFinite(view?.t) || !Array.isArray(view.list)) throw new Error('réponse inattendue');
  return view;
}
/** La liste, ou null si elle est trop vieille pour dire « aucune panne ». */
export const currentOutages = (view, now) => (view && now - view.t < OLD ? view.list : null);
export const outagesNear = (list, at, most = NEAR) => list.map((one, key) => ({ ...one, key, away: kmBetween(at, one.at) })).filter(({ away }) => away <= most).sort((a, b) => a.away - b.away);
export const customers = (list) => list.reduce((sum, { clients }) => sum + clients, 0);
/** Gravité selon les clients sans courant autour d'ici : mêmes seuils que Météo simple. */
export const toneOf = (clients) => (clients >= 5000 ? 'red' : clients >= 500 ? 'orange' : clients > 0 ? 'yellow' : 'green');
/** Le même signal pour tout le Québec, ou null un jour ordinaire. Nos seuils : 50 000 clients font environ 1 % du Québec ; le verglas d'avril 2023 en a touché 1,1 million, la tempête de Noël 2022, 380 000. */
export const provinceTone = (clients) => (clients >= 200000 ? 'red' : clients >= 50000 ? 'orange' : clients >= 10000 ? 'yellow' : null);
export const outageFeatures = (list) => ({ type: 'FeatureCollection', features: list.map(({ at, clients }, key) => ({ type: 'Feature', properties: { key, clients }, geometry: { type: 'Point', coordinates: at } })) });
