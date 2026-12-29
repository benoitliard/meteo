// Onglet Météo : mesures de la station.
import { onTick, paint, replace, trouble, waiting, warmer } from './block.js';
import { el, icon, skyGlyph, skyText } from './chart.js';
import { city } from './city.js';
import { hourNow } from './ec.js';
import { ageText, clock, dayClock, dayLabel, directionName, hourText, number, weekday } from './format.js';
import { lang, tr } from './lang.js';
import { STALE, isSilent, period, readings as source, spanOf } from './readings.js';
import { COLD } from './fallen.js';
import { createRecord } from './record.js';

const $ = (id) => document.getElementById(id);

let record = null;
let hovering = false;
let shownHours = null;
let drawn = null; // réponse déjà dessinée
let broken = false; // une donnée imprévue a interrompu le dessin
let active = false;

export const warm = warmer(source);
export const { first } = source;
export function show(visible) {
  if (visible === active) return;
  active = visible;
  if (visible) render();
  source.setActive(visible);
}

function render() {
  if (!active) return;
  const { data, failing, loading } = source.state;
  if (failing && data?.station && !loading) {
    // La période affichée reste celle des données disponibles.
    period.hours = spanOf(data.history);
    const choice = document.querySelector(`#ranges input[value="${period.hours}"]`);
    if (choice) choice.checked = true;
  }
  if (!loading) $('charts').classList.remove('loading');
  renderState();
  if (data === drawn) return;
  drawn = data;
  broken = false;
  try {
    if (data?.station) renderMeasures(data);
  } catch (error) {
    console.warn('Affichage :', error);
    broken = true;
    renderState();
  }
}

function renderMeasures(data) {
  const { station, day, history } = data;
  const label = tr({ 24: '24 h', 48: '48 h', 168: '7 jours', 720: '30 jours' }[spanOf(history)]);

  $('tiles').replaceChildren(
    tile('wind', tr('Vent'), `${number(station.wind_kmh)} km/h`, [windName(station), tr('rafales {v}', { v: number(station.gust_kmh) })].filter(Boolean).join(', ')),
    // Le pluviomètre ne mesure pas la neige : par temps froid, son zéro ne dit rien.
    day.tempMin !== null && day.tempMin <= COLD
      ? tile('rain', tr('Pluie, 24 h'), day.rainTotal > 0 ? `${number(day.rainTotal, 1)} mm` : '–', tr('la neige n’est pas mesurée ici'))
      : tile('rain', tr('Pluie, 24 h'), `${number(day.rainTotal, 1)} mm`, tr('aujourd’hui {v}', { v: number(station.rain_day_mm, 1) })),
    tile('humidity', tr('Humidité'), `${number(station.humidity)} %`, tr('rosée {v}°', { v: number(station.dewpoint_c, 1) })),
    tile('pressure', tr('Pression'), `${number(kpa(station.pressure_hpa), 1)} kPa`, ...trendOf(day.pressureTrend)),
    tile('uv', tr('Indice UV'), number(station.uv), uvText(station.uv)),
    tile('lightning', tr('Foudre, 24 h'), number(day.strikeTotal), day.strikeTotal === null ? '' : tr(day.strikeTotal > 1 ? 'éclairs' : 'éclair')));

  // Pendant la lecture du relevé, on ne le redessine pas sous le doigt.
  if (!hovering || shownHours !== spanOf(history)) renderRecord(history, label);
}

/** Flèche et tendance de la pression en 3 h, `change` en hPa. Moins de 1 hPa : stable. */
function trendOf(change) {
  if (change === null) return [''];
  const [arrow, word] = change > 1 ? ['rising', 'en hausse'] : change < -1 ? ['falling', 'en baisse'] : ['steady', 'stable'];
  return [icon(arrow), tr(word), ...(arrow === 'steady' ? [] : [el('br'), tr('{v} kPa en 3 h', { v: number(Math.abs(kpa(change)), 1) })])];
}

const tile = (iconName, label, value, ...detail) => el('div', {}, icon(iconName), el('dt', {}, label), el('dd', {}, el('b', {}, value), el('span', {}, ...detail)));
/** wind_dir indique d'où vient le vent. */
const windName = ({ wind_dir: from, wind_kmh: speed }) => (from === null || !speed ? '' : directionName(from));

const kpa = (hpa) => (hpa === null ? null : hpa / 10);
const uvText = (uv) => (uv === null ? '' : tr(uv < 3 ? 'faible' : uv < 6 ? 'modéré' : uv < 8 ? 'élevé' : uv < 11 ? 'très élevé' : 'extrême'));

function showTemp(text) {
  $('temp').textContent = text;
  $('temp').classList.toggle('long', text.length > 5);
}

/** L'icône et la couleur du bloc ; un ciel inconnu reste gris. */
function showSky(sky) {
  const known = skyText(sky) ? sky : null;
  $('now-card').dataset.sky = known ?? '';
  paint($('sky'), () => (known ? [skyGlyph(known)] : []));
}

/** Tout ce qui dépend de l'heure ou de l'état de la lecture. */
function renderState() {
  const { data, failing, loading } = source.state;
  const now = Date.now() / 1000;
  const station = data?.station;
  // Station muette, injoignable ou vide : la prévision officielle de l'heure la remplace, et le dit.
  const silent = isSilent(source.state, now);
  const relay = silent ? hourNow(city.state.data, now) : null;
  for (const id of ['now', 'say']) $(id).hidden = !station && !relay;
  $('tiles').hidden = !station || Boolean(relay);
  for (const id of ['measures', 'charts']) $(id).hidden = !station;
  paint($('station-state'), () => {
    const messages = [];
    if (data?.demo) messages.push(el('p', {}, tr('Données simulées')));
    if (broken) messages.push(el('p', {}, tr('Certaines mesures ne peuvent pas être affichées pour le moment.')));
    if (failing) messages.push(trouble(source, 'station', tr(station ? 'Station injoignable. Dernières mesures connues.' : 'Mesures de la station indisponibles pour le moment.')));
    else if (!data) return [waiting(tr('Lecture de la station…'), 330)];
    else if (!station) messages.push(el('p', {}, tr('En attente de la première lecture du hub.')));
    if (station) {
      if (silent && !failing && !relay) messages.push(el('p', {}, tr('Aucune lecture depuis {age}. Vérifie le hub et la station.', { age: ageText(now - station.lastSeen) })));
    }
    return messages.length ? [el('div', { class: 'notice' }, ...messages)] : [];
  });
  const low = /low/i.test(station?.battery || '');
  $('updated').hidden = !low;
  $('updated').textContent = low ? tr('Pile faible dans la station.') : '';
  if (relay) {
    for (const id of ['now', 'say']) $(id).classList.remove('old');
    showTemp(`${number(relay.temp)}°`);
    showSky(relay.sky);
    paint($('say'), () => [relay.condition ? `${relay.condition}. ` : '', el('span', {}, station && !failing
      ? tr('Station muette depuis {age}. Voici la prévision officielle en attendant.', { age: ageText(now - station.lastSeen) })
      : tr('La station ne répond pas. Voici la prévision officielle en attendant.'))]);
    $('origin').textContent = tr('Prévision d’Environnement Canada pour {hour}', { hour: hourText(new Date(relay.t * 1000).getHours()) });
    return;
  }
  if (!station) {
    showSky(null);
    $('origin').textContent = tr(failing || data ? 'Station de Baie-Saint-Paul : aucune mesure' : 'Station de Baie-Saint-Paul');
    return;
  }
  showTemp(`${number(station.temp_c, 1)}°`);
  const age = now - station.lastSeen;
  const old = age > STALE;
  for (const id of ['now', 'say', 'tiles']) $(id).classList.toggle('old', old);
  $('origin').textContent = tr(silent ? 'Station de Baie-Saint-Paul muette. Ancienne mesure, il y a {age}' : 'Station de Baie-Saint-Paul, il y a {age}', { age: ageText(age) });
  // Station muette ou injoignable : l'état du ciel n'est plus connu.
  const sky = old ? null : data.sky;
  showSky(sky);
  const { tempMin, tempMax } = data.day;
  paint($('say'), () => [
    [skyText(sky), station.feels_c === null ? null : tr('Ressenti {v}°', { v: number(station.feels_c, 1) })].filter(Boolean).map((text) => `${text}. `).join(''),
    ...(Number.isFinite(tempMin) && Number.isFinite(tempMax) ? [el('span', {}, tr('Entre {low}° et {high}° depuis 24 heures.', { low: number(tempMin, 1), high: number(tempMax, 1) }))] : []),
  ]);
}

/** Barres de pluie : par heure jusqu'à 48 h, par jour local au-delà. `named` : l'heure dit aussi son jour. */
function rainRows({ from, to, rain }, daily, named) {
  const rows = [];
  const date = new Date(from * 1000);
  if (daily) date.setHours(0, 0, 0, 0); else date.setMinutes(0, 0, 0);
  while (date / 1000 < to) {
    const t = date / 1000;
    const text = daily ? dayLabel(t) : `${named ? `${weekday(t)} ` : ''}${hourText(date.getHours())} – ${hourText((date.getHours() + 1) % 24)}`;
    if (daily) date.setDate(date.getDate() + 1); else date.setTime(date.getTime() + 3600e3);
    const end = date / 1000;
    rows.push({ t, end, label: text, amount: rain.filter((r) => r.t >= t && r.t < end).reduce((sum, r) => sum + r.amount, 0) });
  }
  return rows;
}

function renderRecord(history, label) {
  const span = spanOf(history);
  shownHours = span;
  const format = span === 24 ? clock : dayClock;
  const points = history.points.map((p) => ({ ...p, end: p.t + history.step, pressure: kpa(p.pressure), label: format(p.t) }));
  record = createRecord({ from: history.from, to: history.to, step: history.step, hours: span }, points, rainRows(history, span > 48, span > 24),
    tr('Pluie, total {period} : {v} mm', { period: label, v: number(history.stats.rainTotal, 1) }) + (points.some(({ tempMin }) => tempMin !== null && tempMin <= COLD) ? ` ${tr('(sans la neige)')}` : ''), (value) => { hovering = value; });
  replace($('charts'), [record.card, el('p', { class: 'when' }, tr('Une pression qui baisse annonce souvent du mauvais temps ; une pression qui monte, du beau temps.'))]); // garde les tableaux ouverts et le focus
  record.draw();
}

$('ranges').addEventListener('change', (event) => {
  period.hours = Number(event.target.value);
  hovering = false;
  $('charts').classList.add('loading');
  source.reload();
});

source.subscribe(render);
city.subscribe(render);
onTick(render);
new ResizeObserver(() => record?.draw()).observe($('charts'));
