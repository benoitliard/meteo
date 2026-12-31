// Tendance sur 14 jours, lue sur meteosimple.org, le projet frère, pour que les deux sites donnent les mêmes chiffres. Une lecture par langue pour tous les visiteurs.
import { currentFortnight, parseTrend } from '../public/fortnight.js';
import { LANGS } from '../public/lang.js';
import { download } from './rivers.js';

const EVERY = 15 * 60_000;
export const trendUrl = (lang) => `https://meteosimple.org/${lang === 'fr' ? '' : `${lang}/`}api/quatorze/baie-saint-paul`;

export function createFortnight({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const known = new Map(); // langue -> { read, nodes }
  async function refresh() {
    for (const lang of LANGS) {
      try {
        const nodes = parseTrend((await download(fetcher, trendUrl(lang), { timeout: 30_000, limit: 100_000, type: 'application/json' })).toString('utf8'));
        known.set(lang, { read: clock(), nodes });
      } catch (error) { log.error(`Tendance sur 14 jours (${lang}) :`, error.message); }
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
    start: () => { timer = setTimeout(loop, 5000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view: (lang) => currentFortnight(known.get(lang), clock()),
  };
}
