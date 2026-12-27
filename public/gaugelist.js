// Stations du Québec suivies par l'app, et états publiés par Vigilance. Sans DOM : le serveur s'en sert aussi.
/** La première est en amont de la ville : une montée peut s'y voir plus tôt. */
export const STATIONS = {
  '051305': { name: 'Rivière du Gouffre, à Saint-Urbain', note: 'Cette station est en amont de Baie-Saint-Paul.', page: 'https://vigilance.geo.securite.gouv.qc.ca/stations/886' },
  '051502': { name: 'Rivière Malbaie, à Clermont', note: null, page: 'https://vigilance.geo.securite.gouv.qc.ca/stations/149' },
};
/** État publié -> vrai s'il faut le remarquer. */
export const STATES = { 'État normal': false, 'En surveillance': true, 'Inondation mineure': true, 'Inondation moyenne': true, 'Inondation majeure': true };

const finite = (value) => (Number.isFinite(value) ? value : null);
export function parseGaugeView(text) {
  const { at, stations } = JSON.parse(text);
  if (!Number.isFinite(at) || !Array.isArray(stations)) throw new Error('réponse inattendue');
  return { at, stations: stations.filter((one) => one?.id in STATIONS && Number.isFinite(one.ts)).map(({ id, ts, level, flow, state, before }) => ({
    id, ts, level: finite(level), flow: finite(flow), state: state in STATES ? state : null,
    before: Number.isFinite(before?.level) && Number.isFinite(before.t) ? before : null,
  })) };
}
