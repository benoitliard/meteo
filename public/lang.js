// Langue de l'app : celle du menu, sinon celle de l'appareil. Le texte français sert de clé.
// Sans DOM obligatoire : importé aussi par le serveur (notifications) et par les tests.
import { SPANISH, TEXTS } from './texts.js';

export const LANGS = ['fr', 'en', 'es'];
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
/** Libellé court (jour, ciel) : lui seul est traduit en espagnol. Un libellé inconnu reste en anglais. */
export const labelOf = (value) => { const text = officialOf(value); return lang === 'es' ? SPANISH[text] ?? text : text; };
export const locale = { fr: 'fr-CA', en: 'en-CA', es: 'es' }[lang];

/** Une traduction absente laisse le texte français. */
export function translate(to, text, values = {}) {
  const found = to === 'fr' ? text : TEXTS[text]?.[to === 'en' ? 0 : 1] ?? text;
  return found.replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);
}
export const tr = (text, values) => translate(lang, text, values);

/** Traduit les textes, les étiquettes et les liens écrits dans la page. */
export function translatePage() {
  document.documentElement.lang = lang;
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
    // Avis légal : l'espagnol garde la version anglaise officielle.
    if (lang === 'es' && text.length > 80 && TEXTS[text][0] === TEXTS[text][1]) node.parentElement.lang = 'en';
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
