// Vent et courant prévus : heures offertes, grilles lues une à une, et lecture animée. Sans dessin.
import { FLOW_BYTES } from './flow.js';
import { createSource, get } from './source.js';
import { GRID_BYTES, WIND_TIMES_URL, packWind, parseTiff, parseWindTimes, windUrl } from './wind.js';

const HOUR = 3600;
const STEP = 900; // ms par heure de prévision
const LIFE = 24 * HOUR; // un calcul plus vieux n'est plus montré
const LATE = 40_000; // ms
const seconds = () => Date.now() / 1000;

/** Grille gardée par notre serveur, ou null. */
async function relayed(url, bytes, signal, timeout) {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) });
  const grid = response.ok ? new Int8Array(await response.arrayBuffer()) : null;
  return grid?.length === bytes ? grid : null;
}

async function readWind(run, t, signal) {
  try {
    const grid = await relayed(`api/wind/${run}/${t}.bin`, GRID_BYTES, signal, 8000);
    if (grid) return grid;
  } catch (error) { if (signal.aborted) throw error; }
  // Notre serveur n'a pas cette heure : le navigateur lit Environnement Canada.
  const [speeds, directions] = await Promise.all(['Speed', 'Dir'].map(async (kind) => {
    const response = await fetch(windUrl(kind, run, t), { signal });
    if (!response.ok) throw new Error(`réponse ${response.status}`);
    return parseTiff(await response.arrayBuffer());
  }));
  return packWind(speeds, directions);
}

async function readFlow(run, t, signal) {
  const grid = await relayed(`api/current/${run}/${t}.bin`, FLOW_BYTES, signal, LATE);
  if (!grid) throw new Error('grille absente');
  return grid;
}

/** `changed` est appelé après chaque changement visible. */
export const createWind = (changed) => createTimeline(changed, {
  readGrid: readWind, life: LIFE,
  readTimes: (signal) => get('api/wind', JSON.parse)(AbortSignal.timeout(5000)).catch(() => get(WIND_TIMES_URL, parseWindTimes)(signal)),
});
/** Le calcul est nommé par sa première heure ; ses heures à venir disent seules s'il sert encore. */
export const createFlow = (changed) => createTimeline(changed, { readGrid: readFlow, life: Infinity, readTimes: get('api/current', JSON.parse) });

function createTimeline(changed, { readGrid, readTimes, life }) {
  const grids = new Map(); // « calcul heure » -> Int8Array ; en mémoire seulement
  const pending = new Map();
  let shown = null; // { run, t }
  let chosen = false; // heure choisie par la personne ; sinon, l'heure en cours
  let wanted = null; // heure demandée, pas encore lue
  let failed = false;
  let playing = false;
  let timer = null;

  const keyOf = (run, t) => `${run} ${t}`;
  const current = (list) => { const now = seconds(); return list.filter((t) => t > now - HOUR / 2); };

  function fetchGrid(run, t) {
    const key = keyOf(run, t);
    if (grids.has(key)) return Promise.resolve();
    if (!pending.has(key)) {
      pending.set(key, readGrid(run, t, AbortSignal.timeout(LATE)).then((grid) => { grids.set(key, grid); }).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  }

  // La lecture réussit seulement si la grille à montrer arrive aussi.
  const source = createSource({
    every: 10 * 60, timeout: 45,
    async load(signal) {
      const { run, times: all } = await readTimes(signal);
      const times = current(all);
      if (!times.length || seconds() - run > life) throw new Error('prévision trop ancienne');
      const t = chosen && times.includes(shown?.t) ? shown.t : times[0];
      await fetchGrid(run, t);
      // La personne a pu choisir une autre heure pendant la lecture ; un nouveau calcul remplace quand même l'ancien.
      if (shown?.run !== run || !chosen) shown = { run, t };
      for (const key of grids.keys()) if (!key.startsWith(`${run} `)) grids.delete(key);
      return { run, times };
    },
  });
  source.subscribe(() => changed());

  async function choose(t) {
    const { run } = source.state.data ?? {};
    if (!run) return false;
    chosen = true;
    wanted = t;
    changed();
    let read = true;
    try { await fetchGrid(run, t); } catch { read = false; }
    if (wanted !== t) return false; // une autre heure a été demandée depuis
    wanted = null;
    failed = !read;
    if (read && source.state.data.run === run) shown = { run, t };
    changed();
    return read;
  }

  function stop() {
    playing = false;
    clearTimeout(timer);
  }
  async function next() {
    const { times } = source.state.data;
    const t = times[(times.indexOf(shown.t) + 1) % times.length];
    const started = Date.now();
    const read = await choose(t);
    if (!playing) return;
    if (!read) { stop(); changed(); return; }
    timer = setTimeout(next, Math.max(0, STEP - (Date.now() - started)));
  }

  return {
    source,
    times: () => source.state.data?.times ?? [],
    /** { run, t, grid } affiché, ou null */
    shown: () => {
      const grid = shown && seconds() - shown.run < life ? grids.get(keyOf(shown.run, shown.t)) : null;
      return grid ? { ...shown, grid } : null;
    },
    get wanted() { return wanted; },
    get failed() { return failed; },
    get playing() { return playing; },
    choose(t) { stop(); return choose(t); },
    toggle() {
      if (playing) stop(); else if (shown) { playing = true; next(); }
      changed();
    },
    stop,
  };
}
