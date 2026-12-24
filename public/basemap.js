// Carte MapLibre GL JS (https://maplibre.org, licence BSD-3-Clause : maplibre-LICENSE.txt), servie par ce site.
// Rivage, lacs, rivières et limites : Natural Earth 1:10m (https://www.naturalearthdata.com), domaine public.
import { FLOW_BOX } from './flow.js';
import { PLACES, VIEWS, boxOf, cornersOf } from './map.js';
import { tr } from './lang.js';
import { WIND_BOX } from './wind.js';

const MAX_ZOOM = 9.5; // plus près, le rivage et les données deviennent grossiers
const RADAR_OPACITY = 0.75;
const FONT = 'Barlow, sans-serif';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** [couche, propriété, couleur de style.css] : suit le thème clair ou sombre. */
const COLORS = [
  ['sea', 'background-color', '--sea'], ['land', 'fill-color', '--page'], ['lake', 'fill-color', '--sea'],
  ['river', 'line-color', '--shore'], ['border', 'line-color', '--shore'], ['shore', 'line-color', '--shore'],
  ['places', 'circle-color', '--ink'], ['places', 'circle-stroke-color', '--page'],
  ['names', 'text-color', '--ink'], ['names', 'text-halo-color', '--page'],
];

function style() {
  const only = (kind) => ['==', ['get', 'kind'], kind];
  const layers = [
    { id: 'sea', type: 'background' },
    { id: 'land', type: 'fill', source: 'land', filter: only('land') },
    { id: 'lake', type: 'fill', source: 'land', filter: only('lake') },
    { id: 'wind', type: 'raster', source: 'wind', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.8, 'raster-fade-duration': 0 } },
    { id: 'current', type: 'raster', source: 'current', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.8, 'raster-fade-duration': 0 } },
    { id: 'radar', type: 'raster', source: 'radar', layout: { visibility: 'none' }, paint: { 'raster-opacity': RADAR_OPACITY, 'raster-fade-duration': 0 } },
    { id: 'radar-next', type: 'raster', source: 'radar-next', layout: { visibility: 'none' }, paint: { 'raster-opacity': RADAR_OPACITY, 'raster-fade-duration': 0 } },
    { id: 'river', type: 'line', source: 'land', filter: only('river'), minzoom: 6.5, paint: { 'line-width': 0.7, 'line-opacity': 0.6 } },
    { id: 'border', type: 'line', source: 'land', filter: only('border'), paint: { 'line-width': 1, 'line-dasharray': [4, 3] } },
    { id: 'shore', type: 'line', source: 'land', filter: ['in', ['get', 'kind'], ['literal', ['land', 'lake']]], paint: { 'line-width': 1 } },
    { id: 'places', type: 'circle', source: 'places', filter: ['any', ['<', ['get', 'rank'], 9], ['>=', ['zoom'], 6]],
      paint: { 'circle-radius': ['case', ['==', ['get', 'rank'], 0], 5, 3], 'circle-stroke-width': 1.5 } },
    { id: 'names', type: 'symbol', source: 'places', layout: {
      'text-field': ['get', 'name'], 'text-font': ['Barlow Bold', 'Barlow'], 'text-size': 15, 'symbol-sort-key': ['get', 'rank'],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.6, 'text-justify': 'auto',
    }, paint: { 'text-halo-width': 2 } },
  ];
  for (const [id, property, name] of COLORS) (layers.find((layer) => layer.id === id).paint ??= {})[property] = css(name);
  return {
    version: 8,
    sources: {
      land: { type: 'geojson', data: new URL('land.json', import.meta.url).href, tolerance: 0.3 },
      places: { type: 'geojson', data: { type: 'FeatureCollection', features: PLACES.map(([name, ...coordinates], rank) => (
        { type: 'Feature', properties: { name, rank }, geometry: { type: 'Point', coordinates } })) } },
      wind: { type: 'image', coordinates: cornersOf(WIND_BOX) },
      current: { type: 'image', coordinates: cornersOf(FLOW_BOX) },
      radar: { type: 'image', coordinates: cornersOf(boxOf(VIEWS.at(-1))) },
      'radar-next': { type: 'image', coordinates: cornersOf(boxOf(VIEWS.at(-1))) },
    },
    layers,
  };
}

/** Rend la carte prête, ou lance une erreur : bibliothèque absente, ou appareil sans WebGL 2. */
export async function createMap(container) {
  const { Map, Marker } = await import('./maplibre-gl.mjs');
  const map = new Map({
    container, style: style(), bounds: boxOf(VIEWS[0]), maxBounds: boxOf(VIEWS.at(-1)), maxZoom: MAX_ZOOM,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, rollEnabled: false, renderWorldCopies: false,
    attributionControl: false, localIdeographFontFamily: FONT, locale: { 'Map.Title': tr('Carte de la région') },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('error', ({ error }) => console.warn('Carte :', error));
  await new Promise((resolve) => { map.once('load', resolve); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    for (const [id, property, name] of COLORS) map.setPaintProperty(id, property, css(name));
  });

  let [front, back] = ['radar', 'radar-next'];
  return {
    map,
    Marker,
    /** Montre une image à sa place exacte. Sans image, la couche disparaît. */
    setLayer(id, image, box) {
      if (image) map.getSource(id).updateImage({ image, coordinates: cornersOf(box) });
      map.setLayoutProperty(id, 'visibility', image ? 'visible' : 'none');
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
    /** [ouest, sud, est, nord] visible */
    view: () => map.getBounds().toArray().flat(),
  };
}
