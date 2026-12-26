// Vérifie les réponses de notre serveur. Un champ absent devient « inconnu », jamais une bonne nouvelle.
const list = (value) => (Array.isArray(value) ? value : []);
const stationsOf = (view) => {
  if (!Array.isArray(view?.stations)) throw new Error('réponse inattendue');
  return view.stations.filter((station) => station && typeof station.id === 'string');
};

export function parseWeather(text) {
  const view = JSON.parse(text);
  if (!view || typeof view !== 'object' || !('station' in view)) throw new Error('réponse inattendue');
  if (!view.station) return { ...view, station: null };
  const { history, day, station } = view;
  if (!day || !Array.isArray(history?.points) || !Number.isFinite(history.to - history.from) || !Number.isFinite(station.lastSeen)) {
    throw new Error('réponse incomplète');
  }
  const known = Object.fromEntries(['temp_c', 'feels_c', 'wind_kmh', 'wind_dir', 'gust_kmh', 'humidity', 'dewpoint_c', 'pressure_hpa', 'uv', 'rain_day_mm']
    .map((name) => [name, station[name] ?? null]));
  return { ...view, station: { ...station, ...known }, day: { ...day, pressureTrend: day.pressureTrend ?? null }, history: { ...history, rain: list(history.rain), stats: history.stats ?? {} } };
}

export function parseRivers(text) {
  const view = JSON.parse(text);
  return {
    ...view,
    now: view.now ?? null,
    levels: { ok: view.levels?.ok ?? null, failing: Boolean(view.levels?.failing ?? true) },
    stations: stationsOf(view).map((station) => ({
      ...station,
      title: station.title ?? 'Station sans nom',
      level: Number.isFinite(station.level) ? station.level : null,
      ts: Number.isFinite(station.ts) ? station.ts : null,
      tier: station.tier ?? 0,
      doubtful: Boolean(station.doubtful),
      out: Boolean(station.out),
      tide: Number.isFinite(station.tide) ? station.tide : null,
      thresholds: list(station.thresholds),
      notes: list(station.notes),
      daily: list(station.daily),
      readings: list(station.readings),
    })),
    cameras: list(view.cameras).filter((camera) => Number.isInteger(camera?.id)),
  };
}

export function parseWater(text) {
  const view = JSON.parse(text);
  if (!view?.current || !view.measured || !Number.isFinite(view.now)) throw new Error('réponse inattendue');
  const row = (size) => (point) => Array.isArray(point) && point.length === size && point.every(Number.isFinite);
  return {
    now: view.now,
    current: { points: list(view.current.points).filter(row(3)), failing: Boolean(view.current.failing) },
    measured: { point: row(2)(view.measured.point) ? view.measured.point : null, failing: Boolean(view.measured.failing) },
  };
}

const LATE = 20 * 60; // s sans lecture de la page de la Ville : trois lectures manquées
const FROZEN = 3 * 3600; // s sans aucun changement : la station est sans doute arrêtée
/** « frozen », « late », ou null si la mesure est à jour. La Ville ne publie pas l'heure de la mesure. */
export const airState = ({ since, read }, now) => (now - since > FROZEN ? 'frozen' : now - read > LATE ? 'late' : null);

function stationAir(view) {
  const time = (t) => (Number.isFinite(t) ? t : null);
  const known = ['temp', 'wind', 'humidity'].every((name) => Number.isFinite(view.air?.[name])) && Number.isFinite(view.since);
  const air = known ? Object.fromEntries(['temp', 'feels', 'low', 'high', 'wind', 'from', 'humidity'].map((name) => [name, time(view.air[name])])) : null;
  const read = time(view.read);
  return { air: read === null ? null : air, since: time(view.since), read };
}

export function parseWharfAir(text) {
  const view = JSON.parse(text);
  if (!view || !('air' in view) || !Number.isFinite(view.now)) throw new Error('réponse inattendue');
  return { now: view.now, ...stationAir(view) };
}

export function parseMountain(text) {
  const view = JSON.parse(text);
  if (!Number.isFinite(view?.now)) throw new Error('réponse inattendue');
  return { now: view.now, stations: stationsOf(view).map((station) => ({ id: station.id, ...stationAir(station) })) };
}

export function parseTides(text) {
  const view = JSON.parse(text);
  return {
    ...view,
    stations: stationsOf(view).map((station) => ({
      ...station, predicted: list(station.predicted), extremes: list(station.extremes), measured: list(station.measured),
    })),
  };
}
