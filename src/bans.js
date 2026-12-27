// Interdictions liées aux feux de forêt : Sécurité publique du Québec (CC-BY 4.0), tracés simplifiés. Une lecture pour tous les visiteurs.
import { kmBetween } from '../public/energy.js';
import { download } from './rivers.js';

const EVERY = 30 * 60_000;
const LIFE = 6 * 3600;
const BANS = { open: 'msp_interdiction_feu_ciel_ouvert_ifco', access: 'msp_interdiction_circuler_foret_icaf' };
export const banUrl = (kind) => `https://geoegl.msp.gouv.qc.ca/apis/wss/complet.fcgi?service=wfs&version=1.1.0&request=getfeature&typename=${BANS[kind]}&outputformat=geojson&srsName=epsg:4326`;
const FINE = 0.5; // km entre deux points gardés d'un contour

/** Sans mesure en place, la source publie un minuscule triangle nommé « AUCUNE ». Une liste vide ne prouve donc rien. */
export function parseBans(text, kind) {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features) || !features.length) throw new Error('aucune mesure lisible');
  return features.flatMap(({ properties, geometry }) => {
    if (/^\s*aucune\b/i.test(String(properties?.mes_prev ?? ''))) return [];
    const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
    const area = polygons.map((rings) => rings.map((ring) => {
      const kept = [];
      ring.forEach(([x, y], i) => {
        const point = [Number(x.toFixed(3)), Number(y.toFixed(3))];
        if (!kept.length || i === ring.length - 1 || kmBetween(kept.at(-1), point) >= FINE) kept.push(point);
      });
      return kept.length > 3 ? kept : ring; // une très petite zone garde son contour exact
    }).filter((ring) => ring.length > 3)).filter((rings) => rings.length);
    if (!area.length) throw new Error('contour illisible');
    return [{ kind, area }];
  });
}

export function createBans({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const known = {}; // sorte -> { at, bans }
  async function refresh() {
    let whole = true;
    for (const kind of Object.keys(BANS)) {
      try {
        const body = await download(fetcher, banUrl(kind), { timeout: 30_000, limit: 20_000_000, type: 'application/json' });
        known[kind] = { at: clock(), bans: parseBans(body.toString('utf8'), kind) };
      } catch (error) { whole = false; log.error(`Interdictions (${kind}) :`, error.message); }
    }
    return whole;
  }
  let timer;
  let stopped = false;
  async function loop() {
    const whole = await refresh();
    if (!stopped) timer = setTimeout(loop, whole ? EVERY : EVERY / 6);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 8000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    /** Les deux listes sont nécessaires : une seule ne permet pas de dire « aucune interdiction ». */
    view() {
      const lists = Object.keys(BANS).map((kind) => known[kind]);
      if (lists.some((one) => !one || clock() - one.at > LIFE)) return null;
      return { at: Math.min(...lists.map(({ at }) => at)), bans: lists.flatMap(({ bans }) => bans) };
    },
  };
}
