export const number = (v, decimals = 0) => (v === null || v === undefined ? '–'
  : v.toLocaleString('fr-CA', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));

export function ageText(seconds) {
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86400)} jours`;
}
