// Lune, calculée sur l'appareil, et cote de la qualité de l'air. Sans DOM : importé aussi par les tests.
const DAY = 86400;
const MONTH = 29.530589 * DAY;
const sin = (degrees) => Math.sin((degrees * Math.PI) / 180);
const turn = (degrees) => ((degrees % 360) + 360) % 360;

/** Angle entre la Lune et le Soleil, en degrés : 0 nouvelle, 90 premier quartier, 180 pleine, 270 dernier quartier.
 * Termes principaux de Meeus (« Astronomical Algorithms ») : précis à moins d'une heure. */
export function moonAngle(t) {
  const c = (t - 946728000) / DAY / 36525; // siècles depuis le 1er janvier 2000 à midi
  const d = 297.8502 + 445267.1115 * c;
  const m = 357.5291 + 35999.0503 * c;
  const n = 134.9634 + 477198.8676 * c;
  const f = 93.2721 + 483202.0175 * c;
  return turn(d + 6.289 * sin(n) + 1.274 * sin(2 * d - n) + 0.658 * sin(2 * d) + 0.214 * sin(2 * n) - 0.186 * sin(m) - 0.114 * sin(2 * f)
    + 0.059 * sin(2 * d - 2 * n) + 0.057 * sin(2 * d - m - n) + 0.053 * sin(2 * d + n) + 0.046 * sin(2 * d - m) - 0.041 * sin(m - n)
    - 0.035 * sin(d) - 0.030 * sin(m + n) - 1.915 * sin(m) - 0.020 * sin(2 * m));
}

const PHASES = ['Nouvelle lune', 'Premier croissant', 'Premier quartier', 'Gibbeuse croissante', 'Pleine lune', 'Gibbeuse décroissante', 'Dernier quartier', 'Dernier croissant'];
const NEAR = 6; // degrés : environ une demi-journée autour de chaque phase principale

/** { angle, lit : part éclairée de 0 à 1, phase, full : heure de la prochaine pleine lune } */
export function moonAt(t) {
  const angle = moonAngle(t);
  const quarter = Math.round(angle / 90);
  const phase = Math.abs(angle - quarter * 90) <= NEAR ? (quarter % 4) * 2 : Math.floor(angle / 90) * 2 + 1;
  let full = t + (turn(180 - angle) / 360) * MONTH;
  for (let i = 0; i < 6; i++) full += ((turn(180 - moonAngle(full) + 180) - 180) / 360) * MONTH;
  return { angle, lit: (1 - Math.cos((angle * Math.PI) / 180)) / 2, phase: PHASES[phase], full };
}

/** Partie éclairée, vue du Québec : à droite quand la lune croît. Tracé dans une boîte de 24. */
export function moonPath(angle, r = 9.5) {
  const grows = angle < 180;
  const bulge = Math.abs(Math.cos((angle * Math.PI) / 180)) * r;
  const crescent = angle < 90 || angle > 270;
  const edge = grows ? 1 : 0;
  return `M12 ${12 - r}A${r} ${r} 0 0 ${edge} 12 ${12 + r}A${bulge.toFixed(2)} ${r} 0 0 ${crescent ? 1 - edge : edge} 12 ${12 - r}`;
}

/** Cote de l'heure en cours, ou null si elle est inconnue. */
export function airNow(data, now) {
  return data?.hours.findLast(([t]) => t <= now && t > now - 3600)?.[1] ?? null;
}
/** Catégories officielles de la cote air santé. */
export const airRisk = (index) => (index <= 3 ? 'risque faible' : index <= 6 ? 'risque modéré' : index <= 10 ? 'risque élevé' : 'risque très élevé');

export function parseAirView(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data?.hours) || !data.hours.every((row) => Array.isArray(row) && row.length === 2 && row.every(Number.isFinite))) throw new Error('réponse inattendue');
  return data;
}
