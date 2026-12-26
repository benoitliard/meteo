// Cycle de lecture d'une source : délai maximal, nouvel essai espacé, copie locale, pause hors de l'écran.
// Chaque source vit seule : sa panne ne touche aucune autre. Sans DOM obligatoire : importé aussi par les tests.
// Safari d'avant 2024 n'a pas ces deux aides : sans elles, le radar et le vent ne se liraient jamais.
AbortSignal.timeout ??= (ms) => { const late = new AbortController(); setTimeout(() => late.abort(new Error('délai dépassé')), ms); return late.signal; };
AbortSignal.any ??= (signals) => {
  const all = new AbortController();
  for (const signal of signals) { if (signal.aborted) all.abort(signal.reason); else signal.addEventListener('abort', () => all.abort(signal.reason), { once: true }); }
  return all.signal;
};
const TIMEOUT = 20; // s
const FIRST_RETRY = 15; // s, doublé à chaque échec
const LONGEST_RETRY = 5 * 60; // s
const SOON = 5; // s : écart minimal entre deux essais au retour du réseau ou de l'app

export class HttpError extends Error {
  constructor(status, retryAfter = null) {
    super(`réponse ${status}`);
    Object.assign(this, { status, retryAfter });
  }
}

/** Lecture HTTP ordinaire ; `parse` refuse tout contenu inattendu. Aucun en-tête no-cache : le cache du navigateur sert. */
export const get = (url, parse, fetcher = (...args) => fetch(...args)) => async (signal) => {
  const response = await fetcher(typeof url === 'function' ? url() : url, { signal });
  if (!response.ok) throw new HttpError(response.status, Number(response.headers.get('retry-after')) || null);
  return parse(await response.text());
};

/** Le stockage peut être refusé : y accéder lance alors une erreur. */
function localCopy() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

const sources = new Set(); // toutes, même inactives : chacune sait si l'app est cachée
function wakeAll() {
  const hidden = document.hidden;
  for (const source of sources) source.pause(hidden);
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', wakeAll);
  window.addEventListener('online', wakeAll);
}

/**
 * state : { data, at: heure de la dernière lecture réussie, failing, failures: échecs de suite, loading }
 * load(signal) rend les données ou lance une erreur. every, timeout : secondes.
 * stamp(data) : heure de publication ; une réponse plus ancienne ne remplace pas une plus récente.
 * keep(data) : faux pour ne pas garder de copie sur l'appareil.
 */
export function createSource({ key = null, load, every, timeout = TIMEOUT, stamp = null, keep = () => true }, {
  storage = localCopy(), clock = () => Date.now() / 1000, random = Math.random,
  setTimer = (...args) => setTimeout(...args), clearTimer = (id) => clearTimeout(id),
} = {}) {
  const state = { data: null, at: null, failing: false, failures: 0, loading: false };
  const listeners = new Set();
  let active = false;
  let paused = typeof document !== 'undefined' && document.hidden;
  let timer;
  let current = null; // lecture en cours
  let ended = Promise.resolve(); // fin de la lecture en cours
  let tried = -Infinity;
  let next = -Infinity;
  let held = -Infinity; // la source a demandé d'attendre jusque-là (Retry-After)

  try {
    const saved = key && JSON.parse(storage?.getItem(key) ?? 'null');
    if (saved?.data && saved.at <= clock() + 60) {
      Object.assign(state, { data: saved.data, at: saved.at });
      next = saved.at + every;
    }
  } catch { /* copie illisible : la source sera relue */ }

  function emit() {
    for (const listener of listeners) {
      try { listener(state); } catch (error) { console.warn('Affichage :', error); }
    }
  }

  function schedule() {
    clearTimer(timer);
    if (!active || paused || current) return;
    // Attente découpée : une horloge corrigée ou un appareil réveillé ne fige pas la source.
    const wait = Math.min(Math.max(0, next - clock()), LONGEST_RETRY);
    timer = setTimer(() => (clock() < next ? schedule() : run()), wait * 1000);
  }

  function accept(data) {
    if (data === null || data === undefined) throw new Error('réponse vide');
    const [fresh, known] = stamp && state.data ? [stamp(data), stamp(state.data)] : [];
    // Une réponse lente peut être plus ancienne que ce qui est affiché. Une date future ne bloque pas la suite.
    if (!(fresh < known && known <= clock() + 600)) state.data = data;
    Object.assign(state, { at: clock(), failing: false, failures: 0 });
    next = clock() + every;
    if (!key || !keep(state.data)) return;
    try { storage?.setItem(key, JSON.stringify({ at: state.at, data: state.data })); } catch { /* stockage plein ou refusé */ }
  }

  function refuse(error) {
    state.failures += 1;
    state.failing = true;
    const wait = Math.min(LONGEST_RETRY, FIRST_RETRY * 2 ** (state.failures - 1)) * (0.8 + 0.4 * random());
    held = clock() + Math.min(error?.retryAfter ?? 0, 3600);
    next = Math.max(clock() + wait, held);
  }

  const run = () => { ended = read(); return ended; };

  async function read() {
    clearTimer(timer);
    current?.abort(new Error('remplacée'));
    const mine = new AbortController();
    const early = !active;
    current = mine;
    tried = clock();
    state.loading = true;
    emit();
    const limit = setTimer(() => mine.abort(new Error('délai dépassé')), timeout * 1000);
    try {
      // La course protège aussi d'une lecture qui ignore le signal.
      const stopped = new Promise((_, reject) => { mine.signal.addEventListener('abort', () => reject(mine.signal.reason)); });
      const data = await Promise.race([load(mine.signal), stopped]);
      if (current === mine) accept(data);
    } catch (error) {
      // Un préchargement raté reste muet : l'ouverture de l'onglet refait un essai tout de suite.
      if (current === mine && (active || !early)) refuse(error);
      else if (current === mine && error?.retryAfter) { held = clock() + Math.min(error.retryAfter, 3600); next = held; }
    } finally {
      clearTimer(limit);
      if (current === mine) {
        current = null;
        state.loading = false;
        schedule();
        emit();
      }
    }
  }

  const source = {
    state,
    /** Tenue dès la première réponse : une donnée, même gardée sur l'appareil, ou un échec. */
    first: new Promise((resolve) => {
      const check = () => { if (state.data !== null || state.failing) resolve(); };
      listeners.add(check);
      check();
    }),
    subscribe(listener) { listeners.add(listener); },
    /** Une source inactive ne lit rien. */
    setActive(value) { active = value; schedule(); },
    /** Lit d'avance une source inactive, si sa donnée n'est plus fraîche. Se termine avec la lecture, sans jamais échouer. */
    warm() {
      if (current) return ended;
      return paused || clock() < next ? Promise.resolve() : run();
    },
    /** Appelé quand l'app est cachée ou revient, et au retour du réseau. */
    pause(value) {
      paused = value;
      if (!paused && state.failing && clock() - tried >= SOON) next = Math.max(held, Math.min(next, clock()));
      schedule();
    },
    /** Demandé par la personne. */
    retry() {
      if (current) return;
      next = Math.max(tried + SOON, held);
      schedule();
    },
    /** Les paramètres ont changé : la lecture en cours ne compte plus. */
    reload: run,
  };
  sources.add(source);
  return source;
}
