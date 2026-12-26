// Glaces du fleuve : bulletin quotidien de la Garde côtière canadienne, publié par le Service canadien des glaces.
// Le bulletin est en anglais et en codes. Ici, il devient des nombres ; les mots simples sont dans public/cover.js.
import { download } from './rivers.js';

const FOLDER = 'https://ice-glaces.ec.gc.ca/prods/SRCN01CWIS/';
const SOURCE = 'ice-bulletin';
const EVERY = 30 * 60_000;
const TIMEOUT = 65_000;
const LIMIT = 1_000_000;

/** Repères du bulletin, en amont puis en aval de Baie-Saint-Paul. L'Isle-aux-Coudres est en aval : le secteur qui y finit passe devant la baie. */
const UPSTREAM = ['montreal', 'contrecoeur', 'sorel', 'tracy', 'lac st pierre', 'yamachiche', 'pointe du lac', 'trois rivieres', 'becancour', 'gentilly', 'batiscan',
  'grondines', 'deschambault', 'portneuf', 'porneuf', 'donnacona', 'neuville', 'ste croix', 'st antoine', 'st nicolas', 'cap rouge', 'quebec bridge', 'quebec', 'levis',
  'ile d orleans', 'ile dorleans', 'ste petronille', 'beaumont', 'st laurent', 'st jean', 'st francois', 'sault au cochon', 'cap tourmente', 'cap brule', 'banc brule', 'cap gribane', 'cap maillard', 'petite riviere st francois', 'petite riviere'];
const DOWNSTREAM = ['ile aux coudres', 'isle aux coudres', 'cap aux oies', 'st irenee', 'pointe au pic', 'la malbaie', 'cap a l aigle', 'cap au saumon', 'riviere du loup',
  'ile aux lievres', 'st simeon', 'baie des roches', 'baie des rochers', 'cap aux chiens', 'tadoussac', 'ile rouge', 'les escoumins'];
const BUOY = /^[sq] ?\d{1,3}$/; // bouées numérotées, entre Montréal et Québec

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\([^)]*\)/g, '')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\bsaint(e?)\b/g, 'st$1').replace(/\bpte\b/g, 'pointe').trim();
const upstream = (name) => UPSTREAM.includes(name) || BUOY.test(name);
const downstream = (name) => DOWNSTREAM.includes(name);
const known = (name) => upstream(name) || downstream(name);

/** « Montreal to Portneuf » -> { from, to } ; null si ce n'est pas un titre de secteur. */
function sectorOf(line) {
  const [, from, to] = /^(.{2,40}?) to (.{2,40})$/i.exec(line) ?? [];
  if (!from || /^(trace|\d)/i.test(from) || !(known(plain(from)) || known(plain(to)))) return null;
  return { from, to };
}

/** new : moins de 10 cm ; young : 10 à 30 cm ; thick : plus de 30 cm ; brash : débris. */
function kindOf(text) {
  if (/brash/i.test(text)) return 'brash';
  if (/first|old|multi/i.test(text)) return 'thick';
  if (/gr[ea]y|young/i.test(text)) return 'young';
  if (/nilas|new|frazil|slush|grease/i.test(text)) return 'new';
  return null;
}
const tenths = (text) => (/trace/i.test(text) ? 0.3 : text.includes('+') ? 9.7 : Number(text.split('/')[0]));

/** { cover : % de l'eau couverte, fast : glace attachée à la rive, kinds : { épaisseur : dixièmes } } */
function describe(lines) {
  const kinds = {};
  let [total, read] = [0, false];
  for (const line of lines) {
    if (/^ice free/i.test(line)) read = true;
    else if (/^(mainly )?(open|bergy) water/i.test(line)) { read = true; total = Math.max(total, 0.5); }
    const [, low, high, name] = /^(trace|\d{1,2}\+?\/10)(?: to (\d{1,2}\+?\/10))? (.+)$/i.exec(line) ?? [];
    if (!low) continue;
    read = true;
    const amount = (tenths(low) + tenths(high ?? low)) / 2;
    total += amount;
    const kind = kindOf(name);
    if (kind) kinds[kind] = (kinds[kind] ?? 0) + amount;
  }
  if (!read) throw new Error('état des glaces illisible');
  return { cover: Math.round(Math.min(total, 10) * 10), fast: lines.some((line) => /^in fast ice/i.test(line)), kinds };
}

/**
 * Secteur du bulletin qui passe devant Baie-Saint-Paul. Les secteurs se suivent vers l'aval : c'est le premier qui finit en aval.
 * S'il commence à un repère inconnu, il est refusé : mieux vaut se taire que parler d'un autre secteur.
 */
export function parseIce(text) {
  const all = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const lines = all.slice(all.findIndex((line) => /^(estimated|detail+ed) ice conditions/i.test(line)) + 1); // après le résumé
  for (let i = 0; i < lines.length; i++) {
    const sector = sectorOf(lines[i]);
    if (!sector) continue;
    if (!downstream(plain(sector.to))) continue;
    if (!upstream(plain(sector.from))) throw new Error(`secteur inconnu : ${lines[i]}`);
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((line) => /^(saguenay|remarks|(?!trace|\d).+ to )/i.test(line)); // tout autre titre, même inconnu
    return { ...sector, ...describe(end < 0 ? rest : rest.slice(0, end)) };
  }
  throw new Error('secteur absent du bulletin');
}

/** Nom et heure de publication du bulletin le plus récent du dossier. */
export function latestBulletin(html) {
  const name = [...html.matchAll(/\b\d{14}_SRCN01CWIS_\d{1,12}\.txt\b/g)].map(String).sort().at(-1);
  if (!name) throw new Error('aucun bulletin dans le dossier');
  const issued = Date.parse(name.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d).*/, '$1-$2-$3T$4:$5:$6Z')) / 1000;
  if (!Number.isFinite(issued)) throw new Error('heure du bulletin illisible');
  return { name, issued };
}

export function createIce(store, { worker = '', fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const folder = worker ? `${worker}/glaces/` : FOLDER;
  const read = (name, type) => download(fetcher, folder + name, { timeout: TIMEOUT, limit: LIMIT, type });

  async function refresh() {
    try {
      const { name, issued } = latestBulletin((await read('', 'text/html')).toString('latin1'));
      if (store.tide(SOURCE).name !== name) {
        store.saveTide(SOURCE, { name, issued, ...parseIce((await read(name, 'text/plain')).toString('latin1')) });
      }
      store.sourceResult(SOURCE, clock(), null);
    } catch (error) {
      log.error('Glaces :', error.message);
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

export function iceView(store, now = Math.floor(Date.now() / 1000)) {
  const { name, ...bulletin } = store.tide(SOURCE);
  return { now, bulletin: name ? bulletin : null, failing: store.source(SOURCE).failing };
}
