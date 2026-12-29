// Éléments de page, icônes et graphiques SVG à courbes.
import { hourText, monthDay, number, weekday } from './format.js';
import { locale, shown, shownInChart, tr } from './lang.js';

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 160;
const PAD = { top: 16, right: 8, bottom: 22, left: 40 };

export function el(name, attributes = {}, ...children) {
  const svg = ['svg', 'path', 'line', 'text', 'circle', 'g', 'rect'].includes(name);
  const node = svg ? document.createElementNS(NS, name) : document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) {
    // La CSP bloque l'attribut style, mais pas la propriété.
    if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, key.startsWith('aria-') ? shown(String(value)) : value);
  }
  // Un texte officiel (attribut lang) n'est jamais modifié.
  node.append(...children.map((child) => (typeof child === 'string' && !attributes.lang ? (name === 'text' ? shownInChart : shown)(child) : child)));
  return node;
}

// Tracés de Lucide (https://lucide.dev), licence ISC, © Lucide Icons and Contributors.
const ICONS = {
  flame: 'M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4',
  expand: 'M9 3H3v6M15 3h6v6M21 15v6h-6M3 15v6h6',
  shrink: 'M3 9h6V3M21 9h-6V3M15 21v-6h6M9 21v-6H3',
  out: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  bolt: 'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z',
  temperature: 'M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0',
  rain: 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242M16 14v6M8 14v6M12 16v6',
  wind: 'M12.8 19.6A2 2 0 1 0 14 16H2M17.5 8a2.5 2.5 0 1 1 2 4H2M9.8 4.4A2 2 0 1 1 11 8H2',
  humidity: 'M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05M12.56 6.6A11 11 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97',
  pressure: 'M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0',
  river: 'M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1',
  rising: 'M12 19V5M5 12l7-7 7 7',
  falling: 'M12 5v14M19 12l-7 7-7-7',
  steady: 'M5 12h14M12 5l7 7-7 7',
  uv: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  lightning: 'M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  alert: 'M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
  overflow: 'M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86zM12 8v4M12 16h.01',
  unknown: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01',
  info: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0M12 11v6M12 7.5v.01',
  close: 'M18 6L6 18M6 6l12 12',
  air: 'M12 3v10M8.5 8.5 12 13l3.5-4.5M8 6c-3 2-5 7-5 12 0 2 1 3 2.5 3C8 21 9 19 9 16V9M16 6c3 2 5 7 5 12 0 2-1 3-2.5 3C16 21 15 19 15 16V9',
  camera: 'M16 13l5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
  play: 'M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z',
  pause: 'M7 4h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM15 4h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z',
  battery: 'M22 14v-4M6 14v-4M4 6h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
};

const HORIZON = 'M16 17a4 4 0 0 0-8 0M19.07 9.93l-1.41 1.41M2 17h2M20 17h2M4.93 9.93l1.41 1.41';
const CLOUD = 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242';
// état du ciel -> [texte, tracés...]
const SKY = {
  sunny: ['Ensoleillé', ICONS.uv],
  partly: ['Partiellement nuageux',
    'M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.947 12.65a4 4 0 0 0-5.925-4.128',
    'M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6'],
  cloudy: ['Nuageux', 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9'],
  rain: ['Pluie', CLOUD, 'M16 14v6M8 14v6M12 16v6'],
  snow: ['Neige ou verglas', CLOUD, 'M8 15h.01M8 19h.01M12 17h.01M12 21h.01M16 15h.01M16 19h.01'],
  pellets: ['Grésil', CLOUD, 'M5.7 15.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M14.7 15.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M10.2 19.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0'],
  snowPellets: ['Neige et grésil', CLOUD, 'M12 14.5h.01M8 21h.01M16 21h.01M5.7 16a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M14.7 16a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0'],
  freezing: ['Pluie verglaçante', CLOUD, 'M8 14v4M12 15v3M16 14v4M6 22h12'],
  blowing: ['Poudrerie', CLOUD, 'M8 14.5h.01M12 15.5h.01M16 14.5h.01M7 18.5h9a1.7 1.7 0 1 1-1.5 2.5M4 21.5h6'],
  drizzle: ['Bruine', CLOUD, 'M8 15v1M8 20v1M12 17.5v1M16 15v1M16 20v1'],
  tornado: ['Tornade ou trombe', 'M21 4H3M18 8H6M19 12H9M16 16h-6M11 20H9'],
  mix: ['Pluie et neige', CLOUD, 'M8 14v6M16 14v6M12 17h.01M12 21h.01'],
  fog: ['Brouillard', `${CLOUD}M16 17H7M17 21H9`],
  windy: ['Venteux', ICONS.wind],
  partlyNight: ['Passages nuageux', 'M13 16a3 3 0 0 1 0 6H7a5 5 0 1 1 4.9-6z',
    'M18.376 14.512a6 6 0 0 0 3.461-4.127c.148-.625-.659-.97-1.248-.714a4 4 0 0 1-5.259-5.26c.255-.589-.09-1.395-.716-1.248a6 6 0 0 0-4.594 5.36'],
  storm: ['Orage à proximité', 'M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973', 'M13 12l-3 5h4l-3 5'],
  night: ['Nuit', 'M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401'],
  sunrise: ['Soleil levant', `${HORIZON}M12 3v6M9 6l3-3 3 3`, 'M22 21H2'],
  sunset: ['Soleil couchant', `${HORIZON}M12 9V3M15 6l-3 3-3-3`, 'M22 21H2'],
};

/** Icône du ciel seule : le texte voisin porte l'information. */
export function skyGlyph(name) {
  return el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ...(SKY[name]?.slice(1) ?? []).map((d) => el('path', { d })));
}

export const skyText = (name) => (SKY[name] ? tr(SKY[name][0]) : null);

export const iconPath = (name) => ICONS[name];
/** Icône décorative : le texte voisin porte toujours l'information. */
export const icon = (name) => el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, el('path', { d: ICONS[name] }));

function niceTicks(min, max) {
  const rough = (max - min) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const first = Math.floor(min / step);
  const ticks = [];
  for (let i = first; ; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
    if (i * step >= max) return ticks;
  }
}

export function timeTicks(from, to, hours, width) {
  const ticks = [];
  const date = new Date(from * 1000);
  if (hours === 24) {
    date.setMinutes(0, 0, 0);
    while (date / 1000 <= to) {
      if (date / 1000 > from && date.getHours() % (width < 420 ? 6 : 3) === 0) ticks.push([date / 1000, hourText(date.getHours())]);
      date.setHours(date.getHours() + 1);
    }
  } else if (hours === 48) {
    date.setMinutes(0, 0, 0);
    while (date / 1000 <= to) {
      const hour = date.getHours();
      if (date / 1000 > from && hour % (width < 420 ? 12 : 6) === 0) ticks.push([date / 1000, hour ? hourText(hour) : weekday(date / 1000)]);
      date.setHours(hour + 1);
    }
  } else {
    date.setHours(0, 0, 0, 0);
    const every = hours === 168 ? 1 : width < 640 ? 7 : 3;
    const format = hours === 168 ? weekday : monthDay;
    for (let i = 0; date / 1000 <= to; i++) {
      if (date / 1000 > from && i % every === 0) ticks.push([date / 1000, format(date / 1000)]);
      date.setDate(date.getDate() + 1);
    }
  }
  return ticks;
}

/**
 * spec : { title, unit, decimals, minSpan, series: [{ key, label, color }], marks: [{ value, color }], now: heure à repérer, rows: [{ t, end?, ... }] }
 * onHover(t | null) est appelé quand le curseur bouge ; la méthode show(t) l'affiche.
 */
export function createChart(spec, view, onHover) {
  const format = (v) => (v === null || v === undefined ? '–' : `${number(v, spec.decimals)} ${spec.unit}`);
  const rows = spec.rows.filter((row) => spec.series.some((s) => row[s.key] !== null));
  const readout = el('p', { class: 'readout' });
  const card = el('section', { class: 'chart' },
    el('div', { class: 'chart-head' }, el('h2', {}, spec.title), readout));
  if (!rows.length) {
    card.append(el('p', { class: 'empty' }, tr('Aucune donnée pour cette période')));
    return { card, draw() {}, show() {} };
  }

  const id = spec.id ?? spec.title;
  const svg = el('svg', { role: 'img', tabindex: 0, 'data-keep': `courbe ${id}`, 'aria-label': tr('{title}. Flèches gauche et droite pour lire les valeurs.', { title: spec.title }) });
  card.append(svg, table(spec, rows, view, format));
  let width = 0;
  let cursor;
  let index = null;

  const x = (t) => PAD.left + ((t - view.from) / (view.to - view.from)) * (width - PAD.left - PAD.right);
  const center = (row) => Math.max(view.from, Math.min(view.to, (row.t + row.end) / 2));
  let y;

  function draw() {
    if (!svg.clientWidth || svg.clientWidth === width) return;
    width = svg.clientWidth;
    svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
    const values = rows.flatMap((row) => spec.series.map((s) => row[s.key])).filter(Number.isFinite);
    let [min, max] = [Math.min(...values), Math.max(...values)];
    if (max - min < spec.minSpan) {
      const middle = (min + max) / 2;
      [min, max] = [middle - spec.minSpan / 2, middle + spec.minSpan / 2];
    }
    const ticks = niceTicks(min, max);
    const [low, high] = [ticks[0], ticks.at(-1)];
    const base = HEIGHT - PAD.bottom;
    y = (v) => base - ((v - low) / (high - low)) * (base - PAD.top);

    const nodes = ticks.flatMap((v) => [
      el('line', { class: v === low ? 'axis' : 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v) }),
      el('text', { x: PAD.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString(locale)),
    ]);
    for (const [t, label] of timeTicks(view.from, view.to, view.hours, width)) {
      if (x(t) > PAD.left + 14 && x(t) < width - 18) nodes.push(el('text', { x: x(t), y: HEIGHT - 5, 'text-anchor': 'middle' }, label));
    }
    // Un repère hors de l'échelle n'est pas tracé : il écraserait la courbe.
    for (const { value, color } of (spec.marks || []).filter((mark) => mark.value > low && mark.value < high)) {
      nodes.push(el('line', { class: 'threshold', x1: PAD.left, x2: width - PAD.right, y1: y(value), y2: y(value), style: `stroke: var(--${color})` }));
    }
    nodes.push(...lines());
    if (spec.now) {
      const at = x(spec.now);
      nodes.push(el('line', { class: 'cross', x1: at, x2: at, y1: PAD.top, y2: base }),
        el('text', { x: Math.max(PAD.left + 34, at), y: PAD.top - 5, 'text-anchor': 'middle' }, tr('maintenant')));
    }
    cursor = el('g', { visibility: 'hidden' });
    svg.replaceChildren(...nodes, cursor);
    if (index !== null) select(index);
  }

  /** Un trou de plus de deux pas et demi coupe la courbe : on ne dessine pas de données manquantes. */
  function runs(key) {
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

  const point = (row, key) => `${x(center(row)).toFixed(1)} ${y(row[key]).toFixed(1)}`;

  function lines() {
    return spec.series.map(({ key, color }) => el('path', {
      class: 'line',
      style: `stroke: var(--${color})`,
      d: runs(key).map((run) => `M${point(run[0], key)}h0${run.slice(1).map((row) => `L${point(row, key)}`).join('')}`).join(''),
    }));
  }

  function select(i) {
    index = i;
    const row = rows[i];
    const time = el('span', {}, row.label);
    readout.replaceChildren(time, ...spec.series.flatMap((s) => [
      ...(spec.series.length > 1 ? [el('i', { class: 'key', style: `background: var(--${s.color})` })] : [' · ']),
      el('b', {}, format(row[s.key])),
    ]));
    if (!cursor) return;
    const cx = x(center(row));
    cursor.replaceChildren(
      el('line', { class: 'cross', x1: cx, x2: cx, y1: PAD.top, y2: HEIGHT - PAD.bottom }),
      ...spec.series.filter((s) => row[s.key] !== null).map((s) => el('circle', {
        cx, cy: y(row[s.key]), r: 5, style: `fill: var(--${s.color}); stroke: var(--page); stroke-width: 2px`,
      })));
    cursor.setAttribute('visibility', 'visible');
  }

  function idle() {
    index = null;
    cursor?.setAttribute('visibility', 'hidden');
    readout.replaceChildren(...(spec.series.length > 1
      ? spec.series.flatMap((s) => [el('i', { class: 'key', style: `background: var(--${s.color})` }), s.label])
      : [spec.summary || '']));
  }

  function show(t) {
    if (t === null) return idle();
    let best = 0;
    rows.forEach((row, i) => { if (Math.abs(center(row) - t) < Math.abs(center(rows[best]) - t)) best = i; });
    // Pas de valeur proche de cet instant : mieux vaut ne rien afficher qu'une valeur éloignée.
    const reach = Math.max(view.step * 2.5, (rows[best].end - rows[best].t));
    if (Math.abs(center(rows[best]) - t) > reach) idle(); else select(best);
  }

  const pointer = (event) => {
    const ratio = (event.clientX - svg.getBoundingClientRect().left - PAD.left) / (width - PAD.left - PAD.right);
    onHover(view.from + Math.max(0, Math.min(1, ratio)) * (view.to - view.from));
  };
  svg.addEventListener('pointerdown', pointer);
  svg.addEventListener('pointermove', pointer);
  svg.addEventListener('pointerleave', () => onHover(null));
  svg.addEventListener('blur', () => onHover(null));
  svg.addEventListener('keydown', (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = index === null ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, index + move));
    onHover(center(rows[next]));
  });
  idle();
  return { card, draw, show };
}

function table(spec, rows, view, format) {
  const details = el('details', { 'data-keep': `tableau ${spec.id ?? spec.title}` }, el('summary', {}, tr('Voir le tableau')));
  details.addEventListener('toggle', () => {
    if (!details.open || details.children.length > 1) return;
    details.append(el('div', { class: 'table', tabindex: 0 }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, tr('Heure')), ...spec.series.map((s) => el('th', {}, s.label)))),
      el('tbody', {}, ...[...rows].reverse().map((row) => el('tr', {},
        el('td', {}, row.label), ...spec.series.map((s) => el('td', {}, format(row[s.key])))))))));
  });
  return details;
}
