// Produit des requêtes au format du hub Access. Déterministe : le même instant donne les mêmes valeurs.
import { clearSkyLux, sunAltitude } from '../src/sky.js';

const wave = (ts, hours, phase = 0) => Math.sin(((ts / 3600 + phase) / hours) * 2 * Math.PI);
const toF = (c) => (c * 9 / 5 + 32).toFixed(1);

function rainRate(ts) { // mm/h
  return Math.max(0, wave(ts, 31, 4) + 0.6 * wave(ts, 7.3) - 0.75) * 5;
}

function rainSinceMidnight(ts) {
  const midnight = new Date(ts * 1000).setHours(0, 0, 0, 0) / 1000;
  let mm = 0;
  for (let t = midnight; t < ts; t += 300) mm += rainRate(t) / 12;
  return mm;
}

export function simulate(ts) {
  const localHour = new Date(ts * 1000).getHours() + new Date(ts * 1000).getMinutes() / 60;
  const temp = -2 + 5 * Math.sin(((localHour - 9) / 24) * 2 * Math.PI) + 5 * wave(ts, 150) + 0.4 * wave(ts, 1.7);
  const humidity = Math.round(68 - 12 * Math.sin(((localHour - 9) / 24) * 2 * Math.PI) + 8 * wave(ts, 40));
  const wind = Math.max(0, 7 + 5 * wave(ts, 19) + 3 * wave(ts, 2.3));
  const clearLux = clearSkyLux(sunAltitude(ts, Number(process.env.LATITUDE), Number(process.env.LONGITUDE)));
  const lux = clearLux * (rainRate(ts) > 0 ? 0.15 : 0.6 + 0.4 * wave(ts, 26));
  return new URLSearchParams({
    dateutc: new Date(ts * 1000).toISOString().slice(0, 19),
    action: 'updateraw', realtime: 1, id: '24C86E000000', mt: 'Atlas', sensor: '00000001',
    tempf: toF(temp), humidity, dewptf: toF(temp - (100 - humidity) / 5), feelslike: toF(temp - wind * 0.35),
    windspeedmph: Math.round(wind), windgustmph: Math.round(wind * 1.6 + 1),
    winddir: (Math.round((270 + 70 * wave(ts, 33)) / 22.5) * 22.5) % 360,
    rainin: (rainRate(ts) / 25.4).toFixed(2), dailyrainin: (rainSinceMidnight(ts) / 25.4).toFixed(2),
    uvindex: Math.round(lux / 12000), lightintensity: Math.round(lux),
    strikecount: Math.floor(ts / 28800) % 5000,
    baromin: (29.9 + 0.3 * wave(ts, 90, 20) + 0.06 * wave(ts, 21)).toFixed(2),
    sensorbattery: 'low', hubbattery: 'normal', rssi: 4,
  });
}
