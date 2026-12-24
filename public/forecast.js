// Prévisions et avis officiels d'Environnement Canada, dans l'onglet Météo. Deux sources, deux blocs.
import { KINDS, amountsAt, createAmounts, keysFor, planHour } from './amounts.js';
import { createView, paint, retryButton, trouble, waiting } from './block.js';
import { el, skyGlyph } from './chart.js';
import { ALERTS_URL, CITY_URL, activeAlerts, parseAlerts, parseCity, upcoming, verified } from './ec.js';
import { number, whenText } from './format.js';
import { rainSince, readings } from './readings.js';
import { createSource, get } from './source.js';

const OFFICIAL = 'https://meteo.gc.ca/fr/location/index.html?coords=47.44,-70.51';
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const degrees = (v) => (v === null ? '–' : `${number(v)}°`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const city = createSource({ key: 'ec-previsions-v3', load: get(CITY_URL, parseCity), every: 10 * 60, stamp: (data) => data.issued });
const alerts = createSource({ key: 'ec-avis-v2', load: get(ALERTS_URL, parseAlerts), every: 5 * 60 });

const COLUMN = 58; // px par heure
let reach = 0; // heures déjà vues : les quantités suivantes attendent le défilement
const amounts = createAmounts(() => {
  const forecast = upcoming(city.state.data, seconds());
  if (!forecast) return null;
  const hours = forecast.hours.slice(0, reach);
  return { issued: forecast.issued, groups: hours.map((hour) => keysFor(hour, planHour(hour, forecast.precipitation ?? []))) };
});
function look() {
  const box = document.querySelector('.hours');
  if (!box?.clientWidth) return;
  reach = Math.max(reach, Math.ceil((box.scrollLeft + box.clientWidth) / COLUMN));
  amounts.want();
}
$('forecast').addEventListener('scroll', look, true);

export const show = createView([city, alerts, amounts], () => {
  const now = seconds();
  const shown = activeAlerts(alerts.state.data, now);
  paint($('ec-alerts'), () => shown.map((alert) => alertCard(alert, now)));
  paint($('ec-check'), () => checkLine(shown.length, now));
  paint($('forecast'), () => forecastCard(upcoming(city.state.data, now), now));
  look();
}, [readings]);

/** « Aucun avis » n'est dit qu'après une vérification récente. Sinon, l'app dit qu'elle ne sait pas. */
function checkLine(count, now) {
  const { at, failing, loading } = alerts.state;
  if (verified(alerts.state, now)) {
    return count ? [] : [el('p', { class: 'when' }, `Aucun avis officiel en vigueur, vérifié ${whenText(at, now)}`)];
  }
  if (loading && !failing) return [el('p', { class: 'when' }, 'Vérification des avis officiels…')];
  return [el('div', { class: 'trouble' },
    el('p', { class: 'when warn' }, `Impossible de vérifier les avis officiels.${at === null ? '' : ` Dernière vérification ${whenText(at, now)}.`} `,
      el('a', { href: OFFICIAL, rel: 'noopener' }, 'Voir meteo.gc.ca')),
    retryButton(alerts, 'avis'))];
}

function alertCard({ id, name, text, colorName, area, issued }, now) {
  return el('details', { class: 'band', 'data-keep': id },
    el('summary', {}, el('strong', {}, capital(name)), ' ',
      el('span', { class: 'tier' }, [colorName && `Niveau ${colorName}`, issued && `émis ${whenText(issued, now)}`].filter(Boolean).join(', '), ' '),
      el('u', { class: 'tier' }, 'Lire l’avis')),
    el('p', { class: 'text' }, text || 'Le texte de cet avis manque. Lis-le sur meteo.gc.ca.'),
    el('p', { class: 'tier' }, `Avis d’Environnement Canada${area ? `, ${area}` : ''}`));
}

function forecastCard(forecast, now) {
  const { failing, data } = city.state;
  const head = (title, ...rest) => el('div', { class: 'head' }, el('h2', {}, title), ...rest);
  if (!forecast) {
    return [head('Prévisions'), ...without()];
  }
  function without() {
    if (failing) return [trouble(city, 'previsions', 'Prévisions indisponibles pour le moment.')];
    // Un bulletin trop ancien n'est pas montré, même si la source répond.
    return data && !city.state.loading ? [el('p', { class: 'when' }, 'Aucune prévision récente publiée.')] : [waiting('Lecture des prévisions…', 460)];
  }
  const plans = forecast.hours.map((hour) => planHour(hour, forecast.precipitation ?? []));
  const values = amounts.valuesFor(forecast.issued);
  const parts = forecast.hours.map((hour, i) => amountsAt(hour, plans[i], values, amounts.state.failing));
  // Une échelle par unité, avec un minimum : une petite quantité garde une petite barre.
  const top = { mm: 4, cm: 2 };
  for (const { kind, value } of parts.flat().filter(Boolean)) if (value) top[KINDS[kind][2]] = Math.max(top[KINDS[kind][2]], value);
  const hours = forecast.hours.map(({ t, temp, sky, condition, chance }, i) => el('li', {},
    el('span', { class: 'hour' }, `${new Date(t * 1000).getHours()} h`),
    skyGlyph(sky),
    el('span', { class: 'sr' }, condition ?? ''),
    el('b', {}, degrees(temp)),
    ...amountCell(parts[i], top),
    el('span', { class: 'chance' }, chance && !plans[i]?.total ? `${number(chance)} %` : '')));
  return [
    head('Prochaines heures', el('p', { class: 'when' }, `émises ${whenText(forecast.issued, now)}`)),
    ...(failing ? [trouble(city, 'previsions', 'Source injoignable.')] : []),
    ...totals(forecast, now),
    ...(hours.length ? [el('ul', { class: 'hours', tabindex: 0, 'data-keep': 'heures', 'aria-label': 'Prochaines heures : température et précipitations' }, ...hours)] : []),
    ...amountNote(plans, parts),
    head('Prochains jours'),
    el('div', { class: 'days' }, ...forecast.days.map(dayRow)),
  ];
}

const FULL = { rain: 'pluie', snow: 'neige', freezing: 'pluie verglaçante' };
const small = (value) => (value === 0 ? '0' : value < 0.05 ? '< 0,1' : number(value, 1));
/** Une petite barre et sa valeur. « ~ » : valeur du modèle seule. « – » : inconnue, jamais zéro. */
function amountCell(part, top) {
  if (part === null) return [el('span', { class: 'bar' }), el('span', { class: 'amount' }, '…')];
  const shown = part.filter(({ value, model }) => value === null || !model || value >= 0.1);
  const [first] = shown;
  const height = first?.value ? Math.max(2, (first.value / top[KINDS[first.kind][2]]) * 44) : 0;
  return [
    el('span', { class: `bar ${first?.kind ?? ''}` }, ...(height ? [el('i', { style: `height: ${height.toFixed(1)}px` })] : [])),
    ...(shown.length ? shown : [null]).map((amount) => (!amount ? el('span', { class: 'amount' })
      : el('span', { class: 'amount' }, amount.value === null ? '–' : `${amount.model ? '~' : ''}${small(amount.value)} `,
        ...(amount.value === null ? [] : [el('small', {}, KINDS[amount.kind][2])]), el('span', { class: 'sr' }, ` de ${FULL[amount.kind]}`)))),
  ];
}

const nameOf = (name) => name.charAt(0).toLowerCase() + name.slice(1);
/** Totaux du bulletin pour les heures affichées, et la pluie déjà mesurée pour la période en cours. */
function totals({ hours, precipitation = [] }, now) {
  const last = hours.at(-1)?.t ?? now;
  const open = precipitation.filter(({ total }) => total && total.spans.at(-1).to > now && total.spans[0].from <= last);
  if (!open.length) return [];
  const [{ total: { kind, spans: [{ from }] } }] = open;
  const fallen = kind === 'rain' && from <= now ? rainSince(from, now) : null;
  return [el('div', { class: 'totals' },
    ...open.map(({ name, total }) => el('p', {}, el('b', {}, total.text), total.text.endsWith('.') ? ` (${nameOf(name)})` : ` ${nameOf(name)}`)),
    ...(fallen === null ? [] : [el('p', { class: 'when' }, `Déjà tombé à la station depuis ${new Date(from * 1000).getHours()} h : ${number(fallen, 1)} mm`)]))];
}

function amountNote(plans, parts) {
  const all = parts.flat().filter(Boolean);
  const notes = [];
  if (plans.some((plan) => plan?.total)) {
    notes.push(all.some(({ even }) => even) ? 'Total : bulletin officiel. Modèle illisible pour le moment : répartition égale par heure.'
      : 'Total : bulletin officiel. Répartition par heure : estimation selon le modèle.');
  }
  if (all.some(({ model, value }) => model && value >= 0.1)) notes.push('« ~ » : modèle seul, sans total officiel.');
  return notes.length ? [el('p', { class: 'when note' }, notes.join(' '))] : [];
}

function dayRow({ day, night }) {
  const main = day ?? night;
  return el('details', { 'data-keep': `jour-${main.name}` },
    el('summary', {},
      el('span', { class: 'name' }, main.name),
      skyGlyph(main.sky),
      el('span', { class: 'short' }, main.short ?? ''),
      el('b', { class: 'high' }, degrees(main.temp)),
      day && night ? el('span', { class: 'low' }, el('span', { class: 'sr' }, 'nuit '), degrees(night.temp)) : el('span')),
    el('p', {}, main.text),
    ...(day && night ? [el('p', {}, el('strong', {}, `${night.name} : `), night.text)] : []));
}
