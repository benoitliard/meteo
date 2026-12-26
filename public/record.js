// Relevé de la station : cinq mesures empilées sur une seule échelle de temps, avec un seul curseur.
import { el, timeTicks } from './chart.js';
import { number } from './format.js';
import { tr } from './lang.js';

const LEFT = 2;
const RIGHT = 62; // place de la valeur, à droite
// hauteurs en px ; `points` : une courbe par clé, `bars` : la pluie, qui a ses propres intervalles
const LANES = [
  { name: tr('Température'), unit: '°C', key: 'temp', band: ['tempMin', 'tempMax'], decimals: 1, height: 104, span: 4, zero: true },
  { name: tr('Pluie'), unit: 'mm', key: 'amount', bars: true, decimals: 1, height: 56, floor: 0, span: 2 },
  { name: tr('Vent et rafales'), unit: 'km/h', key: 'wind', more: 'gust', decimals: 0, height: 62, floor: 0, span: 10 },
  { name: tr('Humidité'), unit: '%', key: 'humidity', decimals: 0, height: 50, span: 20 },
  { name: tr('Pression'), unit: 'kPa', key: 'pressure', decimals: 1, height: 60, span: 1 },
];
const GAP = 44; // titre de chaque mesure
const TOTAL = LANES.reduce((y, { height }) => y + GAP + height, 0);
const HEIGHT = TOTAL + 26;

/**
 * view : { from, to, step, hours }, points : [{ t, end, label, temp, … }], rain : [{ t, end, label, amount }], total : texte
 * onHover(vrai | faux) : le doigt est sur le graphique.
 */
export function createRecord(view, points, rain, total, onHover) {
  const lanes = [];
  let top = 0;
  for (const lane of LANES) {
    const rows = lane.bars ? rain : points;
    const keys = [lane.key, ...(lane.more ? [lane.more] : []), ...(lane.band ?? [])];
    const values = rows.flatMap((row) => keys.map((key) => row[key])).filter(Number.isFinite);
    let [low, high] = values.length ? [Math.min(...values), Math.max(...values)] : [0, 0];
    const range = values.length ? [low, high] : null;
    if (lane.floor !== undefined) low = lane.floor;
    if (high - low < lane.span) {
      if (lane.floor === undefined) low = (low + high - lane.span) / 2;
      high = low + lane.span;
    }
    top += GAP;
    const base = top + lane.height;
    lanes.push({ ...lane, rows, range, low, high, top, base, y: ((b, l, h) => (v) => b - ((v - l) / (h - l)) * lane.height)(base, low, high) });
    top = base;
  }

  const readout = el('p', { class: 'readout', 'aria-live': 'polite' });
  const svg = el('svg', { role: 'img', tabindex: 0, 'data-keep': 'relevé', height: HEIGHT,
    'aria-label': tr('Relevé : température, pluie, vent, humidité et pression. Flèches gauche et droite pour lire les valeurs. Un tableau suit.') });
  const card = el('div', { class: 'record' }, readout, svg, table(points, rain, view));
  let width = 0;
  let cursor;
  let index = null;
  const x = (t) => LEFT + ((t - view.from) / (view.to - view.from)) * (width - LEFT - RIGHT);
  const center = (row) => Math.max(view.from, Math.min(view.to, (row.t + row.end) / 2));
  const idle = () => { readout.textContent = total; };

  /** Une longue absence de mesure coupe la courbe. */
  function runs(rows, key) {
    const groups = [];
    let previous = -Infinity;
    for (const row of rows) {
      if (row[key] === null) continue;
      if (row.t - previous > view.step * 2.5) groups.push([]);
      groups.at(-1).push(row);
      previous = row.t;
    }
    return groups;
  }
  const spot = (lane, row, key) => `${x(center(row)).toFixed(1)} ${lane.y(row[key]).toFixed(1)}`;
  const line = (lane, key, style) => el('path', { class: 'line', style,
    d: runs(lane.rows, key).map((run) => `M${spot(lane, run[0], key)}h0${run.slice(1).map((row) => `L${spot(lane, row, key)}`).join('')}`).join('') });

  function drawLane(lane) {
    const { name, unit, key, more, band, bars, rows, range, decimals, y, base, low, high } = lane;
    const right = width - RIGHT;
    const nodes = [
      el('text', { class: 'k', x: LEFT, y: lane.top - 12 }, !bars ? `${name}, ${unit}` : tr(view.hours <= 48 ? '{name}, {unit} par heure' : '{name}, {unit} par jour', { name, unit })),
      el('line', { class: 'axis', x1: LEFT, x2: right, y1: base, y2: base }),
    ];
    if (!range) return [...nodes, el('text', { x: LEFT, y: base - 14 }, tr('Aucune mesure pour cette période'))];
    nodes.push(el('text', { x: width, y: lane.top - 12, 'text-anchor': 'end' }, bars ? tr('max. {v}', { v: number(range[1], decimals) }) : tr('{low} à {high}', { low: number(range[0], decimals), high: number(range[1], decimals) })));
    if (lane.zero && low < 0 && high > 0) nodes.push(el('line', { class: 'zero', x1: LEFT, x2: right, y1: y(0), y2: y(0) }), el('text', { x: right + 6, y: y(0) + 4 }, '0°'));
    if (band) {
      nodes.push(el('path', { style: 'fill: var(--soft); fill-opacity: .22', d: runs(rows, band[0])
        .map((run) => `M${[...run.map((row) => spot(lane, row, band[1])), ...[...run].reverse().map((row) => spot(lane, row, band[0]))].join('L')}z`).join('') }));
    }
    if (bars) {
      return [...nodes, ...rows.filter((row) => row[key] > 0).map((row) => {
        const left = x(Math.max(row.t, view.from));
        const w = Math.max(1, x(Math.min(row.end, view.to)) - left - 2);
        return el('rect', { x: left, y: Math.min(y(row[key]), base - 1), width: w, height: Math.max(1, base - y(row[key])), style: 'fill: var(--water)' });
      })];
    }
    if (more) nodes.push(line(lane, more, 'stroke: var(--soft); stroke-width: 1.25'));
    return [...nodes, line(lane, key, 'stroke: var(--ink)')];
  }

  /** Valeur à droite de chaque mesure : la dernière, ou celle sous le curseur. */
  function values(t) {
    return lanes.flatMap((lane) => {
      const { rows, key, more, bars, decimals, y, base } = lane;
      const known = rows.filter((row) => row[key] !== null);
      const row = t === null ? (bars ? null : known.at(-1)) : bars ? rows.find((one) => t >= one.t && t < one.end) : points[index];
      if (!row || row[key] === null) return [];
      const at = Math.min(base - 2, Math.max(lane.top + 10, y(row[key]) + 5));
      const mark = t === null || bars ? [] : [el('circle', { cx: x(center(row)), cy: y(row[key]), r: 4, style: 'fill: var(--ink); stroke: var(--page); stroke-width: 2px' })];
      return [...mark, el('text', { class: 'k', x: width, y: at, 'text-anchor': 'end' }, number(row[key], decimals)),
        ...(more && t !== null && row[more] !== null ? [el('text', { x: width, y: at + 15 > base ? at - 17 : at + 15, 'text-anchor': 'end' }, tr('raf. {v}', { v: number(row[more], decimals) }))] : [])];
    });
  }

  /** Les mêmes valeurs, en mots, pour un lecteur d'écran. */
  const spoken = (row) => lanes.map(({ name, unit, key, more, bars, decimals, rows }) => {
    const at = bars ? rows.find((one) => center(row) >= one.t && center(row) < one.end) : row;
    const v = number(at?.[key] ?? null, decimals);
    return `, ${tr('{name} : {v} {unit}', { name, unit, v: more ? tr('{v} et {w}', { v, w: number(row[more], decimals) }) : v })}`;
  }).join('');

  function select(i) {
    index = i;
    const row = i === null ? null : points[i];
    if (row) readout.replaceChildren(el('b', {}, row.label), el('span', { class: 'sr' }, spoken(row))); else idle();
    cursor?.replaceChildren(...(row ? [el('line', { class: 'cross', x1: x(center(row)), x2: x(center(row)), y1: GAP - 6, y2: TOTAL })] : []), ...values(row ? center(row) : null));
  }

  function draw() {
    if (!svg.clientWidth || svg.clientWidth === width) return;
    width = svg.clientWidth;
    svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
    const nodes = timeTicks(view.from, view.to, view.hours, width).filter(([t]) => x(t) > LEFT + 14 && x(t) < width - RIGHT - 8).flatMap(([t, label]) => [
      el('line', { class: 'grid', x1: x(t), x2: x(t), y1: GAP - 6, y2: TOTAL }),
      el('text', { x: x(t), y: HEIGHT - 6, 'text-anchor': 'middle' }, label)]);
    cursor = el('g');
    svg.replaceChildren(...nodes, ...lanes.flatMap(drawLane), cursor);
    select(index);
  }

  function move(t) {
    if (!points.length) return;
    let best = 0;
    points.forEach((row, i) => { if (Math.abs(center(row) - t) < Math.abs(center(points[best]) - t)) best = i; });
    // Pas de mesure proche de cet instant : mieux vaut ne rien afficher qu'une valeur éloignée.
    select(Math.abs(center(points[best]) - t) > view.step * 2.5 ? null : best);
    onHover(true);
  }
  const leave = () => { select(null); onHover(false); };
  const pointer = (event) => {
    const ratio = (event.clientX - svg.getBoundingClientRect().left - LEFT) / (width - LEFT - RIGHT);
    move(view.from + Math.max(0, Math.min(1, ratio)) * (view.to - view.from));
  };
  svg.addEventListener('pointerdown', pointer);
  svg.addEventListener('pointermove', pointer);
  svg.addEventListener('pointerleave', leave);
  svg.addEventListener('blur', leave);
  svg.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || !points.length) return;
    event.preventDefault();
    select(index === null ? points.length - 1 : Math.max(0, Math.min(points.length - 1, index + step)));
    onHover(true);
  });
  idle();
  return { card, draw };
}

function table(points, rain, view) {
  const details = el('details', { 'data-keep': 'tableau relevé' }, el('summary', {}, tr('Voir les tableaux')));
  const build = (caption, heads, rows) => el('div', { class: 'table', tabindex: 0 }, el('table', {}, el('caption', {}, caption),
    el('thead', {}, el('tr', {}, ...heads.map((head) => el('th', { scope: 'col' }, head)))),
    el('tbody', {}, ...[...rows].reverse().map((cells) => el('tr', {}, ...cells.map((cell) => el('td', {}, cell)))))));
  details.addEventListener('toggle', () => {
    if (!details.open || details.children.length > 1) return;
    details.append(
      build(tr('Mesures'), [tr('Heure'), '°C', tr('Vent, km/h'), tr('Rafales'), tr('Humidité, %'), 'kPa'], points.map((p) => [
        p.label, number(p.temp, 1), number(p.wind), number(p.gust), number(p.humidity), number(p.pressure, 1)])),
      build(tr(view.hours <= 48 ? 'Pluie par heure' : 'Pluie par jour'), [view.hours <= 48 ? tr('Heure') : tr('Jour'), 'mm'], rain.map((r) => [r.label, number(r.amount, 1)])));
  });
  return details;
}
