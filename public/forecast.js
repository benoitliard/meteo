// Prévisions et avis officiels d'Environnement Canada, dans l'onglet Météo. Deux sources, deux blocs.
import { createView, paint, retryButton, trouble, waiting } from './block.js';
import { el, icon, skyGlyph } from './chart.js';
import { ALERTS_URL, CITY_URL, activeAlerts, parseAlerts, parseCity, upcoming, verified } from './ec.js';
import { number, whenText } from './format.js';
import { createSource, get } from './source.js';

const COLORS = { yellow: 'yellow', orange: 'orange', red: 'red' };
const OFFICIAL = 'https://meteo.gc.ca/fr/location/index.html?coords=47.44,-70.51';
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const degrees = (v) => (v === null ? '–' : `${number(v)}°`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const city = createSource({ key: 'ec-previsions-v2', load: get(CITY_URL, parseCity), every: 10 * 60, stamp: (data) => data.issued });
const alerts = createSource({ key: 'ec-avis-v2', load: get(ALERTS_URL, parseAlerts), every: 5 * 60 });

export const show = createView([city, alerts], () => {
  const now = seconds();
  const shown = activeAlerts(alerts.state.data, now);
  paint($('ec-alerts'), () => shown.map((alert) => alertCard(alert, now)));
  paint($('ec-check'), () => checkLine(shown.length, now));
  paint($('forecast'), () => [el('h2', {}, 'Prévisions'), ...forecastCard(upcoming(city.state.data, now), now)]);
});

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

function alertCard({ id, name, text, color, colorName, area, issued }, now) {
  const tone = COLORS[color] ?? 'muted';
  return el('details', { class: 'alert official', 'data-keep': id, style: `border-color: var(--${tone})` },
    el('summary', {}, icon('alert'), el('span', {},
      el('strong', {}, capital(name)),
      el('span', { class: 'tier' }, [colorName && `Niveau ${colorName}`, issued && `émis ${whenText(issued, now)}`].filter(Boolean).join(', '), ' ', el('u', {}, 'Lire l’avis')))),
    el('p', { class: 'text' }, text || 'Le texte de cet avis manque. Lis-le sur meteo.gc.ca.'),
    el('p', { class: 'tier' }, `Avis d’Environnement Canada${area ? `, ${area}` : ''}`));
}

function forecastCard(forecast, now) {
  const { failing, data } = city.state;
  if (!forecast) {
    if (failing) return [trouble(city, 'previsions', 'Prévisions indisponibles pour le moment.')];
    // Un bulletin trop ancien n'est pas montré, même si la source répond.
    return data && !city.state.loading ? [el('p', { class: 'when' }, 'Aucune prévision récente publiée.')] : [waiting('Lecture des prévisions…', 460)];
  }
  const hours = forecast.hours.map(({ t, temp, sky, condition, chance }) => el('li', {},
    el('span', { class: 'hour' }, `${new Date(t * 1000).getHours()} h`),
    skyGlyph(sky),
    el('span', { class: 'sr' }, condition ?? ''),
    el('b', {}, degrees(temp)),
    el('span', { class: 'chance' }, chance ? `${number(chance)} %` : '')));
  return [
    el('p', { class: 'when' }, `Environnement Canada, émises ${whenText(forecast.issued, now)}`),
    ...(failing ? [trouble(city, 'previsions', 'Source injoignable.')] : []),
    ...(hours.length ? [el('ul', { class: 'hours', tabindex: 0, 'data-keep': 'heures', 'aria-label': 'Prochaines heures : température et probabilité de précipitations' }, ...hours)] : []),
    el('div', { class: 'days' }, ...forecast.days.map(dayRow)),
  ];
}

function dayRow({ day, night }) {
  const main = day ?? night;
  return el('details', { 'data-keep': `jour-${main.name}` },
    el('summary', {},
      el('span', { class: 'name' }, main.name),
      skyGlyph(main.sky),
      el('span', { class: 'short' }, main.short ?? ''),
      el('span', { class: 'temps' }, el('b', {}, degrees(main.temp)), ...(day && night ? [el('span', {}, `nuit ${degrees(night.temp)}`)] : []))),
    el('p', {}, main.text),
    ...(day && night ? [el('p', {}, el('strong', {}, `${night.name} : `), night.text)] : []));
}
