// Vent et météo au quai : station de la Ville, lue pour tous les visiteurs.
// La Ville ne dit pas l'heure de la mesure. Seul un changement prouve que la station vit : l'app garde l'heure du dernier.
import { download } from './rivers.js';

export const AIR_PAGE = 'https://www.baiesaintpaul.com/securite/surveillance-hydrometeo/stations-meteorologiques';
const SOURCE = 'wharf-air';
const EVERY = 5 * 60_000; // la Ville annonce une mesure toutes les cinq minutes
const TIMEOUT = 60_000;
const LIMIT = 1_000_000; // la page fait 160 ko

const LIMITS = { temp: [-50, 45], feels: [-70, 60], low: [-50, 45], high: [-50, 45], wind: [0, 250], from: [0, 360], humidity: [1, 100] };

/** { temp, feels, low, high } en °C, wind en km/h, from en degrés, humidity en %. Une valeur absente ou impossible devient null. */
export function parseWharfAir(html) {
  const card = html.split(/(?=<div class="c-rubric-card \|\| js-accordion")/).find((part) => part.includes('id="accordion-station-quai"'));
  if (!card) throw new Error('station du quai absente de la page');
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
  if (air.humidity === null || air.temp === null || air.wind === null) throw new Error('station du quai muette');
  return air;
}

export function createWharfAir(store, { worker = '', fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  async function refresh() {
    try {
      const body = await download(fetcher, worker ? `${worker}/stations-meteo` : AIR_PAGE, { timeout: TIMEOUT, limit: LIMIT, type: 'text/html' });
      const air = parseWharfAir(body.toString('utf8'));
      const { since, ...before } = store.tide(SOURCE);
      const same = since !== undefined && Object.keys(air).every((name) => air[name] === before[name]);
      store.saveTide(SOURCE, { ...air, since: same ? since : clock() });
      store.sourceResult(SOURCE, clock(), null);
    } catch (error) {
      log.error('Météo au quai :', error.message);
      store.sourceResult(SOURCE, clock(), error.message);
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
export function wharfAirView(store, now = Math.floor(Date.now() / 1000)) {
  const { since, ...air } = store.tide(SOURCE);
  const { ok, failing } = store.source(SOURCE);
  return { now, air: since === undefined ? null : air, since: since ?? null, read: ok, failing };
}
