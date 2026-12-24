export const number = (v, decimals = 0) => (v === null || v === undefined ? '–'
  : v.toLocaleString('fr-CA', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).replace('-', '−'));

export function ageText(seconds) {
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86400)} jours`;
}

const clock = new Intl.DateTimeFormat('fr-CA', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat('fr-CA', { weekday: 'long' });

/** « à 5 h 00 », ou « mercredi à 16 h 00 » pour un autre jour. */
export function whenText(t, now) {
  const [date, today] = [new Date(t * 1000), new Date(now * 1000)];
  return `${date.toDateString() === today.toDateString() ? '' : `${day.format(date)} `}à ${clock.format(date)}`;
}
