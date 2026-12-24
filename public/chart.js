// Graphiques SVG : courbes ou barres, avec un curseur commun à tous les graphiques.
const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 160;
const PAD = { top: 16, right: 8, bottom: 22, left: 40 };

export function el(name, attributes = {}, ...children) {
  const svg = ['svg', 'path', 'line', 'text', 'circle', 'g'].includes(name);
  const node = svg ? document.createElementNS(NS, name) : document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) {
    // La CSP bloque l'attribut style, mais pas la propriété.
    if (key === 'style') node.style.cssText = value; else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

// Tracés de Lucide (https://lucide.dev), licence ISC, © Lucide Icons and Contributors.
const ICONS = {
  temperature: ['orange', 'M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0'],
  rain: ['blue', 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242M16 14v6M8 14v6M12 16v6'],
  wind: ['aqua', 'M12.8 19.6A2 2 0 1 0 14 16H2M17.5 8a2.5 2.5 0 1 1 2 4H2M9.8 4.4A2 2 0 1 1 11 8H2'],
  humidity: ['green', 'M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05M12.56 6.6A11 11 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97'],
  pressure: ['violet', 'M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0'],
  river: ['blue', 'M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1'],
  rising: ['blue', 'M12 19V5M5 12l7-7 7 7'],
  falling: ['blue', 'M12 5v14M19 12l-7 7-7-7'],
  uv: ['yellow', 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'],
  lightning: ['yellow', 'M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z'],
  alert: ['orange', 'M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01'],
  overflow: ['red', 'M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86zM12 8v4M12 16h.01'],
  unknown: ['muted', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01'],
  battery: ['orange', 'M22 14v-4M6 14v-4M4 6h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z'],
};

const HORIZON = 'M16 17a4 4 0 0 0-8 0M19.07 9.93l-1.41 1.41M2 17h2M20 17h2M4.93 9.93l1.41 1.41';
const CLOUD = 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242';
// état du ciel -> [texte, [couleur, tracé]...]
const SKY = {
  sunny: ['Ensoleillé', ICONS.uv],
  partly: ['Partiellement nuageux',
    ['yellow', 'M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.947 12.65a4 4 0 0 0-5.925-4.128'],
    ['muted', 'M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6']],
  cloudy: ['Nuageux', ['muted', 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9']],
  rain: ['Pluie', ['muted', CLOUD], ['blue', 'M16 14v6M8 14v6M12 16v6']],
  snow: ['Neige ou verglas', ['muted', CLOUD], ['blue', 'M8 15h.01M8 19h.01M12 17h.01M12 21h.01M16 15h.01M16 19h.01']],
  mix: ['Pluie et neige', ['muted', CLOUD], ['blue', 'M8 14v6M16 14v6M12 17h.01M12 21h.01']],
  fog: ['Brouillard', ['muted', `${CLOUD}M16 17H7M17 21H9`]],
  windy: ['Venteux', ICONS.wind],
  partlyNight: ['Passages nuageux', ['muted', 'M13 16a3 3 0 0 1 0 6H7a5 5 0 1 1 4.9-6z'],
    ['violet', 'M18.376 14.512a6 6 0 0 0 3.461-4.127c.148-.625-.659-.97-1.248-.714a4 4 0 0 1-5.259-5.26c.255-.589-.09-1.395-.716-1.248a6 6 0 0 0-4.594 5.36']],
  storm: ['Orage à proximité', ['muted', 'M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973'], ['yellow', 'M13 12l-3 5h4l-3 5']],
  night: ['Nuit', ['violet', 'M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401']],
  sunrise: ['Soleil levant', ['orange', `${HORIZON}M12 3v6M9 6l3-3 3 3`], ['muted', 'M22 21H2']],
  sunset: ['Soleil couchant', ['orange', `${HORIZON}M12 9V3M15 6l-3 3-3-3`], ['muted', 'M22 21H2']],
};

/** Icône du ciel seule : le texte voisin porte l'information. */
export function skyGlyph(name) {
  const paths = SKY[name]?.slice(1) ?? [];
  return el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    ...paths.map(([color, d]) => el('path', { d, style: `stroke: var(--${color})` })));
}

/** Grande icône du ciel et son texte ; rien si l'état est inconnu. */
export function skyIcon(name) {
  if (!SKY[name]) return [];
  return [skyGlyph(name), el('p', {}, SKY[name][0])];
}

/** Icône décorative : le texte voisin porte toujours l'information. */
export function icon(name) {
  const [color, d] = ICONS[name];
  return el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', style: `stroke: var(--${color})` }, el('path', { d }));
}

function niceTicks(min, max, floor) {
  const rough = (max - min) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const first = floor === undefined ? Math.floor(min / step) : Math.max(floor / step, Math.floor(min / step));
  const ticks = [];
  for (let i = first; ; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
    if (i * step >= max) return ticks;
  }
}

function timeTicks(from, to, hours, width) {
  const ticks = [];
  const date = new Date(from * 1000);
  if (hours === 24) {
    date.setMinutes(0, 0, 0);
    while (date / 1000 <= to) {
      if (date / 1000 > from && date.getHours() % (width < 420 ? 6 : 3) === 0) ticks.push([date / 1000, `${date.getHours()} h`]);
      date.setHours(date.getHours() + 1);
    }
  } else if (hours === 48) {
    const day = new Intl.DateTimeFormat('fr-CA', { weekday: 'short' });
    date.setMinutes(0, 0, 0);
    while (date / 1000 <= to) {
      const hour = date.getHours();
      if (date / 1000 > from && hour % (width < 420 ? 12 : 6) === 0) ticks.push([date / 1000, hour ? `${hour} h` : day.format(date)]);
      date.setHours(hour + 1);
    }
  } else {
    date.setHours(0, 0, 0, 0);
    const every = hours === 168 ? 1 : width < 640 ? 7 : 3;
    const format = new Intl.DateTimeFormat('fr-CA', hours === 168 ? { weekday: 'short' } : { day: 'numeric', month: 'short' });
    for (let i = 0; date / 1000 <= to; i++) {
      if (date / 1000 > from && i % every === 0) ticks.push([date / 1000, format.format(date)]);
      date.setDate(date.getDate() + 1);
    }
  }
  return ticks;
}

/**
 * spec : { icon, title, unit, decimals, bars, floor, minSpan, band: [clé min, clé max], series: [{ key, label, color }], marks: [{ value, color }], now: heure à repérer, rows: [{ t, end?, ... }] }
 * onHover(t | null) est appelé quand le curseur bouge ; la méthode show(t) l'affiche.
 */
export function createChart(spec, view, onHover) {
  const format = (v) => (v === null || v === undefined ? '–'
    : `${v.toLocaleString('fr-CA', { minimumFractionDigits: spec.decimals, maximumFractionDigits: spec.decimals })} ${spec.unit}`);
  const rows = spec.rows.filter((row) => spec.series.some((s) => row[s.key] !== null));
  const readout = el('p', { class: 'readout' });
  const card = el('section', { class: 'chart' },
    el('div', { class: 'chart-head' }, el('h2', {}, icon(spec.icon), spec.title), readout));
  if (!rows.length) {
    card.append(el('p', { class: 'empty' }, 'Aucune donnée pour cette période'));
    return { card, draw() {}, show() {} };
  }

  const id = spec.id ?? spec.title;
  const svg = el('svg', { role: 'img', tabindex: 0, 'data-keep': `courbe ${id}`, 'aria-label': `${spec.title}. Flèches gauche et droite pour lire les valeurs.` });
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
    const values = rows.flatMap((row) => [...spec.series.map((s) => s.key), ...(spec.band || [])].map((key) => row[key])).filter(Number.isFinite);
    let [min, max] = [Math.min(...values), Math.max(...values)];
    if (spec.floor !== undefined && spec.bars) min = spec.floor;
    if (max - min < spec.minSpan) {
      const middle = spec.floor === undefined ? (min + max) / 2 : Math.max((min + max) / 2, spec.floor + spec.minSpan / 2);
      [min, max] = [middle - spec.minSpan / 2, middle + spec.minSpan / 2];
    }
    const ticks = niceTicks(min, max, spec.floor);
    const [low, high] = [ticks[0], ticks.at(-1)];
    const base = HEIGHT - PAD.bottom;
    y = (v) => base - ((v - low) / (high - low)) * (base - PAD.top);

    const nodes = ticks.flatMap((v) => [
      el('line', { class: v === low ? 'axis' : 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v) }),
      el('text', { x: PAD.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString('fr-CA')),
    ]);
    for (const [t, label] of timeTicks(view.from, view.to, view.hours, width)) {
      if (x(t) > PAD.left + 14 && x(t) < width - 18) nodes.push(el('text', { x: x(t), y: HEIGHT - 5, 'text-anchor': 'middle' }, label));
    }
    // Un repère hors de l'échelle n'est pas tracé : il écraserait la courbe.
    for (const { value, color } of (spec.marks || []).filter((mark) => mark.value > low && mark.value < high)) {
      nodes.push(el('line', { class: 'threshold', x1: PAD.left, x2: width - PAD.right, y1: y(value), y2: y(value), style: `stroke: var(--${color})` }));
    }
    if (spec.band) nodes.push(band());
    nodes.push(...(spec.bars ? bars(base) : lines()));
    if (spec.band) nodes.push(...extremes());
    if (spec.now) {
      const at = x(spec.now);
      nodes.push(el('line', { class: 'cross', x1: at, x2: at, y1: PAD.top, y2: base }),
        el('text', { x: Math.max(PAD.left + 34, at), y: PAD.top - 5, 'text-anchor': 'middle' }, 'maintenant'));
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

  function band() {
    const [low, high] = spec.band;
    return el('path', {
      style: `fill: var(--${spec.series[0].color}); fill-opacity: .15`,
      d: runs(low).map((run) => `M${[...run.map((row) => point(row, high)), ...run.toReversed().map((row) => point(row, low))].join('L')}z`).join(''),
    });
  }

  function bars(base) {
    const { key, color } = spec.series[0];
    return rows.filter((row) => row[key] > 0).map((row) => {
      const left = x(Math.max(row.t, view.from));
      const slot = x(Math.min(row.end, view.to)) - left;
      const w = Math.min(24, Math.max(1, slot - 2));
      const h = Math.max(1, base - y(row[key]));
      const r = Math.min(4, w / 2, h);
      const x0 = left + (slot - w) / 2;
      return el('path', {
        style: `fill: var(--${color})`,
        d: `M${x0} ${base}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`,
      });
    });
  }

  function extremes() {
    const { color } = spec.series[0];
    const [low, high] = spec.band;
    const known = rows.filter((row) => row[low] !== null);
    const coldest = known.reduce((a, b) => (b[low] < a[low] ? b : a));
    const warmest = known.reduce((a, b) => (b[high] > a[high] ? b : a));
    if (warmest[high] - coldest[low] < 1) return [];
    return [[coldest, low, 16], [warmest, high, -9]].flatMap(([row, key, dy]) => {
      const cx = x(center(row));
      return [
        el('circle', { cx, cy: y(row[key]), r: 4, style: `fill: var(--${color}); stroke: var(--surface); stroke-width: 2px` }),
        el('text', { class: 'mark', y: y(row[key]) + dy, 'text-anchor': 'middle', x: Math.max(PAD.left + 22, Math.min(width - 28, cx)) }, format(row[key])),
      ];
    });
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
      ...(spec.bars ? [] : spec.series.filter((s) => row[s.key] !== null).map((s) => el('circle', {
        cx, cy: y(row[s.key]), r: 5, style: `fill: var(--${s.color}); stroke: var(--surface); stroke-width: 2px`,
      }))));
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
  const details = el('details', { 'data-keep': `tableau ${spec.id ?? spec.title}` }, el('summary', {}, 'Voir le tableau'));
  details.addEventListener('toggle', () => {
    if (!details.open || details.children.length > 1) return;
    details.append(el('div', { class: 'table', tabindex: 0 }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Heure'), ...spec.series.map((s) => el('th', {}, s.label)))),
      el('tbody', {}, ...rows.toReversed().map((row) => el('tr', {},
        el('td', {}, row.label), ...spec.series.map((s) => el('td', {}, format(row[s.key])))))))));
  });
  return details;
}
