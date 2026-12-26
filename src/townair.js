// Stations météo de la Ville, au quai et en montagne, lues pour tous les visiteurs.
// La Ville ne dit pas l'heure de la mesure. Seul un changement prouve que la station vit : l'app garde l'heure du dernier.
import { download } from './rivers.js';

export const AIR_PAGE = 'https://www.baiesaintpaul.com/securite/surveillance-hydrometeo/stations-meteorologiques';
const WHARF = 'station-quai';
/** Liste fixe. La station du centre-ville n'y est pas : elle est muette, et la station de l'app mesure déjà la ville. */
const MOUNTAIN = ['seminaire-lac-a-foin', 'lac-double', 'grands-jardins'];
const sourceOf = (id) => (id === WHARF ? 'wharf-air' : `air-${id}`);
const EVERY = 5 * 60_000; // la Ville annonce une mesure toutes les cinq minutes
const TIMEOUT = 60_000;
const LIMIT = 1_000_000; // la page fait 160 ko

const LIMITS = { temp: [-50, 45], feels: [-70, 60], low: [-50, 45], high: [-50, 45], wind: [0, 250], from: [0, 360], humidity: [1, 100] };

/** { temp, feels, low, high } en °C, wind en km/h, from en degrés, humidity en %. Une valeur absente ou impossible devient null. */
export function parseStationAir(html, id = WHARF) {
  const card = html.split(/(?=<div class="c-rubric-card \|\| js-accordion")/).find((part) => part.includes(`id="accordion-${id}"`));
  if (!card) throw new Error('station absente de la page');
  const read = (pattern, name) => {
    const found = pattern.exec(card)?.[1];
    const [low, high] = LIMITS[name];
    return found !== undefined && Number(found) >= low && Number(found) <= high ? Number(found) : null;
  };
  const extreme = (label) => new RegExp(`<strong>\\s*(-?\\d{1,3}(?:\\.\\d+)?) °C</strong>\\s*<span>${label}\\.`);
  const air = {
    temp: read(/c-weather__temperature">\s*(-?\d{1,3}(?:\.\d+)?) °C/, 'temp'),
    feels: read(/c-weather__feels-like">\s*Ressenti : (-?\d{1,3}(?:\.\d+)?) °C/, 'feels'),
    low: read(extreme('Min'), 'low'),
    high: read(extreme('Max'), 'high'),
    wind: read(/detail-value">\s*(\d{1,3}(?:\.\d+)?) km\/h/, 'wind'),
    from: read(/detail-meta">\s*Direction [A-Z]{1,3} (\d{1,3}(?:\.\d+)?) °/, 'from'),
    humidity: read(/detail-value">\s*(\d{1,3}(?:\.\d+)?) %/, 'humidity'),
  };
  // Une station muette affiche 0 partout, comme celle du centre-ville le 25 décembre 2026. L'humidité n'est jamais nulle.
  if (air.humidity === null || air.temp === null || air.wind === null) throw new Error('station muette');
  return air;
}

export function createTownAir(store, { worker = '', fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  /** Une station muette n'arrête pas les autres. */
  function save(id, html) {
    const source = sourceOf(id);
    try {
      const air = parseStationAir(html, id);
      const { since, ...before } = store.tide(source);
      const same = since !== undefined && Object.keys(air).every((name) => air[name] === before[name]);
      store.saveTide(source, { ...air, since: same ? since : clock() });
      store.sourceResult(source, clock(), null);
    } catch (error) { fail(id, error); }
  }
  function fail(id, error) {
    log.error(`Météo de la Ville (${id}) :`, error.message);
    store.sourceResult(sourceOf(id), clock(), error.message);
  }

  async function refresh() {
    const all = [WHARF, ...MOUNTAIN];
    try {
      const body = await download(fetcher, worker ? `${worker}/stations-meteo` : AIR_PAGE, { timeout: TIMEOUT, limit: LIMIT, type: 'text/html' });
      const html = body.toString('utf8');
      for (const id of all) save(id, html);
    } catch (error) {
      for (const id of all) fail(id, error);
    }
  }

  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 1000); },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}

/** `read` : dernière lecture réussie de la page. `since` : dernier changement d'une valeur. */
function stationView(store, id) {
  const { since, ...air } = store.tide(sourceOf(id));
  const { ok, failing } = store.source(sourceOf(id));
  return { air: since === undefined ? null : air, since: since ?? null, read: ok, failing };
}
export const wharfAirView = (store, now = Math.floor(Date.now() / 1000)) => ({ now, ...stationView(store, WHARF) });
export const mountainView = (store, now = Math.floor(Date.now() / 1000)) => ({ now, stations: MOUNTAIN.map((id) => ({ id, ...stationView(store, id) })) });
