// Nombres, heures et durées, dans la langue de l'app.
import { lang, locale, shown, tr } from './lang.js';

export const number = (v, decimals = 0) => (v === null || v === undefined ? '–'
  : v.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).replace('-', '−'));

export function ageText(seconds) {
  if (seconds < 90) return shown(`${Math.max(0, Math.round(seconds))} s`);
  if (seconds < 5400) return shown(`${Math.round(seconds / 60)} min`);
  if (seconds < 129600) return shown(`${Math.round(seconds / 3600)} h`);
  const n = Math.round(seconds / 86400);
  if (lang === 'ar' && n <= 10) return n === 2 ? 'يومين' : `${n} أيام`; // duel et petit pluriel
  return tr('{n} jours', { n });
}

// L'anglais du Canada compte sur 12 heures ; les autres langues, sur 24.
const cycle = lang === 'en' ? { hour12: true } : { hourCycle: 'h23' };
const minutes = { hour: lang === 'fr' ? '2-digit' : 'numeric', minute: '2-digit', ...cycle };
const formatter = (options) => { const format = new Intl.DateTimeFormat(locale, options); return (t) => format.format(t * 1000).replace(/(\d+):(\d\d)/, lang === 'fr' ? '$1 h $2' : '$&'); }; // l'iPhone écrit « 8:36 » en français

export const clock = formatter(minutes);
export const dayClock = formatter({ weekday: 'short', day: 'numeric', ...minutes });
export const dayLabel = formatter({ weekday: 'short', day: 'numeric', month: 'short' });
export const weekday = formatter({ weekday: 'short' });
export const monthDay = formatter({ day: 'numeric', month: 'short' });
/** « 5 h », « 5 a.m. », « 5:00 » */
export const hourText = (hour) => ({ en: `${hour % 12 || 12} ${hour < 12 ? 'a.m.' : 'p.m.'}`, ar: `${hour}:00` }[lang] ?? `${hour} h`);

const short = formatter({ hour: 'numeric', minute: '2-digit', ...cycle });
export const dayName = formatter({ weekday: 'long' });

/** « à 05 h 00 », « at 5:00 a.m. », « a las 5:00 », « a la 1:00 » */
export const atTime = (t, time = clock(t)) => (lang === 'es' && new Date(t * 1000).getHours() === 1 ? `a la ${time}` : tr('à {time}', { time }));

/** « à 5 h 00 », ou « mercredi à 16 h 00 » pour un autre jour. `bare` : l'heure seule, en titre. */
export function whenText(t, now, bare = false) {
  if (new Date(t * 1000).toDateString() !== new Date(now * 1000).toDateString()) {
    return `${lang === 'es' && !bare ? 'el ' : ''}${dayName(t)} ${atTime(t, short(t))}`;
  }
  return bare ? short(t) : atTime(t, short(t));
}

const DIRECTIONS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
const LETTERS = { en: { O: 'W' }, ar: { N: ' شمال', S: ' جنوب', E: ' شرق', O: ' غرب' } }[lang] ?? {};
/** Degrés -> « SO », « SW » */
export const directionName = (from) => directionText(DIRECTIONS[Math.round(from / 22.5) % 16]);
/** « SO » du bulletin français -> « SW » en anglais */
export const directionText = (name) => name.replace(/./g, (letter) => LETTERS[letter] ?? letter).trim();
