// Routes de Charlevoix : état de la chaussée, caméras, travaux et avertissements de Québec 511.
// Données ouvertes du ministère des Transports et de la Mobilité durable (CC-BY 4.0), lues pour tous les visiteurs. Tout reste en mémoire.
import { download, quebecTime } from './rivers.js';

const SOURCE = 'https://ws.mapserver.transports.gouv.qc.ca/swtq';
const EVERY = 5 * 60_000;
const TIMEOUT = 30_000;
const LIMIT = 3_000_000;
const LIFE = 2 * 3600; // s : un état plus vieux n'est plus montré
// Rive nord, de Beaupré à Baie-Sainte-Catherine, avec l'île aux Coudres. La rive sud et Tadoussac sont dehors.
const ZONE = [[-70.94, 46.98], [-70.6, 47.15], [-70.3, 47.33], [-69.9, 47.68], [-69.65, 48], [-69.66, 48.13], [-70.94, 48.13]];
const BOX = [Math.min(...ZONE.map(([, y]) => y)), Math.min(...ZONE.map(([x]) => x)), Math.max(...ZONE.map(([, y]) => y)), Math.max(...ZONE.map(([x]) => x))];
const REGION = 'Québec (Capitale-Nationale)';

export const roadsUrl = (layer) => `${SOURCE}?${new URLSearchParams({
  service: 'wfs', version: '2.0.0', request: 'getfeature', typename: `ms:${layer}`, srsname: 'EPSG:4326', bbox: `${BOX.join()},EPSG:4326`, outputformat: 'geojson',
})}`;

export function inZone([x, y]) {
  let inside = false;
  ZONE.forEach(([x1, y1], i) => {
    const [x2, y2] = ZONE.at(i - 1);
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  });
  return inside;
}

const clean = (value) => (typeof value === 'string' ? value.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/[ \t]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim() : '');
const both = (fr, en) => ({ fr: clean(fr), en: clean(en) || clean(fr) });
/** « 2026-12-25T04:46:41 » ou « 2026/12/28 08:00:00 », heure du Québec -> secondes, ou null */
const time = (value) => {
  const parts = /^(\d{4})[-/](\d\d)[-/](\d\d)[T ](\d\d):(\d\d)/.exec(value ?? '');
  return parts ? quebecTime(...parts.slice(1).map(Number)) : null;
};
const round = (point) => point.slice(0, 2).map((v) => Math.round(v * 1e4) / 1e4);
/** Lignes d'un tracé ; un point devient une ligne d'un seul point. */
function linesOf(geometry) {
  const { type, coordinates } = geometry ?? {};
  const lines = { Point: () => [[coordinates]], LineString: () => [coordinates], MultiLineString: () => coordinates }[type]?.() ?? [];
  return lines.filter((line) => line.length && line.every((point) => point.length >= 2 && point.every(Number.isFinite))).map((line) => line.map(round));
}

const PARSERS = {
  segments: ['conditions_routieres', (p, lines) => {
    const points = lines.flat();
    if (p.NomRegion !== REGION || points.filter(inZone).length < points.length / 2) return null;
    return {
      id: String(p.NumeroSegment), route: String(p.NumeroRoute),
      from: both(p.LocalisationDebutFR, p.LocalisationDebutEN), to: both(p.LocalisationFinFR, p.LocalisationFinEN),
      surface: { code: clean(p.CodeEtatChaussee), ...both(p.DescriptionEtatChausseeFR, p.DescriptionEtatChausseeEN) },
      sight: { code: clean(p.CodeVisibilite), ...both(p.DescriptionVisibiliteFR, p.DescriptionVisibiliteEN) },
      drifts: p.IndicateurPresenceLamesNeige === 'O', since: time(p.EnVigueurDepuis), lines,
    };
  }],
  cameras: ['infos_cameras', (p, [[point]]) => {
    const id = /^\d{1,8}$/.exec(p.IDEcamera)?.[0];
    return id && inZone(point) ? { id, name: both(p.DescriptionLocalisationFr, p.DescriptionLocalisationEn), point } : null;
  }],
  works: ['chantiers_mtmdet', (p, lines) => (lines.flat().some(inZone) ? {
    id: String(p.identifiant), route: clean(p.routeAutoroute), text: both(p.descriptionFrancais, p.descriptionAnglais), from: time(p.debut), to: time(p.fin), lines,
  } : null)],
  // Publiés en français seulement.
  events: ['evenements', (p, lines) => (lines.flat().some(inZone) ? {
    id: String(p.identifiant), route: clean(p.numeroRoute), closed: /^fermeture$/i.test(clean(p.entrave)),
    text: [p.entrave, p.localisation, p.municipalite, p.direction, p.cause, p.consequence, p.detour && `Détour : ${p.detour}`].map(clean).filter(Boolean).join('\n'),
    since: time(p.enVigueurDepuis), lines,
  } : null)],
};

export function parseLayer(name, text) {
  const { features } = JSON.parse(text);
  if (!Array.isArray(features)) throw new Error('réponse inattendue');
  const items = [];
  for (const { properties, geometry } of features) {
    const lines = linesOf(geometry);
    const item = properties && lines.length ? PARSERS[name][1](properties, lines) : null;
    if (item) items.push(item);
  }
  return items;
}

export function createRoads({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const parts = Object.fromEntries(Object.keys(PARSERS).map((name) => [name, { at: null, items: [] }]));

  /** Une couche à la fois : la source est un service public. La panne d'une couche ne touche pas les autres. */
  async function refresh() {
    for (const name of Object.keys(PARSERS)) {
      try {
        const body = await download(fetcher, roadsUrl(PARSERS[name][0]), { timeout: TIMEOUT, limit: LIMIT, type: 'application/' });
        parts[name] = { at: clock(), items: parseLayer(name, body.toString('utf8')) };
      } catch (error) { log.error(`Routes (${name}) :`, error.message); }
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
    /** Chaque couche avec l'heure de sa lecture. Trop vieille, elle est inconnue ; une caméra, elle, ne bouge pas. */
    view() {
      const now = clock();
      if (Object.values(parts).every(({ at }) => at === null)) return null;
      return Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.at !== null && (name === 'cameras' || now - part.at < LIFE) ? part : { at: null, items: [] }]));
    },
  };
}
