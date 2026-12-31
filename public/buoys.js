// Bouées du Saint-Laurent : Pêches et Océans Canada, par l'Observatoire global du Saint-Laurent. Sans DOM : importé aussi par les tests.
// La source refuse les serveurs, mais permet la lecture par un navigateur.
import { PLACES } from './map.js';

const COLUMNS = ['station_id', 'time', 'longitude', 'latitude', 'WSPD_01', 'GSPD_01', 'WDIR_01', 'DRYT_01', 'TE90_01', 'VTDH_01', 'VMXL_01'];
/** Dernière mesure de chaque bouée depuis un an : elles sont retirées chaque hiver. */
export const buoysUrl = (now) => `https://erddap.ogsl.ca/erddap/tabledap/mpoPmzaVikingBuoysTimeseries.json?${COLUMNS.join()}&time%3E=${new Date(Math.floor(now / 86400 - 365) * 86400_000).toISOString().replace('.000', '')}&orderByMax(%22station_id,time%22)`;
export const BUOY_FRESH = 6 * 3600; // s : au-delà, la mesure ne dit plus l'état de la mer

/** Vent en km/h, `from` en degrés, températures en °C, vagues en m. D'amont en aval. */
export function parseBuoys(text) {
  const { table } = JSON.parse(text);
  if (!Array.isArray(table?.rows) || table.columnNames?.join() !== COLUMNS.join()) throw new Error('réponse inattendue');
  return table.rows.flatMap(([id, time, lon, lat, ...values]) => {
    const t = Date.parse(time) / 1000;
    if (typeof id !== 'string' || !Number.isFinite(t) || typeof lon !== 'number' || typeof lat !== 'number') return [];
    // Aucun contrôle de qualité à la source : une valeur impossible est écartée.
    const within = (i, low, high, times = 1) => (typeof values[i] === 'number' && values[i] >= low && values[i] <= high ? values[i] * times : null);
    return [{ id, t, at: [lon, lat], wind: within(0, 0, 60, 3.6), gust: within(1, 0, 80, 3.6), from: within(2, 0, 360), air: within(3, -40, 45), water: within(4, -2.5, 30), waves: within(5, 0, 20), highest: within(6, 0, 35) }];
  }).sort((a, b) => a.at[0] - b.at[0]);
}
/** Ville de la carte la plus proche : le code d'une bouée ne dit rien au public. */
export function nearestTown([lon, lat]) {
  const away = ([, x, y]) => Math.hypot((x - lon) * Math.cos(lat * Math.PI / 180), y - lat) * 111.2;
  const town = PLACES.reduce((best, one) => (away(one) < away(best) ? one : best));
  return { name: town[0], km: Math.round(away(town)) };
}
