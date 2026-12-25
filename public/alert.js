// État d'une rivière face aux seuils officiels de la Ville. Sans DOM : les tests l'utilisent aussi.
export const OLD_LEVEL = 3 * 3600; // s : une crue peut monter vite ; au-delà, l'état est inconnu

/**
 * 'unknown' : pas de mesure récente, ou sonde en panne (`doubtful`), donc ni alerte ni bonne nouvelle.
 * 'out'     : station hors service, donc aucune alerte possible.
 * 'none'    : la Ville ne publie aucun seuil pour cette station.
 * 'alert'   : palier officiel atteint (`tier` sur `tiers`), 'below' : sous le premier palier.
 */
export function riverState(station, now) {
  if (station.out) return { kind: 'out' };
  if (station.doubtful || station.level === null || station.ts === null || now - station.ts > OLD_LEVEL) return { kind: 'unknown' };
  const official = station.thresholds.filter((t) => t.alert);
  if (!official.length) return { kind: 'none' };
  if (!station.tier) return { kind: 'below', next: official[0] };
  return { kind: 'alert', tier: station.tier, tiers: official.length, threshold: official[station.tier - 1] };
}

/** Stations en alerte, de la plus proche du dernier palier à la plus éloignée, puis stations à l'état inconnu. */
export function overview(stations, now) {
  const states = stations.map((station) => ({ station, state: riverState(station, now) }));
  const left = ({ state }) => state.tiers - state.tier;
  return {
    alerts: states.filter(({ state }) => state.kind === 'alert').sort((a, b) => left(a) - left(b)),
    unknown: states.filter(({ state }) => state.kind === 'unknown').map(({ station }) => station),
    out: states.filter(({ state }) => state.kind === 'out').length,
    below: states.filter(({ state }) => state.kind === 'below').length,
  };
}

const plain = (name) => name.toLowerCase().replace(/[^\p{L}]+/gu, ' ');

/** Le titre de la Ville omet parfois le cours d'eau. */
export const titleOf = ({ title, river }) => (!river || plain(title).includes(plain(river))
  ? title : `${river} – ${title.charAt(0).toLowerCase()}${title.slice(1)}`);

/**
 * La surveillance marche-t-elle ? Sans lecture récente et valide des niveaux, aucune alerte ne peut partir.
 * null : pas encore de réponse du serveur.
 */
export const WATCH_LIFE = 45 * 60; // s : trois lectures manquées
export function watching(view, now) {
  if (!view) return null;
  const { ok } = view.levels;
  return ok !== null && now - ok <= WATCH_LIFE && view.stations.some((station) => ['below', 'alert'].includes(riverState(station, now).kind));
}
