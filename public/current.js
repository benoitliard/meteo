// Lecture du courant à un instant donné, et température prévue de l'eau. Sans DOM : importé aussi par le serveur et par les tests.
export const POINT = [47.42, -70.44]; // entre Cap-aux-Corbeaux et L'Isle-aux-Coudres
export const SLACK = 0.25; // m/s : en dessous, le sens ne veut plus rien dire
export const OLD_WATER = 2 * 3600; // s : au-delà, la mesure de température est ancienne
const HOUR = 3600;
const STEP = HOUR;
const EBB = 35 * Math.PI / 180; // devant Cap-aux-Corbeaux, le courant descendant va vers le nord-est
/** Vitesse le long du chenal : positive quand le courant descend vers le golfe. */
const along = ([, x, y]) => x * Math.sin(EBB) + y * Math.cos(EBB);

/** Heures où le courant change de sens, entre deux heures voisines du modèle. */
function slacks(points) {
  return points.slice(1).flatMap((point, i) => {
    const [from, to] = [along(points[i]), along(point)];
    if (point[0] - points[i][0] > 1.5 * STEP || from === 0 || from * to > 0) return [];
    return [points[i][0] + (from / (from - to)) * (point[0] - points[i][0])];
  });
}

/**
 * points : [[heure en s, m/s vers l'est, m/s vers le nord], ...]
 * null si la prévision ne couvre pas cet instant. direction : degrés, vers où va l'eau.
 */
export function currentState(points, now) {
  const i = points.findIndex(([t]) => t > now);
  if (i < 1 || points[i][0] - points[i - 1][0] > 1.5 * STEP) return null;
  const [before, after] = [points[i - 1], points[i]];
  const share = (now - before[0]) / (after[0] - before[0]);
  const here = [now, ...[1, 2].map((k) => before[k] + share * (after[k] - before[k]))];
  const speed = Math.hypot(here[1], here[2]);
  const [slack = null, following = Infinity] = slacks(points).filter((t) => t > now);
  // Le plus fort après l'étale. Sans l'étale suivante, la prévision s'arrête peut-être avant le maximum.
  const run = slack === null || following === Infinity ? [] : points.filter(([t]) => t > slack && t < following);
  const peak = run.length ? run.reduce((best, point) => (Math.hypot(point[1], point[2]) > Math.hypot(best[1], best[2]) ? point : best)) : null;
  return {
    speed,
    direction: (Math.atan2(here[1], here[2]) * 180 / Math.PI + 360) % 360,
    ebb: along(here) > 0,
    still: speed < SLACK,
    slack,
    peak: peak && { t: peak[0], speed: Math.hypot(peak[1], peak[2]), ebb: along(peak) > 0 },
  };
}

/** Modèle CIOPS-East d'Environnement Canada, à 0,5 m de profondeur, à l'heure ronde la plus proche. */
export function waterTempUrl(now = Date.now() / 1000) {
  const layer = 'CIOPS-East_2km_SeaWaterPotentialTemp_0.5m';
  const [lat, lon] = POINT;
  return `https://geo.weather.gc.ca/geomet?${new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetFeatureInfo', layers: layer, query_layers: layer, crs: 'EPSG:4326',
    bbox: [lat - 0.02, lon - 0.02, lat + 0.02, lon + 0.02].join(), width: 3, height: 3, i: 1, j: 1,
    info_format: 'application/json', time: new Date(Math.round(now / HOUR) * HOUR * 1000).toISOString().replace('.000', ''),
  })}`;
}

/** Kelvins -> { t, v } en °C. Une case sans eau vaut 1e20 : elle est refusée. */
export function parseWaterTemp(text) {
  const { time, value } = JSON.parse(text)?.features?.[0]?.properties ?? {};
  const [t, v] = [Date.parse(time) / 1000, value - 273.15];
  if (!Number.isFinite(t) || typeof value !== 'number' || !(v > -3 && v < 35)) throw new Error('aucune température');
  return { t, v };
}
