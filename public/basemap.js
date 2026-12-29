// Carte MapLibre GL JS (https://maplibre.org, licence BSD-3-Clause : maplibre-LICENSE.txt), servie par ce site.
// Rivage, lacs, rivières et limites : Natural Earth 1:10m (https://www.naturalearthdata.com), domaine public.
// Rivage du Québec : adapté de Statistique Canada, limites des provinces de 2021, par scripts/land.py du projet meteosimple.
import { BIRD_BOX } from './birds.js';
import { iconPath } from './chart.js';
import { ICE, SNOW } from './cover.js';
import { DEPTH_GRID } from './depth.js';
import { FLOW_BOX } from './flow.js';
import { ISLANDS, PLACES, VIEWS, boxOf, cornersOf } from './map.js';
import { tr } from './lang.js';
import { WIND_BOX } from './wind.js';

const MAX_ZOOM = 9.5; // plus près, le rivage et les données deviennent grossiers
const RADAR_OPACITY = 0.75;
const FONT = 'Barlow, sans-serif';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** [couche, propriété, couleur de style.css] : suit le thème clair ou sombre. */
const COLORS = [
  ['sea', 'background-color', '--sea'], ['land', 'fill-color', '--page'], ['snow-sea', 'fill-color', '--sea'], ['lake', 'fill-color', '--sea'],
  ['river', 'line-color', '--shore'], ['border', 'line-color', '--shore'], ['shore', 'line-color', '--shore'],
  ['places', 'circle-color', '--ink'], ['places', 'circle-stroke-color', '--page'],
  ['road-case', 'line-color', '--page'], ['trail-case', 'line-color', '--page'], ['road-dim', 'line-color', '--ink'],
  ['islands', 'text-color', '--soft'], ['islands', 'text-halo-color', '--page'],
  ['names', 'text-color', '--ink'], ['names', 'text-halo-color', '--page'],
];

/** Couleurs des routes, les mêmes que dans la liste (style.css). */
const roadColor = () => ['match', ['get', 'state'], ...['clear', 'partly', 'covered'].flatMap((name) => [name, css(`--road-${name}`)]), css('--road-unknown')];

/** Sentiers de motoneige. Aucune de ces couleurs ne veut dire ouvert ou fermé. */
const trailColor = () => ['match', ['get', 'class'], 'tq', css('--trail-tq'), 'regional', css('--trail-regional'), css('--trail-local')];

const banColor = () => ['match', ['get', 'ban'], 'access', css('--ban-access'), css('--ban-open')];

/** Repère carré, lisible sur les deux thèmes. */
function pin(name, paper, ink, width = 52) {
  const side = 52;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height: side });
  const context = canvas.getContext('2d');
  context.fillStyle = paper;
  context.strokeStyle = ink;
  context.lineWidth = 3;
  context.beginPath();
  context.roundRect(2, 2, width - 4, side - 4, 12);
  context.fill();
  context.stroke();
  context.translate(10, 10);
  context.scale(32 / 24, 32 / 24);
  Object.assign(context, { lineWidth: 2.2, lineCap: 'round', lineJoin: 'round' });
  if (name) context.stroke(new Path2D(iconPath(name)));
  return context.getImageData(0, 0, width, side);
}

/** Ajoute le fleuve et la mer : un grand rectangle, troué par les terres. */
export function withSea({ features }) {
  const shores = features.filter(({ properties }) => properties.kind === 'land').flatMap(({ geometry }) => geometry.coordinates.map(([shore]) => shore));
  const around = [[-90, 35], [-50, 35], [-50, 60], [-90, 60], [-90, 35]]; // plus grand que la carte
  return { type: 'FeatureCollection', features: [...features, { type: 'Feature', properties: { kind: 'sea' }, geometry: { type: 'Polygon', coordinates: [around, ...shores] } }] };
}

/** Sans le rivage, la carte sert quand même. */
async function readLand() {
  try {
    const response = await fetch(new URL('land.json?v=2', import.meta.url));
    if (!response.ok) throw new Error(`réponse ${response.status}`);
    return withSea(await response.json());
  } catch (error) {
    console.warn('Rivage :', error);
    return { type: 'FeatureCollection', features: [] };
  }
}

function style(land) {
  const only = (kind) => ['==', ['get', 'kind'], kind];
  const layers = [
    { id: 'sea', type: 'background' },
    { id: 'ice', type: 'raster', source: 'ice', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } }, // sous la terre : les cases débordent sur la rive
    ...['waves', 'water', 'depth'].map((id) => ({ id, type: 'raster', source: id, layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.9, 'raster-fade-duration': 0 } })),
    { id: 'land', type: 'fill', source: 'land', filter: only('land') },
    { id: 'snow', type: 'raster', source: 'snow', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } }, // sous l'eau : le vrai rivage la découpe
    { id: 'snow-sea', type: 'fill', source: 'land', filter: only('sea'), layout: { visibility: 'none' } },
    { id: 'lake', type: 'fill', source: 'land', filter: only('lake') },
    { id: 'wind', type: 'raster', source: 'wind', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.8, 'raster-fade-duration': 0 } },
    ...['temperature', 'clouds', 'aurora', 'dark', 'snowfall', 'smoke', 'spring', 'birds'].map((id) => ({ id, type: 'raster', source: id, layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } })),
    { id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: 'none' }, paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 } },
    { id: 'current', type: 'raster', source: 'current', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.8, 'raster-fade-duration': 0 } },
    { id: 'radar', type: 'raster', source: 'radar', layout: { visibility: 'none' }, paint: { 'raster-opacity': RADAR_OPACITY, 'raster-fade-duration': 0 } },
    { id: 'radar-next', type: 'raster', source: 'radar-next', layout: { visibility: 'none' }, paint: { 'raster-opacity': RADAR_OPACITY, 'raster-fade-duration': 0 } },
    { id: 'river', type: 'line', source: 'land', filter: only('river'), minzoom: 6.5, paint: { 'line-width': 0.7, 'line-opacity': 0.6 } },
    { id: 'border', type: 'line', source: 'land', filter: only('border'), paint: { 'line-width': 1, 'line-dasharray': [4, 3] } },
    { id: 'shore', type: 'line', source: 'land', filter: ['in', ['get', 'kind'], ['literal', ['land', 'lake']]], paint: { 'line-width': 1 } },
    { id: 'bans', type: 'fill', source: 'fires', filter: only('ban'), paint: { 'fill-color': banColor(), 'fill-opacity': 0.18 } },
    { id: 'ban-edges', type: 'line', source: 'fires', filter: only('ban'), paint: { 'line-width': 2, 'line-color': banColor() } },
    { id: 'road-case', type: 'line', source: 'roads', filter: ['in', ['get', 'kind'], ['literal', ['road', 'closed']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 9 } },
    { id: 'road', type: 'line', source: 'roads', filter: only('road'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 5.5, 'line-color': roadColor() } },
    { id: 'road-dim', type: 'line', source: 'roads', filter: ['all', only('road'), ['get', 'dim']], paint: { 'line-width': 2, 'line-dasharray': [2, 3] } },
    { id: 'road-closed', type: 'line', source: 'roads', filter: only('closed'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 5.5, 'line-color': css('--road-closed') } },
    { id: 'trail-case', type: 'line', source: 'trails', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0, 8, 4, 11, 8] } },
    { id: 'trail', type: 'line', source: 'trails', layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['match', ['get', 'class'], 'tq', 2, 'regional', 1, 0] },
      paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'class'], 'tq', 1.6, 0.7], 8, ['match', ['get', 'class'], 'tq', 3, 1.8], 11, ['match', ['get', 'class'], 'tq', 5, 3.5]], 'line-color': trailColor() } },
    { id: 'places', type: 'circle', source: 'places', filter: ['any', ['<', ['get', 'rank'], 9], ['>=', ['zoom'], 6]],
      paint: { 'circle-radius': ['case', ['==', ['get', 'rank'], 0], 5, 3], 'circle-stroke-width': 1.5 } },
    // Sous les noms, donc placées après eux : une borne ne cache jamais une ville.
    { id: 'chargers', type: 'symbol', source: 'energy', filter: only('charger'),
      layout: { 'icon-image': ['case', ['get', 'fast'], 'fast', 'slow'], 'icon-size': 0.72, 'icon-padding': 1, 'symbol-sort-key': ['get', 'order'] } },
    { id: 'quakes', type: 'circle', source: 'quakes', layout: { 'circle-sort-key': ['-', ['get', 'magnitude']] }, paint: {
      'circle-radius': ['interpolate', ['linear'], ['get', 'magnitude'], 0, 4, 2, 8, 3, 13, 5, 26], 'circle-color': ['case', ['get', 'human'], '#d99a00', '#b02a7c'],
      'circle-opacity': 0.8, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#ffffff' } },
    // Sous les noms des villes. La plus petite passe par-dessus : une grande panne ne la cache pas. De loin, les points rapetissent : une tempête en compte plus de mille.
    { id: 'outages', type: 'circle', source: 'outages', layout: { 'circle-sort-key': ['-', ['get', 'clients']] }, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['log10', ['max', 1, ['get', 'clients']]], 0, 2.5, 2, 4, 3, 7, 4.5, 14], 8, ['interpolate', ['linear'], ['log10', ['max', 1, ['get', 'clients']]], 0, 5, 2, 8, 3, 13, 4.5, 22], 11, ['interpolate', ['linear'], ['log10', ['max', 1, ['get', 'clients']]], 0, 8, 2, 12, 3, 17, 4.5, 28]],
      'circle-color': '#e8590c', 'circle-opacity': 0.85, 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 2], 'circle-stroke-color': '#ffffff' } },
    // Sous les villes : un nom d'île cède toujours sa place.
    { id: 'islands', type: 'symbol', source: 'islands', filter: ['>=', ['zoom'], ['get', 'from']], layout: {
      'text-field': ['get', 'name'], 'text-font': ['Barlow'], 'text-size': 12.5, 'text-max-width': 7, 'text-justify': 'auto',
      'text-variable-anchor-offset': ['center', [0, 0], 'top', [0, 0.5], 'bottom', [0, -0.5], 'left', [0.5, 0], 'right', [-0.5, 0], 'top-left', [1.5, 0.5], 'bottom-left', [1.5, -0.5], 'top-right', [-1.5, 0.5], 'bottom-right', [-1.5, -0.5]], // un peu plus loin en coin : deux îles voisines gardent leur nom
    }, paint: { 'text-halo-width': 1.5 } },
    { id: 'hill-dots', type: 'circle', source: 'energy', filter: only('hill'), paint: { 'circle-radius': 5, 'circle-color': '#1f5fa8', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#ffffff' } },
    { id: 'names', type: 'symbol', source: 'places', layout: {
      'text-field': ['get', 'name'], 'text-font': ['Barlow Bold', 'Barlow'], 'text-size': 15, 'symbol-sort-key': ['get', 'rank'],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom', 'top-left', 'bottom-left', 'top-right', 'bottom-right'], 'text-radial-offset': 0.6, 'text-justify': 'auto',
    }, paint: { 'text-halo-width': 2 } },
    { id: 'road-pins', type: 'symbol', source: 'roads', filter: ['in', ['get', 'kind'], ['literal', ['camera', 'note']]],
      layout: { 'icon-image': ['get', 'kind'], 'icon-size': 0.72, 'icon-padding': 0, 'icon-allow-overlap': true, 'symbol-sort-key': ['match', ['get', 'kind'], 'note', 1, 0] } },
    // Deux repères ne se recouvrent jamais : le prix le plus bas passe d'abord.
    { id: 'gas', type: 'symbol', source: 'energy', filter: only('gas'), layout: {
      'icon-image': 'price', 'icon-size': 0.9, 'icon-padding': 1, 'symbol-sort-key': ['get', 'order'], 'text-field': ['get', 'price'], 'text-font': ['Barlow Bold', 'Barlow'], 'text-size': 14 }, paint: { 'text-color': '#ffffff' } },
    { id: 'hills', type: 'symbol', source: 'energy', filter: only('hill'), layout: { 'text-field': ['format', ['image', ['get', 'icon']], {}], 'text-font': ['Barlow Bold', 'Barlow'], 'text-size': 14, 'text-variable-anchor': ['bottom', 'top', 'left', 'right', 'bottom-left', 'bottom-right', 'top-left', 'top-right'], 'text-radial-offset': 0.6, 'text-padding': 2, 'symbol-sort-key': ['get', 'order'] } },
    { id: 'trail-numbers', type: 'symbol', source: 'trails', filter: ['!=', ['get', 'number'], ''], minzoom: 6.5, layout: {
      'symbol-placement': 'line', 'symbol-spacing': 220, 'text-max-angle': 180, 'text-field': ['get', 'number'], 'text-font': ['Barlow Bold', 'Barlow'], 'text-size': 13, 'text-rotation-alignment': 'viewport', 'text-padding': 6, 'symbol-sort-key': ['match', ['get', 'class'], 'tq', 0, 1],
    }, paint: { 'text-color': '#ffffff', 'text-halo-color': trailColor(), 'text-halo-width': 4 } },
    { id: 'fires', type: 'symbol', source: 'fires', filter: only('fire'), layout: { 'icon-image': 'fire', 'icon-size': 0.72, 'icon-allow-overlap': true } },
  ];
  for (const [id, property, name] of COLORS) (layers.find((layer) => layer.id === id).paint ??= {})[property] = css(name);
  return {
    version: 8,
    sources: {
      land: { type: 'geojson', data: land, tolerance: 0.3 },
      places: { type: 'geojson', data: { type: 'FeatureCollection', features: PLACES.map(([name, ...coordinates], rank) => (
        { type: 'Feature', properties: { name, rank }, geometry: { type: 'Point', coordinates } })) } },
      islands: { type: 'geojson', data: { type: 'FeatureCollection', features: ISLANDS.map(([name, lon, lat, from]) => ({ type: 'Feature', properties: { name, from }, geometry: { type: 'Point', coordinates: [lon, lat] } })) } },
      wind: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      temperature: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      clouds: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      aurora: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      dark: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      snowfall: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      smoke: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      waves: { type: 'image', coordinates: cornersOf(ICE.box) },
      water: { type: 'image', coordinates: cornersOf(ICE.box) },
      depth: { type: 'image', coordinates: cornersOf(DEPTH_GRID.box) },
      fires: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      quakes: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      trails: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      outages: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      birds: { type: 'image', coordinates: cornersOf(BIRD_BOX) },
      spring: { type: 'image', coordinates: cornersOf(BIRD_BOX) },
      satellite: { type: 'image', coordinates: cornersOf(boxOf(VIEWS.at(-1))) },
      energy: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      current: { type: 'image', coordinates: cornersOf(FLOW_BOX) },
      ice: { type: 'image', coordinates: cornersOf(ICE.box) },
      snow: { type: 'image', coordinates: cornersOf(SNOW.box) },
      roads: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      radar: { type: 'image', coordinates: cornersOf(boxOf(VIEWS.at(-1))) },
      'radar-next': { type: 'image', coordinates: cornersOf(boxOf(VIEWS.at(-1))) },
    },
    layers,
  };
}

/** Boîte d'une montagne : son nom, la neige tombée sur fond blanc, la neige prévue sur fond bleu. */
function hillBox(head, rows) {
  const [scale, edge, line, pad] = [2, 1.5, 16, 7];
  const context = document.createElement('canvas').getContext('2d');
  const [bold, plain] = ['700 12.5px Barlow, sans-serif', '500 12px Barlow, sans-serif'];
  const wide = (text, font) => { context.font = font; return context.measureText(text).width; };
  const inner = Math.max(...rows.map(([label, value]) => wide(label, plain) + 10 + wide(value, bold)), Math.min(wide(head, bold), 140));
  let name = head;
  while (wide(name, bold) > inner) name = `${name.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
  const [width, height] = [Math.ceil(inner + 2 * pad), line * (rows.length + 1) + 4];
  Object.assign(context.canvas, { width: width * scale, height: height * scale });
  context.scale(scale, scale);
  context.beginPath();
  context.roundRect(edge / 2, edge / 2, width - edge, height - edge, 6);
  context.save();
  context.clip();
  const bands = [['#14202b', 0, line + 2], ['#ffffff', line + 2, line], ['#1f5fa8', 2 * line + 2, height]];
  for (const [color, top, tall] of bands) { context.fillStyle = color; context.fillRect(0, top, width, tall); }
  context.restore();
  const rtl = document.documentElement.dir === 'rtl';
  Object.assign(context, { strokeStyle: '#1f5fa8', lineWidth: edge, textBaseline: 'middle' });
  context.stroke();
  const write = (text, font, color, y, end) => { Object.assign(context, { font, fillStyle: color, direction: /[\u0600-\u06ff]/.test(text) ? 'rtl' : 'ltr', textAlign: end === rtl ? 'left' : 'right' }); context.fillText(text, end === rtl ? pad : width - pad, y); };
  write(name, bold, '#ffffff', line / 2 + 2, false);
  rows.forEach(([label, value], i) => { const [y, color] = [line * (i + 1.5) + 2.5, i ? '#ffffff' : '#14202b']; write(label, plain, color, y, false); write(value, bold, color, y, true); });
  return context.getImageData(0, 0, width * scale, height * scale);
}

/** Rend la carte prête, ou lance une erreur : bibliothèque absente, ou appareil sans WebGL 2. */
export async function createMap(container) {
  const [{ Map, Marker }, land] = await Promise.all([import('./maplibre-gl.mjs'), readLand()]);
  const map = new Map({
    container, style: style(land), bounds: boxOf(VIEWS[0]), maxBounds: boxOf(VIEWS.at(-1)), maxZoom: MAX_ZOOM,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, rollEnabled: false, renderWorldCopies: false,
    attributionControl: false, localIdeographFontFamily: FONT, locale: { 'Map.Title': tr('Carte de la région') },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('error', ({ error }) => console.warn('Carte :', error));
  await new Promise((resolve) => { map.once('load', resolve); });
  map.addImage('camera', pin('camera', '#14202b', '#ffffff'), { pixelRatio: 2 });
  map.addImage('price', pin(null, '#14202b', '#ffffff', 104), { pixelRatio: 2 });
  map.addImage('fast', pin('bolt', '#0f7a4d', '#ffffff'), { pixelRatio: 2 });
  map.addImage('slow', pin('bolt', '#ffffff', '#0f7a4d'), { pixelRatio: 2 });
  map.addImage('fire', pin('flame', '#c2281d', '#ffffff'), { pixelRatio: 2 });
  map.addImage('note', pin('alert', '#ffd23c', '#14202b'), { pixelRatio: 2 });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => repaint());
  let photo = false;
  // Sur une photo du ciel, le rivage devient blanc : la couleur de la carte s'y perdrait.
  const repaint = () => { for (const [id, property, name] of COLORS) map.setPaintProperty(id, property, photo && ['shore', 'border'].includes(id) ? '#ffffff' : css(name)); };

  // La souris montre ce qui se touche.
  for (const id of ['road', 'road-closed', 'road-pins', 'gas', 'chargers', 'hills', 'hill-dots', 'fires', 'outages', 'quakes', 'trail']) {
    map.on('mousemove', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
  }

  let [front, back] = ['radar', 'radar-next'];
  return {
    map,
    Marker,
    /** Montre une image à sa place exacte. Sans image, la couche disparaît. */
    setLayer(id, image, box) {
      if (image) map.getSource(id).updateImage({ image, coordinates: cornersOf(box) });
      if (id === 'satellite' && photo !== Boolean(image)) { photo = Boolean(image); map.setPaintProperty('shore', 'line-width', photo ? 1.6 : 1); repaint(); }
      for (const name of id === 'snow' ? ['snow', 'snow-sea'] : [id]) map.setLayoutProperty(name, 'visibility', image ? 'visible' : 'none');
    },
    /** « sea », « lake » ou « land » */
    groundAt(point) {
      const found = map.queryRenderedFeatures(point, { layers: ['land', 'lake'] }).map(({ layer }) => layer.id);
      return found.includes('lake') ? 'lake' : found.includes('land') ? 'land' : 'sea';
    },
    /** Montre une image radar. `fade` : durée en ms du passage de l'ancienne à la nouvelle. */
    setRadar(image, box, fade = 0) {
      if (!image) { for (const id of [front, back]) map.setLayoutProperty(id, 'visibility', 'none'); return; }
      [front, back] = [back, front];
      map.getSource(front).updateImage({ image, coordinates: cornersOf(box) });
      for (const [id, opacity] of [[front, RADAR_OPACITY], [back, 0]]) {
        map.setPaintProperty(id, 'raster-opacity-transition', { duration: fade, delay: 0 });
        map.setPaintProperty(id, 'raster-opacity', opacity);
      }
      map.setLayoutProperty(front, 'visibility', 'visible');
    },
    /** Routes, caméras et avertissements (roads.js). Sans donnée, tout disparaît. */
    setRoads(data) { map.getSource('roads').setData(data ?? { type: 'FeatureCollection', features: [] }); },
    /** Clés de ce qui est sous le doigt : d'abord les repères, sinon les routes. */
    roadsAt({ x, y }) {
      const under = (reach, layers) => [...new Set(map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]], { layers }).map(({ properties }) => properties.key))];
      const pins = under(8, ['road-pins']);
      return pins.length ? pins : under(14, ['road', 'road-closed']);
    },
    /** Stations-service, bornes et montagnes de ski (energy.js, hills.js). */
    setEnergy(data) {
      for (const { properties: { icon, head, rows } } of data?.features ?? []) if (icon && !map.hasImage(icon)) map.addImage(icon, hillBox(head, rows), { pixelRatio: 2 });
      map.getSource('energy').setData(data ?? { type: 'FeatureCollection', features: [] });
    },
    energyAt: ({ x, y }) => [...new Set(map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: ['gas', 'chargers', 'hills', 'hill-dots'] }).map(({ properties }) => properties.key))],
    /** Foyers et interdictions (fires.js). */
    setFires(data) { map.getSource('fires').setData(data ?? { type: 'FeatureCollection', features: [] }); },
    firesAt: ({ x, y }) => [...new Set(map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['fires'] }).map(({ properties }) => properties.key))],
    /** Séismes et dynamitages (quakes.js). */
    setQuakes(data) { map.getSource('quakes').setData(data ?? { type: 'FeatureCollection', features: [] }); },
    quakesAt: ({ x, y }) => [...new Set(map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['quakes'] }).map(({ properties }) => properties.key))],
    /** Sentiers de motoneige (trails.js). */
    setTrails(data) { map.getSource('trails').setData(data ?? { type: 'FeatureCollection', features: [] }); },
    trailsAt: ({ x, y }) => [...new Set(map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: ['trail'] }).map(({ properties }) => properties.key))],
    /** Pannes d'électricité (outages.js). */
    setOutages(data) { map.getSource('outages').setData(data ?? { type: 'FeatureCollection', features: [] }); },
    outagesAt: ({ x, y }) => [...new Set(map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['outages'] }).map(({ properties }) => properties.key))],
    /** [ouest, sud, est, nord] visible */
    view: () => map.getBounds().toArray().flat(),
  };
}
