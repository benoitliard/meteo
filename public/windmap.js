// Vent, température, nuages, courant et glaces prévus, et neige au sol : heures offertes, grilles lues une à une, et lecture animée. Sans dessin.
import { packAir } from './airmap.js';
import { parseAuroraView } from './aurora.js';
import { YEAR, parseDark } from './dark.js';
import { DEPTH_YEAR, parseDepth } from './depth.js';
import { PERIODS, parseBirds, periodOf } from './birds.js';
import { coverTimesUrl, coverUrl, packCover, parseCoverTimes } from './cover.js';
import { FLOW_BYTES } from './flow.js';
import { packSea } from './sea.js';
import { FINE, WIDE, addSnow, packTotal, parseRun, planSnow, snowParts, snowTimes } from './snowfall.js';
import { WEEKS, parseSpring } from './spring.js';
import { readSatellite, readSatelliteTimes } from './satellite.js';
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
/** Température, nuages, fumée, vagues ou eau : le navigateur lit Environnement Canada. */
const createField = (pack) => (spec) => (changed) => createTimeline(changed, {
  life: LIFE,
  readTimes: get(() => coverTimesUrl(spec), (xml) => parseCoverTimes(xml, seconds())),
  async readGrid(run, t, signal) {
    const response = await fetch(coverUrl(spec, run, t), { signal });
    if (!response.ok) throw new Error(`réponse ${response.status}`);
    return pack(spec, await response.arrayBuffer());
  },
});
export const createAir = createField(packAir);
export const createSea = createField(packSea);

/** Neige à venir : des totaux de deux modèles, ajoutés et retranchés. La première montrée est à deux jours. */
export function createSnowfall(changed) {
  const plans = new Map(); // début du total -> plan ; le dernier et le précédent, qu'une page lit peut-être encore
  const totals = new Map(); // « couche calcul heure » -> lecture : deux heures voisines partagent les mêmes totaux
  const readRun = (spec) => get(coverTimesUrl(spec), parseRun);
  const total = ({ spec, run, t }, signal) => {
    const key = `${spec.layer} ${run} ${t}`;
    if (!totals.has(key)) {
      totals.set(key, fetch(coverUrl(spec, run, t), { signal }).then(async (response) => {
        if (!response.ok) throw new Error(`réponse ${response.status}`);
        return packTotal(spec, await response.arrayBuffer());
      }).catch((error) => { totals.delete(key); throw error; }));
    }
    return totals.get(key);
  };
  return createTimeline(changed, {
    life: LIFE, start: (times) => times.findLast((t) => t <= seconds() + 48 * HOUR) ?? times[0],
    async readTimes(signal) {
      const [fine, wide] = await Promise.all([readRun(FINE)(signal), readRun(WIDE)(signal).catch(() => null)]);
      const fresh = planSnow(fine, wide, seconds());
      // Un même début garde son plan : sinon, des grilles de deux calculs se mêleraient. Le modèle mondial peut seulement s'y ajouter.
      const known = plans.get(fresh.from);
      if (!known) { plans.set(fresh.from, fresh); totals.clear(); } else if (!known.wide && fresh.wide && fresh.fine === known.fine) known.wide = fresh.wide;
      for (const from of [...plans.keys()].slice(0, -2)) plans.delete(from);
      return { run: fresh.from, times: snowTimes(plans.get(fresh.from)) };
    },
    async readGrid(run, t, signal) {
      const parts = snowParts(plans.get(run), t);
      return addSnow(await Promise.all(parts.map(async (part) => ({ values: await total(part, signal), sign: part.sign }))));
    },
  });
}
const masks = new Map(); // couche -> grille qui dit où elle a un sens
/** Glaces ou neige : le navigateur lit Environnement Canada. `past` : une analyse décrit une heure déjà passée. */
export const createCover = (spec, past = false) => (changed) => createTimeline(changed, {
  life: LIFE, past,
  readTimes: get(() => coverTimesUrl(spec), (xml) => parseCoverTimes(xml, seconds())),
  async readGrid(run, t, signal) {
    const read = async (name) => {
      const response = await fetch(coverUrl(spec, run, t, name), { signal });
      if (!response.ok) throw new Error(`réponse ${response.status}`);
      return response.arrayBuffer();
    };
    const mask = masks.get(spec) ?? await read(spec.mask);
    const grid = packCover(spec, await read(), mask);
    masks.set(spec, mask); // la rive ne bouge pas : une seule lecture, gardée seulement si elle est valide
    return grid;
  },
});

/** Satellite et foudre : des images déjà prises, au lieu de grilles. */
export const createSatellite = (changed) => createTimeline(changed, { life: 3 * HOUR, past: true, readTimes: readSatelliteTimes, readGrid: readSatellite });

/** Aurores : une seule heure, la NOAA ne prévoit pas plus loin sur cette carte. */
export function createAurora(changed) {
  let view = null;
  const read = get('api/aurora', parseAuroraView);
  return createTimeline(changed, { life: HOUR, readTimes: async (signal) => { view = await read(signal); return { run: view.t, times: [view.t] }; }, readGrid: async () => view.grid });
}

/** Ciel noir : une seule image par an. L'année sert d'heure. */
export const createDark = (changed) => createTimeline(changed, { life: Infinity, past: true, readTimes: async () => ({ run: 1, times: [YEAR] }), readGrid: async (run, t, signal) => get('ciel.json', (text) => parseDark(JSON.parse(text)))(signal) });
/** Profondeur : une seule grille, la même toute l'année. */
export const createDepth = (changed) => createTimeline(changed, { life: Infinity, past: true, readTimes: async () => ({ run: 1, times: [DEPTH_YEAR] }), readGrid: async (run, t, signal) => get('profondeur.json', (text) => parseDepth(JSON.parse(text)))(signal) });

let birds = null; // un seul fichier pour toute l'année
const readBirds = (signal) => (birds ??= get('oiseaux.json', (text) => parseBirds(JSON.parse(text)))(signal).catch((error) => { birds = null; throw error; }));
/** Oiseaux : le rang de la période sert d'heure. La première montrée est celle d'aujourd'hui. */
export const createBirds = (changed, ready) => createTimeline(changed, {
  life: Infinity, past: true, start: () => periodOf(new Date()),
  readTimes: async (signal) => { ready((await readBirds(signal)).birds); return { run: 1, times: PERIODS }; },
  readGrid: async (run, period, signal) => ({ period, birds: (await readBirds(signal)).birds }),
});

let spring = null; // un seul fichier pour la saison
const readSpring = (signal) => (spring ??= get('printemps.json', (text) => parseSpring(JSON.parse(text)))(signal).catch((error) => { spring = null; throw error; }));
/** Signes du printemps : comme les oiseaux, mais de mars à juin. */
export const createSpring = (changed, ready) => createTimeline(changed, {
  life: Infinity, past: true, start: () => periodOf(new Date()),
  readTimes: async (signal) => { ready(await readSpring(signal)); return { run: 1, times: WEEKS }; },
  readGrid: async (run, period, signal) => ({ period, signs: await readSpring(signal) }),
});

function createTimeline(changed, { readGrid, readTimes, life, past = false, start = null }) {
  const grids = new Map(); // « calcul heure » -> octets ; en mémoire seulement
  const pending = new Map();
  let shown = null; // { run, t }
  let chosen = false; // heure choisie par la personne ; sinon, l'heure en cours
  let wanted = null; // heure demandée, pas encore lue
  let failed = false;
  let playing = false;
  let timer = null;

  const keyOf = (run, t) => `${run} ${t}`;
  const current = (list) => { if (past) return list; const now = seconds(); return list.filter((t) => t > now - HOUR / 2); };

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
      const t = chosen && times.includes(shown?.t) ? shown.t : start ? start(times) : past ? times.at(-1) : times[0];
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
