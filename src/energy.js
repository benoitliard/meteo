// Prix de l'essence (Régie de l'énergie) et bornes de recharge (Circuit électrique) autour de Baie-Saint-Paul. Données ouvertes, CC-BY 4.0. Tout reste en mémoire.
import { HOME } from '../public/map.js';
import { kmBetween } from '../public/energy.js';
import { download } from './rivers.js';

const DATASET = '58f9e2ee-9873-483e-9341-63c4e42fb520';
/** Prix en vigueur à 7 h ce jour-là. Le champ « nom de la station » n'est pas demandé : il contient parfois une adresse courriel. */
export const gasUrl = (day) => `https://www.donneesquebec.ca/recherche/api/3/action/datastore_search?${new URLSearchParams({
  resource_id: DATASET, filters: JSON.stringify({ date_releve: day }), limit: '5000', fields: 'banniere,adresse,latitude,longitude,prix_regulier,prix_super,prix_diesel',
})}`;
export const CHARGERS_URL = 'https://data.lecircuitelectrique.com/stations/export_sites_fr.csv';
export const REACH = 150; // km : jusqu'à Québec et au Saguenay
const MINUTE = 60_000;
const DAY = 86400;
const GAS_LIFE = 3 * DAY; // s : un vieux prix ne sert plus
const SITES_LIFE = 14 * DAY;

const near = (point) => point.every(Number.isFinite) && kmBetween(HOME, point) <= REACH;
const round = (v) => Math.round(v * 1e5) / 1e5;
const coordinate = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));

/** [longitude, latitude, bannière, adresse, ordinaire, super, diesel], prix en cents le litre ou null. */
export function parseGas(text) {
  const records = JSON.parse(text).result?.records;
  if (!Array.isArray(records)) throw new Error('réponse inattendue');
  if (records.length < 500) throw new Error('prix absents'); // la province en compte environ 2 500 : une liste courte tromperait
  const price = (value) => (typeof value === 'number' && value > 40 && value < 500 ? value : null);
  return records.flatMap((row) => {
    const point = [coordinate(row.longitude), coordinate(row.latitude)];
    const prices = [row.prix_regulier, row.prix_super, row.prix_diesel].map(price);
    return near(point) && prices.some((one) => one !== null) ? [[...point.map(round), String(row.banniere ?? '').trim(), String(row.adresse ?? '').trim(), ...prices]] : [];
  });
}

/** Champs d'une ligne CSV, guillemets compris. */
const cells = (line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, bare]) => (quoted?.replaceAll('""', '"') ?? bare ?? '').trim());
/** Une ligne par lieu : [longitude, latitude, nom, adresse, bornes rapides, bornes de niveau 2, kW de la plus forte]. */
export function parseChargers(text) {
  const [head, ...lines] = text.replace(/^\ufeff/, '').split(/\r?\n/);
  const names = cells(head);
  const [name, street, town, level, lat, lon, power] = ['Nom du parc', 'Rue', 'Ville', 'Niveau de recharge', 'Latitude', 'Longitude', 'Puissance (kW)'].map((title) => names.indexOf(title));
  if ([name, street, town, level, lat, lon, power].includes(-1)) throw new Error('colonnes inattendues');
  if (lines.length < 1000) throw new Error('bornes absentes');
  const sites = new Map();
  for (const line of lines) {
    const row = cells(line);
    const point = [coordinate(row[lon]), coordinate(row[lat])];
    if (!near(point)) continue;
    const key = `${row[name]} ${point.map((v) => v.toFixed(3))}`;
    const site = sites.get(key) ?? [...point.map(round), row[name].replace(/^BRCC\s*-\s*/, ''), [row[street], row[town]].filter(Boolean).join(', '), 0, 0, 0];
    site[row[level] === 'BRCC' ? 4 : 5] += 1;
    site[6] = Math.max(site[6], Number(row[power]) || 0);
    sites.set(key, site);
  }
  return [...sites.values()];
}

const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', dateStyle: 'short' });
export function createEnergy({ fetcher = fetch, log = console, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  let gas = null; // { date, list }
  let sites = null; // { at, list }
  async function readGas() {
    for (const date of [clock(), clock() - DAY].map((t) => dayOf.format(t * 1000))) {
      if (gas?.date === date) return; // déjà lu : un jour ne change plus
      try {
        const body = await download(fetcher, gasUrl(date), { timeout: 30_000, limit: 3_000_000, type: 'application/json' });
        gas = { date, list: parseGas(body.toString('utf8')) };
        return;
      } catch (error) { log.error(`Essence (${date}) :`, error.message); }
    }
  }
  async function readSites() {
    if (sites && clock() - sites.at < DAY / 2) return;
    try {
      const body = await download(fetcher, CHARGERS_URL, { timeout: 60_000, limit: 10_000_000, type: 'application/csv' });
      sites = { at: clock(), list: parseChargers(body.toString('utf8')) };
    } catch (error) { log.error('Bornes :', error.message); }
  }
  async function refresh() { await readGas(); await readSites(); }
  let timer;
  let stopped = false;
  async function loop() {
    await refresh();
    if (!stopped) timer = setTimeout(loop, gas && sites ? 60 * MINUTE : 10 * MINUTE);
  }
  return {
    refresh,
    start: () => { timer = setTimeout(loop, 3000); },
    stop: () => { stopped = true; clearTimeout(timer); },
    view() {
      const now = clock();
      const prices = gas && now - Date.parse(`${gas.date}T12:00:00Z`) / 1000 < GAS_LIFE ? gas : null;
      const plugs = sites && now - sites.at < SITES_LIFE ? sites.list : null;
      return prices || plugs ? { date: prices?.date ?? null, gas: prices?.list ?? null, sites: plugs } : null;
    },
  };
}
