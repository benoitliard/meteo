// Déduit l'état du ciel des mesures de la station. Aucun service météo externe.
const RAD = Math.PI / 180;

/** Hauteur du soleil en degrés (formule simplifiée de l'Astronomical Almanac, précise à 0,1° près). */
export function sunAltitude(ts, latitude, longitude) {
  const d = ts / 86400 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const lambda = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = (23.439 - 0.00000036 * d) * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(lambda), Math.cos(lambda));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(lambda));
  const hourAngle = (280.46062 + 360.98564737 * d + longitude) * RAD - ascension;
  const lat = latitude * RAD;
  return Math.asin(Math.sin(lat) * Math.sin(declination)
    + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle)) / RAD;
}

/** Éclairement d'un ciel clair, en lux (modèle de Haurwitz, environ 115 lm/W). */
export function clearSkyLux(altitude) {
  if (altitude <= 0) return 0;
  const s = Math.sin(altitude * RAD);
  return 1098 * 115 * s * Math.exp(-0.057 / s);
}

/**
 * Retourne un état du ciel, ou null si les mesures ne permettent pas de conclure.
 * @param {{ lux, temp, rain, strikes }} recent mesures des dernières minutes
 */
export function skyCondition(recent, now, latitude, longitude) {
  if (recent.strikes > 0) return 'storm';
  if (recent.rain > 0) return recent.temp !== null && recent.temp <= 1 ? 'snow' : 'rain';
  if (latitude === null || longitude === null || recent.temp === null) return null;

  const altitude = sunAltitude(now, latitude, longitude);
  if (altitude < -1) return 'night'; // sans lumière, impossible de voir les nuages
  if (altitude < 8) return sunAltitude(now + 600, latitude, longitude) > altitude ? 'sunrise' : 'sunset';
  if (recent.lux === null) return null;
  const clearness = recent.lux / clearSkyLux(altitude);
  return clearness > 0.6 ? 'sunny' : clearness > 0.3 ? 'partly' : 'cloudy';
}
