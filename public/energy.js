// Essence et bornes : lignes courtes du serveur -> repères de la carte. Sans DOM : importé aussi par le serveur et par les tests.
const RADIANS = Math.PI / 180;
export function kmBetween([x1, y1], [x2, y2]) {
  const half = Math.sin((y2 - y1) * RADIANS / 2) ** 2 + Math.cos(y1 * RADIANS) * Math.cos(y2 * RADIANS) * Math.sin((x2 - x1) * RADIANS / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(half));
}

export const AROUND = 20; // km
/** Une liste absente reste « inconnue », jamais vide. */
export function parseEnergy(text) {
  const { date, gas, sites } = JSON.parse(text);
  if (!Array.isArray(gas) && !Array.isArray(sites)) throw new Error('réponse inattendue');
  return {
    date: date ?? null,
    gas: gas?.map(([lon, lat, brand, address, regular, premium, diesel]) => ({ at: [lon, lat], brand, address, regular, premium, diesel })) ?? null,
    sites: sites?.map(([lon, lat, name, address, fast, slow, power]) => ({ at: [lon, lat], name, address, fast, slow, power })) ?? null,
  };
}
const near = (list, at, most) => list.map((one) => ({ ...one, away: kmBetween(at, one.at) })).filter(({ away }) => away <= most);
/** Du moins cher au plus cher ; à prix égal, la plus proche d'abord. */
export const cheapest = (gas, at, most = AROUND) => near(gas.filter(({ regular }) => regular !== null), at, most).sort((a, b) => a.regular - b.regular || a.away - b.away);
export const nearest = (sites, at, most = 300) => near(sites, at, most).sort((a, b) => a.away - b.away);
export const nearestFast = (sites, at) => nearest(sites.filter(({ fast }) => fast > 0), at)[0] ?? null;

/** `key` relie un repère à sa ligne ; `price(v)` écrit un prix dans la langue de l'app. */
export function energyFeatures({ gas, sites }, price) {
  const point = (at, properties) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: at } });
  return { type: 'FeatureCollection', features: [
    ...(gas ?? []).map((one, i) => point(one.at, { kind: 'gas', key: `gas ${i}`, order: one.regular ?? 999, price: price(one.regular) })),
    ...(sites ?? []).map((one, i) => point(one.at, { kind: 'charger', key: `sites ${i}`, fast: one.fast > 0, order: -one.power })),
  ] };
}

/** Itinéraire vers un point : Plans chez Apple, Google Maps ailleurs. Sur un téléphone, le lien ouvre l'application. */
export function routeTo([lon, lat], agent = navigator.userAgent) {
  const to = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  return /iPhone|iPad|iPod|Macintosh/.test(agent) ? `https://maps.apple.com/?daddr=${to}` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}`;
}
