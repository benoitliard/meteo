// Prévisions et avis officiels d'Environnement Canada, dans l'onglet Météo. Deux sources, deux blocs.
import { KINDS, amountsAt, createAmounts, createOutlook, dayWindow, keysFor, planDays, planHour } from './amounts.js';
import { createView, paint, retryButton, trouble, waiting, warmer } from './block.js';
import { el, icon, skyGlyph } from './chart.js';
import { city } from './city.js';
import { ALERTS_URL, activeAlerts, parseAlerts, upcoming, verified } from './ec.js';
import { clock, dayName, directionText, hourText, monthDay, number, weekday, whenText } from './format.js';
import { lang, officialText, tr } from './lang.js';
import { rainSince, readings } from './readings.js';
import { airNow, airRisk, moonAt, moonEvents, moonPath, parseAirView } from './sky.js';
import { createSource, get } from './source.js';

const OFFICIAL = tr('https://meteo.gc.ca/fr/location/index.html?coords=47.44,-70.51');
const $ = (id) => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const degrees = (v) => (v === null ? '–' : `${number(v)}°`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const alerts = createSource({ key: `ec-avis-v3-${lang}`, load: get(ALERTS_URL, parseAlerts), every: 5 * 60 });
const air = createSource({ key: 'air-v1', load: get('api/air', parseAirView), every: 30 * 60 });

const PLACE = [47.44, -70.51]; // Baie-Saint-Paul
const COLUMN = 58; // px par heure
let reach = 0; // heures déjà vues : les quantités suivantes attendent le défilement
// Copie de notre serveur, commune à tous. Sans elle, l'app lit la source, plus lente.
const relay = () => get('api/forecast', JSON.parse)(AbortSignal.timeout(5000));
const amounts = createAmounts(() => {
  const forecast = upcoming(city.state.data, seconds());
  if (!forecast) return null;
  const hours = forecast.hours.slice(0, reach);
  return { issued: forecast.issued, groups: hours.map((hour) => keysFor(hour, planHour(hour, forecast.precipitation ?? []))) };
}, {}, undefined, relay);
const outlook = createOutlook(() => upcoming(city.state.data, seconds()), () => drawForecast(), {}, undefined, relay, () => get('api/models', JSON.parse)(AbortSignal.timeout(5000)));
const drawForecast = () => paint($('forecast'), () => forecastCard(upcoming(city.state.data, seconds()), seconds()));
function look() {
  const box = document.querySelector('.hours');
  if (!box?.clientWidth) return;
  reach = Math.max(reach, Math.ceil((Math.abs(box.scrollLeft) + box.clientWidth) / COLUMN));
  amounts.want();
}
$('forecast').addEventListener('scroll', look, true);

export const warm = warmer(city, alerts);
export const first = Promise.all([city.first, alerts.first]);
export const show = createView([city, alerts, amounts, outlook, air], () => {
  const now = seconds();
  const shown = activeAlerts(alerts.state.data, now);
  paint($('ec-alerts'), () => shown.map((alert) => alertCard(alert, now)));
  paint($('ec-check'), () => checkLine(shown.length, now));
  drawSun(now);
  drawForecast();
  look();
  outlook.want();
}, [readings]);

/** Soleil, qualité de l'air et lune. Le soir, le bulletin peut déjà donner le soleil du lendemain : le jour est écrit. */
function drawSun(now) {
  const sun = upcoming(city.state.data, now)?.sun;
  $('sun').hidden = false;
  paint($('sun'), () => {
    const row = (glyph, label, value, ...details) => el('div', {}, glyph, el('dt', {}, label), el('dd', {}, el('b', {}, value), ...details.map((detail) => el('span', {}, ...[detail].flat()))));
    const moon = moonAt(now);
    const phases = [['Pleine lune', 'pleine le {day}', moon.full], ['Nouvelle lune', 'nouvelle le {day}', moon.dark]].filter(([name]) => name !== moon.phase).sort((a, b) => a[2] - b[2]);
    const index = airNow(air.state.data, now);
    // La lune en dernier : c'est la tuile la plus longue, et la dernière prend toute la largeur sur téléphone.
    const rows = [
      row(icon('air'), tr('Qualité de l’air'), index === null ? (air.state.failing || air.state.data ? '–' : '…') : `~${index > 10 ? '10+' : index}`,
        ...(index === null ? [] : [tr(airRisk(index)), [`${tr('estimation')} `, el('a', { href: 'https://open-meteo.com/', rel: 'noopener' }, 'Open-Meteo')]])),
      row(el('svg', { class: 'icon moon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, el('circle', { cx: 12, cy: 12, r: 9.5 }), el('path', { d: moonPath(moon.angle) })),
        tr('Lune'), `${number(moon.lit * 100)} %`, tr(moon.phase), ...phases.map(([, text, t]) => tr(text, { day: monthDay(t) })),
        ...moonEvents(now, ...PLACE).map(({ t, rises }) => tr(rises ? 'lever {when}' : 'coucher {when}', { when: whenText(t, now) }))),
    ];
    if (!sun) return rows;
    const today = new Date(sun.rise * 1000).toDateString() === new Date(now * 1000).toDateString();
    const length = Math.round((sun.set - sun.rise) / 60);
    return [
      row(skyGlyph('sunrise'), today ? tr('Lever du soleil') : `${tr('Lever du soleil')}, ${dayName(sun.rise)}`, clock(sun.rise),
        tr('coucher à {time}', { time: clock(sun.set) }), tr('{h} h {m} min de jour', { h: Math.floor(length / 60), m: length % 60 })),
      ...rows,
    ];
  });
}

/** « Aucun avis » n'est dit qu'après une vérification récente. Sinon, l'app dit qu'elle ne sait pas. */
function checkLine(count, now) {
  const { at, failing, loading } = alerts.state;
  if (verified(alerts.state, now)) {
    return count ? [] : [el('p', { class: 'when' }, tr('Aucun avis officiel en vigueur, vérifié {when}', { when: whenText(at, now) }))];
  }
  if (loading && !failing) return [el('p', { class: 'when' }, tr('Vérification des avis officiels…'))];
  return [el('div', { class: 'trouble' },
    el('p', { class: 'when warn' }, `${tr('Impossible de vérifier les avis officiels.')}${at === null ? '' : tr(' Dernière vérification {when}.', { when: whenText(at, now) })} `,
      el('a', { href: OFFICIAL, rel: 'noopener' }, tr('Voir meteo.gc.ca'))),
    retryButton(alerts, 'avis'))];
}

function alertCard({ id, name, text, colorName, area, issued }, now) {
  return el('details', { class: 'band', 'data-keep': id },
    el('summary', {}, el('strong', officialText, capital(name)), ' ',
      el('span', { class: 'tier' }, [colorName && tr('Niveau {color}', { color: colorName }), issued && tr('émis {when}', { when: whenText(issued, now) })].filter(Boolean).join(', '), ' '),
      el('u', { class: 'tier' }, tr('Lire l’avis'))),
    text ? el('p', { class: 'text', ...officialText }, text) : el('p', { class: 'text' }, tr('Le texte de cet avis manque. Lis-le sur meteo.gc.ca.')),
    el('p', { class: 'tier' }, `${tr('Avis d’Environnement Canada')}${area ? `, ${area}` : ''}`));
}

function forecastCard(forecast, now) {
  const { failing, data } = city.state;
  const head = (title, ...rest) => el('div', { class: 'head' }, el('h2', {}, title), ...rest);
  if (!forecast) {
    return [el('section', { class: 'card' }, head(tr('Prévisions')), ...without())];
  }
  function without() {
    if (failing) return [trouble(city, 'previsions', tr('Prévisions indisponibles pour le moment.'))];
    // Un bulletin trop ancien n'est pas montré, même si la source répond.
    return data && !city.state.loading ? [el('p', { class: 'when' }, tr('Aucune prévision récente publiée.'))] : [waiting(tr('Lecture des prévisions…'), 460)];
  }
  const plans = forecast.hours.map((hour) => planHour(hour, forecast.precipitation ?? []));
  const values = amounts.valuesFor(forecast.issued);
  const parts = forecast.hours.map((hour, i) => amountsAt(hour, plans[i], values, amounts.state.failing));
  // Une échelle par unité, avec un minimum : une petite quantité garde une petite barre.
  const top = { mm: 4, cm: 2 };
  for (const { kind, value } of parts.flat().filter(Boolean)) if (value) top[KINDS[kind][2]] = Math.max(top[KINDS[kind][2]], value);
  const notes = [[/^Verglas/, 'Verglas : pluie ou bruine verglaçante.'], [/^Poudrerie/, 'Poudrerie : neige soulevée par le vent ; elle réduit la visibilité.'], [/\?$/, '« ? » : c’est possible, sans être la prévision principale.']].flatMap(([kind, note]) => (forecast.hours.some(({ hazard }) => kind.test(hazard ?? '')) ? [note] : []));
  const marked = forecast.hours.some(({ hazard }) => hazard); // une ligne de plus, seulement s'il y a un mot à écrire
  const hours = forecast.hours.map(({ t, temp, sky, hazard, condition, chance, ...air }, i) => el('li', {},
    el('span', { class: 'hour' }, hourText(new Date(t * 1000).getHours())),
    skyGlyph(sky),
    ...(marked ? [el('span', { class: 'hazard', 'aria-hidden': 'true' }, hazard ? tr(hazard) : '')] : []),
    el('span', { class: 'sr' }, condition ?? ''),
    el('b', {}, degrees(temp)),
    ...amountCell(parts[i], top),
    el('span', { class: 'chance' }, chance === null ? '' : `${number(chance)} %`,
      el('span', { class: 'sr' }, tr(' de probabilité de précipitations'))),
    ...windCell(air)));
  return [el('section', { class: 'card' },
    head(tr('Prochaines heures'), el('p', { class: 'when' }, tr('émises {when}', { when: whenText(forecast.issued, now) }))),
    ...(failing ? [trouble(city, 'previsions', tr('Source injoignable.'))] : []),
    ...totals(forecast, now),
    ...(hours.length ? [el('ul', { class: 'hours', tabindex: 0, 'data-keep': 'heures', 'aria-label': tr('Prochaines heures : température, précipitations et vent') }, ...hours)] : []),
    ...amountNote(plans, parts),
    ...(notes.length ? [el('p', { class: 'when note' }, notes.map((note) => tr(note)).join(' '))] : [])),
  el('section', { class: 'card' },
    head(tr('Prochains jours')),
    ...dayChart(forecast),
    el('div', { class: 'days' }, ...forecast.days.map((day, i) => dayRow(day, dayWindow(forecast.issued, i).from))))];
}

const FULL = { rain: tr(' de pluie'), snow: tr(' de neige'), freezing: tr(' de pluie verglaçante') };
const small = (value) => (value === 0 ? '0' : value < 0.05 ? `< ${number(0.1, 1)}` : number(value, 1));
/** Une petite barre et sa valeur. « ~ » : valeur du modèle seule. « – » : inconnue, jamais zéro. */
function amountCell(part, top) {
  if (part === null) return [el('span', { class: 'bar' }), el('span', { class: 'amount' }, '…')];
  const shown = part.filter(({ value, model }) => value === null || !model || value >= 0.1);
  const [first] = shown;
  const height = first?.value ? Math.max(2, (first.value / top[KINDS[first.kind][2]]) * 44) : 0;
  return [
    el('span', { class: `bar ${first?.kind ?? ''}` }, ...(height ? [el('i', { style: `height: ${height.toFixed(1)}px` })] : [])),
    ...(shown.length ? shown : [null]).map((amount) => (!amount ? el('span', { class: 'amount' }, ...(part.length ? [`< ${number(0.1, 1)}`] : [])) // annoncé, mais presque rien selon le modèle
      : el('span', { class: 'amount' }, amount.value === null ? '–' : `${amount.model ? '~' : ''}${small(amount.value)} `,
        ...(amount.value === null ? [] : [el('small', {}, KINDS[amount.kind][2])]), el('span', { class: 'sr' }, FULL[amount.kind])))),
  ];
}

/** Vent du bulletin : vitesse, direction, rafales. Trois lignes réservées, pour garder les heures alignées. */
function windCell({ wind = null, gust = null, from = null }) {
  const side = wind && from ? directionText(from) : '';
  return [
    el('span', { class: 'blow', 'aria-hidden': 'true' }, ...(wind === null ? [] : [
      el('span', {}, el('b', {}, number(wind)), ' ', el('small', {}, 'km/h')), el('span', {}, side), el('span', {}, gust === null ? '' : tr('raf. {v}', { v: number(gust) }))])),
    ...(wind === null ? [] : [el('span', { class: 'sr' }, [`${tr('vent {v} km/h', { v: number(wind) })} ${side}`.trim(), gust !== null && tr('rafales {v}', { v: number(gust) })].filter(Boolean).join(lang === 'ar' ? '، ' : ', '))]),
  ];
}

/** Au milieu d'une phrase ; l'anglais garde la majuscule des jours. */
const nameOf = (name) => (lang === 'en' && !/^to/i.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));
/** Totaux du bulletin pour les heures affichées, et la pluie déjà mesurée pour la période en cours. */
function totals({ hours, precipitation = [] }, now) {
  const last = hours.at(-1)?.t ?? now;
  const open = precipitation.filter(({ total }) => total && total.spans.at(-1).to > now && total.spans[0].from <= last);
  if (!open.length) return [];
  const [{ total: { kind, spans: [{ from }] } }] = open;
  const fallen = kind === 'rain' && from <= now ? rainSince(from, now) : null;
  return [el('div', { class: 'totals' },
    ...open.map(({ name, total }) => el('p', {}, el('b', {}, total.text), total.text.endsWith('.') ? ` (${nameOf(name)})` : `${lang === 'es' || lang === 'ar' ? ',' : ''} ${nameOf(name)}`)),
    ...(fallen === null ? [] : [el('p', { class: 'when' }, tr('Déjà tombé à la station depuis {hour} : {v} mm', { hour: hourText(new Date(from * 1000).getHours()), v: number(fallen, 1) }))]))];
}

function amountNote(plans, parts) {
  const all = parts.flat().filter(Boolean);
  const notes = [];
  if (plans.some((plan) => plan?.total)) {
    notes.push(tr(all.some(({ even }) => even) ? 'Total : bulletin officiel. Répartition par heure : selon le modèle, ou égale quand il ne la précise pas.'
      : 'Total : bulletin officiel. Répartition par heure : estimation selon le modèle.'));
  }
  if (plans.some(Boolean)) notes.push(tr('L’heure du début est approximative.'));
  if (all.some(({ model, value }) => model && value >= 0.1)) notes.push(tr('« ~ » : modèle seul, sans total officiel.'));
  if (parts.some((part) => part?.length && part.every(({ model, value }) => model && value !== null && value < 0.1))) notes.push(tr('« < 0,1 » : le modèle ne prévoit presque rien pour cette heure, même si le bulletin annonce des précipitations.'));
  return notes.length ? [el('p', { class: 'when note' }, notes.join(' '))] : [];
}

/** Pluie, neige et probabilité de chaque jour. « ~ » : modèles. « – » : quantité non publiée. */
function dayChart(forecast) {
  const days = planDays(forecast, outlook.values());
  const waits = !outlook.state.failing;
  const top = { mm: 10, cm: 5 };
  for (const { kind, value, high } of days.flatMap(({ amounts }) => amounts)) top[KINDS[kind][2]] = Math.max(top[KINDS[kind][2]], value ?? 0, high ?? 0);
  const text = ({ value, model }, format) => (value === undefined && waits ? '…' : value === null || value === undefined ? '–' : `${model ? '~' : ''}${format(value)}`);
  const size = (value) => (value >= 10 ? number(value) : value < 0.1 ? '0' : number(value, value % 1 ? 1 : 0));
  const tall = (kind, value) => (value >= 0.1 ? Math.max(2, (value / top[KINDS[kind][2]]) * 56).toFixed(1) : 0);
  const wide = ({ value, high }) => high >= 1 && Math.round(high) > Math.round(value);
  // Les isolats gardent « ~0–29 » dans cet ordre en arabe.
  const amountText = (amount) => (wide(amount) ? `\u2066~${number(amount.value)}–${number(amount.high)}\u2069` : text(amount, size));
  const all = days.flatMap(({ chance, amounts }) => [chance, ...amounts]);
  return [
    el('ul', { class: 'outlook', 'aria-label': tr('Prochains jours : pluie, neige et probabilité de précipitations') }, ...days.map(({ from, chance, amounts }) => el('li', {},
      el('span', { class: 'hour' }, weekday(from)),
      el('span', { class: 'chance' }, text(chance, number), ' %', el('span', { class: 'sr' }, tr(' de probabilité de précipitations'))),
      el('span', { class: 'bars' }, ...amounts.map((amount) => el('span', { class: `reach${wide(amount) ? ' wide' : ''}`, style: `height: ${tall(amount.kind, wide(amount) ? amount.high : amount.value)}px` },
        el('i', { class: amount.kind, style: `height: ${tall(amount.kind, amount.value)}px` })))),
      ...amounts.map((amount) => el('span', { class: 'amount' }, amountText(amount), ' ', el('small', {}, KINDS[amount.kind][2]), el('span', { class: 'sr' }, FULL[amount.kind])))))),
    el('p', { class: 'when note keys' }, el('span', {}, el('i', { class: 'rain' }), tr('pluie (mm)')), ' ', el('span', {}, el('i', { class: 'snow' }), tr('neige (cm)')), ' ', el('span', {}, tr('% : probabilité de précipitations'))),
    el('p', { class: 'when note' }, [
      days.some(({ amounts }) => amounts.some(({ value, model }) => value && !model)) && tr('Quantités du bulletin officiel : milieu de la fourchette, jour et nuit.'),
      all.some(({ model }) => model) && tr('« ~ » : modèles, sans total officiel. Du modèle le plus bas au plus haut, en pointillé : un grand écart veut dire que la prévision est incertaine. Probabilité d’au moins 1 mm en 24 h.'),
      all.some(({ value }) => value === null || (value === undefined && !waits)) && tr('« – » : valeur inconnue.'),
    ].filter(Boolean).join(' '),
    ...(days.some(({ amounts }) => amounts.some(({ model, value }) => model && value !== null && value !== undefined)) ? [' ', el('a', { href: 'https://open-meteo.com/', rel: 'noopener' }, tr('Quantités des modèles : Open-Meteo'))] : [])),
  ];
}

function dayRow({ day, night }, from) {
  const main = day ?? night;
  return el('details', { 'data-keep': `jour-${main.name}` },
    el('summary', {},
      el('span', { class: 'name' }, main.name, ' ', el('small', {}, monthDay(from))),
      skyGlyph(main.sky),
      el('span', { class: 'short' }, main.short ?? ''),
      // En soirée, le bulletin commence par une nuit seule ; il finit par un jour sans sa nuit.
      day ? el('b', { class: 'high' }, degrees(day.temp)) : el('span', { class: 'high none', 'aria-hidden': 'true' }, '–'),
      night ? el('span', { class: 'low' }, el('span', { class: 'sr' }, tr('nuit ')), degrees(night.temp)) : el('span', { class: 'low', 'aria-hidden': 'true' }, '–')),
    el('p', officialText, main.text),
    ...(day && night ? [el('p', {}, el('strong', {}, tr('{name} : ', { name: night.name })), el('span', officialText, night.text))] : []));
}
