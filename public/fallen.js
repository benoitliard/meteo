// Ce qui est vraiment tombé autour de Baie-Saint-Paul, selon Environnement Canada. Sans DOM : lu aussi par le serveur et les tests.
// La station du centre n'y est pas : son pluviomètre ne mesure pas la neige (0 mm pendant la tempête du 29 décembre 2026).
export const FALLEN_LIFE = 3 * 3600; // s
export const COLD = 2; // °C : à cette température ou moins, il peut neiger
/** Altitude en mètres, selon Environnement Canada. */
const HEIGHTS = { Charlevoix: 720, 'La Pocatière': 30, 'Cap-Tourmente': 5, 'Forêt Montmorency': 670 };
const NAMES = { 'La Pocatiere': 'La Pocatière', 'Foret Montmorency': 'Forêt Montmorency' };
const KINDS = ['snow', 'rain', 'mix'];
const within = (v, low, high) => (typeof v === 'number' && v >= low && v <= high ? v : null);
const pair = (values, low, high) => [0, 1].map((i) => within(values?.[i], low, high));

/** Réponse de meteosimple.org -> stations : { name, height, away, end, snow: { values: [24 h, 48 h], left, top: { t, v } }, water: { values, mostly } } */
export function parseFallen(text) {
  const { stations } = JSON.parse(text) ?? {};
  if (!Array.isArray(stations)) throw new Error('réponse inattendue');
  return stations.flatMap((one) => {
    const [away, end] = [within(one?.away, 0, 100), within(one?.end, 1e9, 1e10)];
    if (typeof one?.name !== 'string' || away === null || end === null) return [];
    const plain = one.name.replace(/ Rcs$/i, '');
    const name = NAMES[plain] ?? plain;
    const left = within(one.snow?.left, 0, 600);
    const [t, v] = [within(one.snow?.top?.t, 1e9, 1e10), within(one.snow?.top?.v, 0, 600)];
    const water = pair(one.water?.values, 0, 500);
    return [{
      name, height: HEIGHTS[name] ?? null, away, end,
      snow: left === null ? null : { values: pair(one.snow.values, -600, 600), left, top: t === null || v === null ? null : { t, v } },
      water: water[0] === null ? null : { values: water, mostly: KINDS.includes(one.water.mostly) ? one.water.mostly : null },
    }].filter(({ snow, water: fell }) => snow || fell);
  });
}
/** Les stations dont la mesure est encore bonne. */
export const currentFallen = (list, now) => (list ?? []).filter(({ end }) => now - end < FALLEN_LIFE);
/** Hausse de la couche en 48 h, à son plus haut : ce que le vent a emporté ensuite compte aussi. Null sans mesure au départ. */
export function riseOf({ values: [, change], left, top }) {
  return change === null ? null : Math.max(0, Math.max(left, top?.v ?? left) - (left - change));
}
