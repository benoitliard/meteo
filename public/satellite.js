// Satellite GOES-Est et foudre des trois dernières heures, lus par le navigateur chez Environnement Canada. Une image demande une lecture par couche.
import { parseTimes } from './ec.js';
import { kmBetween } from './energy.js';
import { HOME, VIEWS, boxOf, latOf, lonOf } from './map.js';

const GEOMET = 'https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0';
const CLOUDS = 'GOES-East_1km_VisibleIRSandwich-NightMicrophysicsIR';
const FLASHES = 'Lightning_2.5km_Density';
const HALF = 1800; // s
const SIDE = 900; // px
const { bbox } = VIEWS.at(-1);
export const SATELLITE_BOX = boxOf(VIEWS.at(-1));
const FAR = 300; // km

/** Une image par demi-heure, plus la dernière que les deux sources ont. Le « calcul » est le jour même : les images déjà lues restent. */
export function satelliteTimes(clouds, flashes) {
  const latest = Math.min(clouds, flashes);
  const whole = Math.floor(latest / HALF) * HALF;
  return [...Array.from({ length: 5 }, (_, i) => whole - (4 - i) * HALF), ...(latest > whole ? [latest] : [])];
}
export async function readSatelliteTimes(signal) {
  const [clouds, flashes] = await Promise.all([CLOUDS, FLASHES].map(async (layer) => {
    const response = await fetch(`${GEOMET}&request=GetCapabilities&layer=${layer}`, { signal });
    if (!response.ok) throw new Error(`réponse ${response.status}`);
    return parseTimes(await response.text(), 1)[0];
  }));
  const times = satelliteTimes(clouds, flashes);
  return { run: times.at(-1), times };
}

/** Distance en km de l'éclair le plus proche de Baie-Saint-Paul, ou null à plus de 300 km. `pixels` : RGBA de l'image de foudre. */
export function nearestFlash(pixels, width, height) {
  const [west, south, east, north] = bbox.split(',').map(Number);
  let nearest = Infinity;
  for (let i = 3; i < pixels.length; i += 4) {
    if (!pixels[i]) continue;
    const [x, y] = [(i >> 2) % width, Math.floor((i >> 2) / width)];
    nearest = Math.min(nearest, kmBetween(HOME, [lonOf(west + (x + 0.5) / width * (east - west)), latOf(north - (y + 0.5) / height * (north - south))]));
  }
  return nearest < FAR ? Math.max(1, Math.round(nearest)) : null;
}

const imageUrl = (layer, format, t) => `${GEOMET}&request=GetMap&layers=${layer}&styles=&crs=EPSG:3857&bbox=${bbox}&width=${SIDE}&height=${SIDE}&format=${format}&time=${new Date(t * 1000).toISOString().replace('.000', '')}`;
/** { canvas, nearest } : les éclairs dessinés sur les nuages. Une couche manquante refuse l'image : la carte ferait croire à un ciel sans foudre. */
export async function readSatellite(run, t, signal) {
  const read = async (url) => {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error(`réponse ${response.status}`);
    return createImageBitmap(await response.blob());
  };
  const [clouds, flashes] = await Promise.all([read(imageUrl(CLOUDS, 'image/jpeg', t)), read(imageUrl(FLASHES, 'image/png&transparent=true', t))]);
  const canvas = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(flashes, 0, 0);
  const nearest = nearestFlash(context.getImageData(0, 0, SIDE, SIDE).data, SIDE, SIDE);
  context.globalCompositeOperation = 'destination-over';
  context.drawImage(clouds, 0, 0);
  return { canvas, nearest };
}
