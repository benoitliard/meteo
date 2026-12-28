// Quantités de pluie et de neige. Par heure : le total officiel, réparti selon le modèle HRDPS-WEonG.
// Par jour : le total officiel, sinon l'écart entre quatre modèles mondiaux, lus par notre serveur (src/models.js).
// Sans DOM : importé aussi par les tests.
import { lang, labelOf, locale, officialOf, tr } from './lang.js';
import { createSource, get } from './source.js';

const HOUR = 3600;
const RUN = 6 * HOUR; // un calcul du modèle toutes les 6 h
const DELAY = 4 * HOUR; // temps de publication d'un calcul
const TOGETHER = 3; // lectures en même temps
const SEEN = 0.1; // part du total officiel que le modèle doit voir pour le répartir
const GEOMET = 'https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0&request=GetFeatureInfo';
// genre -> [couche, facteur vers l'unité affichée, unité]. Unités lues dans les titres des couches : m, m et mm.
export const KINDS = {
  rain: ['LiquidPrecipCondAmt', 1000, 'mm'],
  snow: ['SolidSnowCondAmt', 100, 'cm'],
  freezing: ['FreezingPrecipCondAmt', 1, 'mm'],
};
const TYPES = { pluie: ['rain'], neige: ['snow'], 'pluie et neige': ['rain', 'snow'], 'pluie verglaçante': ['freezing'] };
const fr = (value) => value?.fr ?? null;

/**
 * Périodes de précipitations du bulletin. Leurs heures comptent depuis 0 h UTC du jour d'émission
 * (déduit de plus de 100 bulletins : la première période commence à l'heure d'émission). Fin non comprise.
 */
export function parsePrecipitation(forecast, issued) {
  const midnight = Math.floor(issued / 86400) * 86400;
  const { precipPeriods, accumulation, textSummary } = forecast.precipitation ?? {};
  const spans = (Array.isArray(precipPeriods) ? precipPeriods : [])
    .map((span) => ({ from: midnight + fr(span?.start) * HOUR, to: midnight + fr(span?.end) * HOUR, kinds: TYPES[fr(span?.value)] ?? [] }))
    .filter(({ from, to }) => to > from && to > issued);
  if (!spans.length) return null;
  const field = { kind: { mm: 'rain', cm: 'snow' }[fr(accumulation?.amount?.units)], value: fr(accumulation?.amount?.value) };
  const given = field.kind && field.value > 0 ? field : null;
  // Le champ peut donner la pluie quand la phrase donne la neige : la phrase est alors le total, et le champ s'ajoute.
  const said = saidOf(fr(textSummary));
  const spansOf = (kind) => {
    const exact = spans.filter(({ kinds }) => kinds.length === 1 && kinds[0] === kind);
    return exact.length ? exact : spans.filter(({ kinds }) => kinds.includes(kind));
  };
  const known = [said?.kind !== given?.kind && said, given].filter(Boolean);
  const main = known.find(({ kind }) => spansOf(kind).length);
  const summary = main && said && main.kind !== said.kind ? undefined : officialOf(textSummary); // la phrase parle de l'autre type
  const total = main ? { ...main, spans: spansOf(main.kind), text: totalText(summary, main.kind, main.value) } : null;
  const other = main && known.find((one) => one !== main);
  return { name: labelOf(forecast.period?.textForecastName), spans, total, ...(other && { other }) };
}

const decimal = (text) => Number(text.replace(',', '.'));
/** Type et milieu de la fourchette, si la phrase nomme le type. Le grésil compte avec la neige, comme dans le bulletin. */
function saidOf(summary) {
  const [, name, low, high = low, unit] = summary?.match(/^(?:Hauteur|Accumulation) de (pluie|neige(?: et de grésil)?)(?: prévue)? de (\d+(?:,\d+)?)(?: à (\d+(?:,\d+)?))? (mm|cm)(?: par endroits)?\.?$/) ?? [];
  if (!name || (name === 'pluie') !== (unit === 'mm')) return null;
  return { kind: name === 'pluie' ? 'rain' : 'snow', value: (decimal(low) + decimal(high)) / 2 };
}

const RANGE = lang === 'fr' ? /^\S+(?: de (?:pluie|neige(?: et de grésil)?))?(?: prévue)? de (\d+(?:,\d+)?(?: à \d+(?:,\d+)?)? (?:mm|cm))\.?$/
  : /^(?:(?:rain|snow(?: and ice pellet)?)(?:fall)? )?amount (\d+(?:\.\d+)?(?: to \d+(?:\.\d+)?)? (?:mm|cm))\.?$/i;
/** La fourchette officielle. Une phrase plus nuancée est gardée telle quelle. */
function totalText(summary, kind, value) {
  const range = summary?.match(RANGE)?.[1];
  if (summary && !range) return summary;
  const amount = range ?? `${value.toLocaleString(locale)} ${KINDS[kind][2]}`;
  return tr(kind === 'rain' ? '{amount} de pluie' : /grésil|ice pellet/i.test(summary) ? '{amount} de neige et de grésil' : '{amount} de neige', { amount: lang === 'es' ? amount.replace(' to ', ' a ').replaceAll('.', ',') : lang === 'ar' ? amount.replace(' to ', ' إلى ') : amount });
}

/** Ce qu'il faut savoir d'une heure : sa part d'un total officiel, ou la valeur du modèle seule. */
export function planHour(hour, forecasts) {
  const inside = ({ from, to }) => hour.t >= from && hour.t < to;
  const forecast = forecasts.find(({ spans }) => spans.some(inside));
  if (forecast?.total?.spans.some(inside)) return { total: forecast.total };
  const kinds = forecast?.spans.find(inside).kinds ?? [];
  if (kinds.length) return { kinds };
  return forecast || hour.chance >= 50 ? { kinds: guess(hour) } : null;
}

function guess({ french, temp }) {
  const text = french ?? '';
  if (/verglaç/i.test(text)) return ['freezing'];
  const [snow, rain] = [/neige/i.test(text), /pluie|bruine|orage|averses(?! de neige)/i.test(text)];
  if ((snow && rain) || Math.abs(temp) <= 1 || !(snow || rain)) return ['rain', 'snow'];
  return snow ? ['snow'] : ['rain'];
}

const hoursOf = (total) => total.spans.flatMap(({ from, to }) => Array.from({ length: Math.ceil((to - from) / HOUR) }, (_, i) => from + i * HOUR));
const keyOf = (kind, t) => `${kind} ${t}`;
/** Valeurs du modèle à lire pour une heure. Une part exige toute la période : la somme reste celle du bulletin. */
export function keysFor(hour, plan) {
  if (!plan) return [];
  return plan.total ? hoursOf(plan.total).map((t) => keyOf(plan.total.kind, t)) : plan.kinds.map((kind) => keyOf(kind, hour.t));
}

/**
 * Quantités d'une heure : [{ kind, value, model }]. value null : inconnue. null : en attente.
 * Les heures passées gardent leur part : le total n'est jamais recalculé en cours de période.
 */
export function amountsAt(hour, plan, values, failing) {
  if (!plan) return [];
  if (!plan.total) {
    const read = plan.kinds.map((kind) => ({ kind, value: values[keyOf(kind, hour.t)], model: true }));
    if (read.some(({ value }) => value === undefined) && !failing) return null;
    return read.map((amount) => ({ ...amount, value: amount.value ?? null }));
  }
  const { kind, value } = plan.total;
  const hours = hoursOf(plan.total);
  const weights = hours.map((t) => values[keyOf(kind, t)]);
  if (weights.includes(undefined) && !failing) return null;
  const sum = weights.reduce((a, b) => a + (b ?? 0), 0);
  // Un modèle qui ne voit presque rien ne dit pas quand : une trace mettrait tout le total sur une seule heure.
  const known = weights.every(Number.isFinite) && sum >= value * SEEN;
  return [{ kind, value: known ? (value * values[keyOf(kind, hour.t)]) / sum : value / hours.length, even: !known }];
}

/** Calcul du modèle utilisé pour tout le bulletin : les parts ne bougent pas entre deux bulletins. */
export const runOf = (issued) => Math.floor((issued - DELAY) / RUN) * RUN;
const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');

/** L'heure du modèle est la fin de l'heure couverte : un calcul de 6 h commence par la valeur de 7 h. */
export function amountUrl(key, run) {
  const [kind, t] = key.split(' ');
  const layer = `HRDPS-WEonG_2.5km_${KINDS[kind][0]}`;
  return `${GEOMET}&layers=${layer}&query_layers=${layer}&crs=EPSG:4326&bbox=47.39,-70.56,47.49,-70.46&width=11&height=11&i=5&j=5`
    + `&info_format=application/json&time=${iso(Number(t) + HOUR)}&dim_reference_time=${iso(run)}`;
}

class OutOfRange extends Error {}
/** Valeur dans l'unité affichée. Une erreur arrive en XML avec un statut 200. */
export function parseAmount(text, key) {
  if (text.includes('code="NoMatch"')) throw new OutOfRange('heure ou calcul absent');
  const value = JSON.parse(text).features[0].properties.value;
  if (!Number.isFinite(value) || value < 0) throw new Error('valeur inattendue');
  return value * KINDS[key.split(' ')[0]][1];
}

/** `wanted()` rend { issued, groups } : les clés de chaque heure visible. Une période complète s'affiche avant la suivante. */
export function createAmounts(wanted, options = {}, fetcher = undefined, relay = async () => null) {
  const read = (key, run, signal) => get(amountUrl(key, run), (text) => parseAmount(text, key), fetcher)(signal);
  const missing = ({ issued, groups }) => {
    const known = source.valuesFor(issued);
    const keys = new Set();
    for (const group of groups) {
      if (keys.size >= TOGETHER) break;
      for (const key of group) if (!(key in known)) keys.add(key);
    }
    return [...keys];
  };
  let partial = null; // gardé même si la suite échoue : rien n'est lu deux fois

  const source = createSource({
    key: 'ec-quantites-v1', every: RUN, timeout: 60,
    async load(signal) {
      const want = wanted();
      if (!want) return source.state.data ?? { issued: null, values: {} };
      const { issued } = want;
      const known = source.state.data?.issued === issued ? source.state.data : null;
      if (partial?.issued !== issued) partial = { issued, run: known?.run ?? runOf(issued), values: { ...known?.values } };
      // Notre serveur a souvent déjà tout lu. Un même calcul pour tout le bulletin : les parts restent cohérentes.
      const ready = missing(want).some((key) => !(key in partial.values)) ? await relay().catch(() => null) : null;
      if (ready?.issued === issued && (ready.run === partial.run || !Object.keys(partial.values).length)) {
        partial = { issued, run: ready.run, values: { ...partial.values, ...ready.values } };
      }
      const mine = partial;
      const queue = missing(want).filter((key) => !(key in mine.values));
      if (queue.length && !Object.keys(mine.values).length) {
        // La première lecture dit si le calcul visé est déjà publié.
        try {
          mine.values[queue[0]] = await read(queue[0], mine.run, signal);
          queue.shift();
        } catch (error) {
          if (!(error instanceof OutOfRange)) throw error;
          mine.run -= RUN;
        }
      }
      let failure = null;
      await Promise.all(Array.from({ length: TOGETHER }, async () => {
        while (queue.length && !failure) {
          const key = queue.shift();
          try { mine.values[key] = await read(key, mine.run, signal); } catch (error) {
            if (error instanceof OutOfRange) mine.values[key] = null; else failure = error;
          }
        }
      }));
      if (failure) throw failure;
      return { issued, run: mine.run, values: { ...mine.values } };
    },
  }, options);

  /** À appeler quand les heures visibles changent. Après un échec, l'essai espacé de la source décide. */
  source.want = () => {
    const want = wanted();
    if (want && !source.state.loading && !source.state.failing && missing(want).length) source.reload();
  };
  source.valuesFor = (issued) => (source.state.data?.issued === issued ? source.state.data.values : {});
  return source;
}

const DAY = 24 * HOUR;
/** Journée du bulletin, jour et nuit : de 12 h UTC à 12 h UTC, environ de 7 h à 7 h. */
export function dayWindow(issued, index) {
  const from = Math.floor((issued - 9 * HOUR) / DAY) * DAY + 12 * HOUR + index * DAY;
  return { from, to: from + DAY };
}

/** Ce que le bulletin dit d'une période : probabilité écrite, types annoncés, total. */
export function officialPart(forecast, issued) {
  const text = fr(forecast.textSummary) ?? '';
  const chance = Math.max(0, ...[...text.matchAll(/(\d+) pour cent de probabilité/g)].map(([, percent]) => Number(percent)));
  const sky = (fr(forecast.abbreviatedForecast?.textSummary) ?? '').replace(/pluie verglaçante/gi, '');
  const { total, other } = parsePrecipitation(forecast, issued) ?? {};
  return {
    chance: chance || null,
    kinds: [/pluie|bruine|orage|averses(?! de neige)/i.test(sky) && 'rain', /neige/i.test(sky) && 'snow'].filter(Boolean),
    total: total ? { kind: total.kind, value: total.value } : null,
    ...(other && { other }),
  };
}

/**
 * Une barre par jour : { from, chance, amounts: [{ kind, value, high }] }. `model` : valeur des modèles, pas du bulletin.
 * Le bulletin passe d'abord. value null : inconnue, jamais zéro. undefined : en attente.
 */
export function planDays({ issued, days, hours }, values = {}) {
  return days.map(({ day, night }, index) => {
    const { from, to } = dayWindow(issued, index);
    const parts = [day, night].filter(Boolean);
    const inside = hours.filter(({ t, chance }) => t >= from && t < to && chance !== null);
    const hourly = Math.max(0, ...inside.map(({ chance }) => chance));
    // Des heures incomplètes ne disent pas que le reste du jour est sec.
    const whole = inside.length > 0 && inside.at(-1).t >= to - HOUR;
    const written = Math.max(0, ...parts.map(({ chance }) => chance ?? 0), whole || hourly >= 50 ? hourly : 0);
    const chance = written || whole ? { value: written } : { value: values[`chance ${to}`], model: true };

    const kinds = [...new Set(parts.flatMap((part) => part.kinds ?? []))];
    const totals = parts.flatMap(({ total, other }) => [total, other]).filter(Boolean);
    if (totals.length) {
      const amounts = ['rain', 'snow'].filter((kind) => kinds.includes(kind) || totals.some((total) => total.kind === kind)).map((kind) => {
        const mine = totals.filter((total) => total.kind === kind);
        return { kind, value: mine.length ? mine.reduce((sum, { value }) => sum + value, 0) : null };
      });
      return { from, to, chance, amounts };
    }
    const temp = (day ?? night).temp;
    const likely = kinds.length === 1 ? kinds[0] : temp !== null && temp <= 1 ? 'snow' : 'rain';
    return { from, to, chance, amounts: ranges(likely, values[`amounts ${to}`]) };
  });
}

/** Du modèle le plus bas au plus haut. Une seule valeur cacherait leur désaccord, surtout près de 0 °C. */
function ranges(likely, day) {
  if (!day) return [{ kind: likely, value: day, model: true }]; // en attente ou inconnue
  const amounts = ['rain', 'snow'].map((kind) => ({ kind, value: day[kind][0], high: day[kind][1], model: true }));
  const shown = amounts.filter(({ high }) => high >= 1);
  return shown.length ? shown : amounts.filter(({ kind }) => kind === likely);
}

const ENSEMBLE = {
  chance: 'GEPS.DIAG.24_PRMM.ERGE1', // au moins 1 mm en 24 h
};
export function outlookUrl(key) {
  const [name, t] = key.split(' ');
  return `${GEOMET}&layers=${ENSEMBLE[name]}&query_layers=${ENSEMBLE[name]}&crs=EPSG:4326&bbox=47.39,-70.56,47.49,-70.46&width=11&height=11&i=5&j=5`
    + `&info_format=application/json&time=${iso(Number(t))}`;
}
export const parseOutlook = (text) => {
  if (text.includes('code="NoMatch"')) return null;
  const { features } = JSON.parse(text);
  if (!features) return null; // la source répond parfois « {} »
  const { value } = features[0].properties;
  if (!Number.isFinite(value) || value < 0) throw new Error('valeur inattendue');
  return value;
};

/** Valeurs des modèles que le bulletin ne donne pas. */
export const needed = (city) => planDays(city).flatMap(({ to, chance, amounts }) => [
  ...(chance.model ? [`chance ${to}`] : []), ...(amounts.some(({ model }) => model) ? [`amounts ${to}`] : [])]);

/** `wanted()` rend le bulletin affiché, ou null. Seules les valeurs que le bulletin ne donne pas sont lues.
 * La source est lente : `onValue` est appelé à chaque valeur reçue. */
export function createOutlook(wanted, onValue = () => {}, options = {}, fetcher = undefined, relay = async () => null, models = async () => null) {
  let partial = {}; // gardé après un échec : rien n'est lu deux fois
  const source = createSource({
    key: 'ec-jours-v3', every: HOUR / 2, timeout: 60, // notre serveur suit les nouveaux calculs
    async load(signal) {
      const city = wanted();
      const mine = partial;
      if (city) Object.assign(mine, (await relay().catch(() => null))?.days);
      if (city) Object.assign(mine, await models().catch(() => null));
      const missing = () => (city ? needed(city).filter((key) => !(key in mine)) : []);
      const queue = missing().filter((key) => key.startsWith('chance '));
      const reader = async () => {
        while (queue.length) {
          const key = queue.shift();
          try { mine[key] = await get(outlookUrl(key), parseOutlook, fetcher)(signal); } catch (error) { queue.length = 0; throw error; }
          onValue();
        }
      };
      await Promise.all(Array.from({ length: TOGETHER }, reader));
      if (missing().length) throw new Error('quantités des modèles absentes'); // seul notre serveur les lit
      partial = {};
      return mine;
    },
  }, options);
  source.values = () => ({ ...source.state.data, ...partial });
  /** À appeler quand le bulletin change. Après un échec, l'essai espacé de la source décide. */
  source.want = () => {
    const city = wanted();
    if (city && !source.state.loading && !source.state.failing && needed(city).some((key) => !(key in (source.state.data ?? {})))) source.reload();
  };
  return source;
}
