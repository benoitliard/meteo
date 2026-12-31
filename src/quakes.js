// Séismes, copie de secours : le flux de 30 jours de Séismes Canada, quand son service de données est en panne.
// Le navigateur lit d'abord le service lui-même. Il ne peut pas lire ce flux : la source ne l'autorise pas aux autres sites. Le flux n'a pas les dynamitages.
import { QUAKES_LONGEST } from '../public/quakes.js';
import { download } from './rivers.js';

const EVERY = 30 * 60_000;
export const FEED_URL = 'https://www.earthquakescanada.nrcan.gc.ca/cache/earthquakes/canada-30.xml';
const plain = (text) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');

/** QuakeML -> lignes au format « text » du service, pour le Québec et ses environs. */
export function quakeRows(xml) {
  const events = xml.match(/<event [\s\S]*?<\/event>/g) ?? [];
  const rows = events.flatMap((event) => {
    const value = (name) => new RegExp(`<${name}>\\s*<value>([^<]*)</value>`).exec(event)?.[1].trim() ?? '';
    const row = [/publicID="smi:local\/(\w+)"/.exec(event)?.[1] ?? '', value('time'), value('latitude'), value('longitude'), value('depth'), '', value('mag'), plain(/<text>([^<]*)<\/text>/.exec(event)?.[1] ?? '')];
    if (!row[1] || !row[2] || !row[3] || !row[7] || row.some((cell) => /[|\n]/.test(cell))) return [null];
    const [lat, lon] = [Number(row[2]), Number(row[3])];
    return lat >= 44 && lat <= 63 && lon >= -80 && lon <= -56 ? [row.join('|')] : [];
  });
  const known = rows.filter(Boolean);
  if (!known.length || rows.length - known.length > events.length * 0.1) throw new Error('séismes illisibles');
  return known;
}

export function createQuakeFeed({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let known = null; // { t: dernière mise à jour du flux par la source, rows }
  async function refresh() {
    try {
      let t = NaN;
      const body = await download(fetcher, FEED_URL, { timeout: 30_000, limit: 3_000_000, type: 'text/xml', check: (headers) => {
        t = Date.parse(headers.get('last-modified') ?? '') / 1000;
        if (!(t <= clock() + 600)) throw new Error('date du flux inconnue');
      } });
      known = { t, rows: quakeRows(body.toString('utf8')) };
    } catch (error) { log.error('Séismes, copie de secours :', error.message); }
  }
  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, EVERY);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 6000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view: () => (known && clock() - known.t < QUAKES_LONGEST ? known : null),
  };
}
