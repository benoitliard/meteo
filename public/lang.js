// Langue de l'app : celle du menu, sinon celle de l'appareil. Le texte français sert de clé.
// Sans DOM obligatoire : importé aussi par le serveur (notifications) et par les tests.
import { ARABIC, ARABIC_LABELS } from './arabic.js';
import { SPANISH, TEXTS } from './texts.js';

export const LANGS = ['fr', 'en', 'es', 'ar'];
const KEY = 'langue';
const page = typeof document !== 'undefined';

function choose() {
  if (!page) return 'fr';
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* stockage refusé */ }
  const asked = new URLSearchParams(location.search).get('lang');
  return [asked, saved, ...(navigator.languages ?? []).map((name) => name.slice(0, 2).toLowerCase())]
    .find((name) => LANGS.includes(name)) ?? 'fr';
}

export const lang = choose();
/** Environnement Canada publie en français et en anglais seulement : ses textes ne sont jamais traduits par l'app. */
export const official = lang === 'fr' ? 'fr' : 'en';
/** À poser sur un texte officiel : un lecteur d'écran le lit dans sa vraie langue. */
export const officialText = official === lang ? {} : { lang: official };
export const officialOf = (value) => value?.[official] ?? value?.fr ?? null;
/** Libellé court (jour, ciel) : lui seul est traduit en espagnol et en arabe. Un libellé inconnu reste en anglais. */
export const labelOf = (value) => { const text = officialOf(value); return { es: SPANISH, ar: ARABIC_LABELS }[lang]?.[text] ?? text; };
export const locale = { fr: 'fr-CA', en: 'en-CA', es: 'es', ar: 'ar-u-nu-latn' }[lang]; // arabe : chiffres 0 à 9, comme au Canada

// Unités écrites en arabe : un mot latin à côté d'un nombre inverserait leur ordre de droite à gauche.
const UNITS = { 'km/h': 'كم/س', mm: 'مم', cm: 'سم', m: 'م', kPa: 'كيلوباسكال', h: 'س', min: 'د', s: 'ث' };
/** Unités, virgules et signes d'un texte arabe. Sans effet sur un texte déjà adapté. */
export function arabize(text) {
  if (/^(km\/h|mm|cm|kPa)$/.test(text)) return UNITS[text];
  const adapted = text.replace(/(\d) (km\/h|mm|cm|kPa|min|m|h|s)(?![\p{L}/])/gu, (all, digit, unit) => `${digit} ${UNITS[unit]}`)
    // Jamais de « (?<! » dans ces fichiers : Safari d'avant iOS 16.4 refuserait alors toute la page.
    .replace(/\u200e?([+−~<] ?)(?=\d)/g, '\u200e$1') // garde le signe à gauche du nombre
    .replace(/([\u200e.,+−~<] ?|\d )?(\d[\d.,]*°)/g, (all, before) => (before ? all : `\u200e${all}`)) // et le degré à droite
    .replace(/\u200e?°C/g, '\u200e°C');
  if (!/\p{Script=Arabic}/u.test(adapted)) return adapted;
  return adapted.replace(/, (km\/h|mm|cm|kPa)/g, (all, unit) => `، ${UNITS[unit]}`).replaceAll(', ', '، ');
}
/** Texte prêt à afficher dans la langue de l'app. */
export const shown = (text) => (lang === 'ar' ? arabize(text) : text);

/** Dans un graphique, dessiné de gauche à droite, un texte arabe garde son propre sens. */
export const shownInChart = (text) => (lang === 'ar' && /\p{Script=Arabic}/u.test(shown(text)) ? `\u2067${shown(text)}\u2069` : shown(text));

/** Une traduction absente laisse le texte français. */
export function translate(to, text, values = {}) {
  const found = { en: TEXTS[text]?.[0], es: TEXTS[text]?.[1], ar: ARABIC[text] }[to] ?? text;
  if (to === 'ar') return arabize(found.replace(/\{(\w+)\}/g, (all, name) => (name in values ? arabize(String(values[name])) : all)));
  return found.replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);
}
export const tr = (text, values) => translate(lang, text, values);

/** Traduit les textes, les étiquettes et les liens écrits dans la page. */
export function translatePage() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  for (const link of document.querySelectorAll('#langs [data-lang]')) {
    if (link.dataset.lang === lang) link.setAttribute('aria-current', 'true');
    link.addEventListener('click', () => change(link.dataset.lang));
  }
  if (lang === 'fr') return;
  document.title = tr(document.title);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.data.trim();
    if (!Object.hasOwn(TEXTS, text)) continue;
    // Avis légal : l'espagnol et l'arabe gardent la version anglaise officielle.
    if (lang !== 'en' && text.length > 80 && TEXTS[text][0] === tr(text)) node.parentElement.lang = 'en';
    node.data = node.data.replace(text, () => tr(text));
  }
  for (const name of ['aria-label', 'href']) {
    for (const node of document.querySelectorAll(`body [${name}]`)) node.setAttribute(name, tr(node.getAttribute(name)));
  }
}

function change(name) {
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  try { localStorage.setItem(KEY, name); } catch { url.searchParams.set('lang', name); } // stockage refusé
  if (url.href === location.href) location.reload(); else location.replace(url);
}
