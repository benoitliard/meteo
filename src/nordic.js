// Ski de fond : ce que chaque centre publie sur ses pistes. Seulement la lecture des pages ; src/ski.js les télécharge et les garde.
// Vérifié le 31 décembre 2026 pour chaque site lu : robots.txt n'interdit pas la page, et aucun texte trouvé n'interdit la lecture automatique.
// Sépaq : son site refuse les robots (réponse 403 et vérification). Saint-Fidèle : une page Facebook. Pour eux, seulement un lien.
import { quebecTime, text } from './rivers.js';

const DAY = 24 * 3600;
const RECENT = 6 * DAY;
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const plain = (html) => text(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/(?:\u200b|&#8203;)/g, ' '));
const LONG = 160;
/** Un court extrait, dans les mots du centre. */
const quote = (said) => (said.length <= LONG ? said : `${said.slice(0, LONG).replace(/\s+\S*$/, '')}…`) || null;
const changed = () => new Error('page changée');
/** Sans le repère de fin, la page a changé ; `last` : le morceau peut être le dernier. */
const between = (body, from, to, last = false) => {
  const start = body.indexOf(from);
  if (start < 0) throw changed();
  const end = body.indexOf(to, start + from.length);
  if (end < 0 && !last) throw changed();
  return body.slice(start + from.length, end < 0 ? undefined : end);
};
/** Jour et mois sans année -> midi, à la date passée la plus récente. Une page laissée au printemps donne donc une vieille date. */
export function pastDay(day, month, now) {
  const index = MONTHS.indexOf(month.toLowerCase());
  if (index < 0 || !(day >= 1 && day <= 31)) return null;
  const year = Number(new Date((now - 5 * 3600) * 1000).toISOString().slice(0, 4));
  const t = quebecTime(year, index + 1, day, 12);
  return t - DAY / 2 <= now ? t : quebecTime(year - 1, index + 1, day, 12);
}
/** Page WordPress lue par son API publique : le contenu, et l'heure de sa dernière modification. */
function page(body, now) {
  const { modified_gmt: modified, content } = JSON.parse(body);
  const stated = Date.parse(`${modified}Z`) / 1000;
  if (!Number.isFinite(stated) || stated > now + 3600 || typeof content?.rendered !== 'string') throw new Error('réponse inattendue');
  return { stated, html: content.rendered };
}
const state = (found) => ({ kind: null, stated: null, runs: null, traced: null, doubt: false, notes: [], ...found });

/** Mont Grand-Fonds : en fin de journée, la page donne ses prévisions du lendemain, pour ses deux skis. Minuit du jour prévu, ou null. */
export function plannedDay(body, now) {
  if (!/Conditions prévues/i.test(body)) return null;
  const date = /Conditions prévues pour le (?:\p{L}+ )?(\d{1,2})(?:er)? (\p{L}+) (\d{4})/iu.exec(body);
  const month = MONTHS.indexOf(date?.[2].toLowerCase());
  if (month < 0) throw changed();
  const t = quebecTime(Number(date[3]), month + 1, Number(date[1]), 0);
  if (t > now + 2 * DAY) throw new Error('prévision trop lointaine');
  return t;
}
/** Bulletin daté (`dated`) ou prévision (`planned`), avec chaque piste ouverte ou fermée, damée ou non. */
export function grandFonds(body, now) {
  const planned = plannedDay(body, now);
  const date = /Conditions du \p{L}+ (\d{1,2})(?:er)? (\p{L}+) (\d{4}) à (\d{1,2}) ?h ?(\d{2})?/u.exec(body);
  const month = MONTHS.indexOf(date?.[2].toLowerCase());
  if (planned === null && month < 0) throw changed();
  const stated = planned ?? quebecTime(Number(date[3]), month + 1, Number(date[1]), Number(date[4]), Number(date[5] ?? 0));
  if (planned === null && stated > now + 3600) throw new Error('bulletin daté du futur');
  const items = between(body, '>Ski de fond</h2>', '>Refuges<').split('<li').slice(1).filter((item) => /Piste \d/.test(item));
  const open = items.filter((item) => /mgf_opening-open\b/.test(item));
  if (items.length < 5 || items.some((item) => /mgf_opening-open\b/.test(item) === /mgf_opening-close\b/.test(item))) throw changed();
  return state({ kind: planned === null ? 'dated' : 'planned', stated, runs: { open: open.length, total: items.length, groomed: open.filter((item) => item.includes('mgfIcon-dameuse')).length } });
}

/** Une fiche par piste, « OUVERT » ou « FERMÉ ». Leurs longueurs se recoupent : aucun total de km. */
export function caps(body, now) {
  const { stated, html } = page(body, now);
  const words = plain(html);
  const states = words.split('Condition du sentier').slice(1).map((part) => /^\W*(ouvert|fermé)e?(?!\p{L})/iu.exec(part)?.[1].toLowerCase());
  if (states.length < 4 || states.some((one) => !one)) throw changed();
  const said = /[^.!?]*\bpistes?\b[^.!?]*(?:ouvert|fermé)e?s?(?!\p{L})[^.!?]*[.!?]/iu.exec(words.split('PISTES DE SKI DE FOND')[0])?.[0].trim();
  return state({ kind: 'edited', stated, runs: { open: states.filter((one) => one === 'ouvert').length, total: states.length, groomed: null }, notes: said ? [quote(said)] : [] });
}

/**
 * Le titre donne l'état du centre, la liste celui de chaque piste. Avant l'ouverture, la liste dit déjà « OUVERT » partout :
 * elle ne compte que si le titre dit « OUVERT » et que rien ne le contredit.
 */
export function vallons(body, now) {
  const { stated, html } = page(body, now);
  const parts = html.split(/<h2\b/i).slice(1).map((part) => { const [head, ...rest] = part.split(/<\/h2>/i); return { head: plain(`<h2${head}`), rest: rest.join(' ') }; })
    .filter(({ head }) => /^ski de fond\s*[–—-]/i.test(head)).map(({ head, rest }) => ({ head: head.replace(/^ski de fond\s*[–—-]\s*/i, ''), rest }));
  const tracks = [...(parts[0]?.rest ?? '').matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(([, item]) => /\/\s*(ouvert|fermé)e?(?!\p{L})/iu.exec(plain(item))?.[1].toLowerCase());
  if (!parts.length || !parts[0].head || tracks.length < 4 || tracks.some((one) => !one)) throw changed();
  const [{ head, rest }] = parts;
  const isOpen = /^ouverte?\s*(?:$|[^\p{L}\d\s])/iu.test(head); // « OUVERT samedi » annonce, « OUVERT » affirme
  const doubt = isOpen && /pas encore ouvert/i.test(plain(rest));
  // Le journal n'écrit pas l'année : seule sa première ligne compte, et seulement si elle est récente.
  const entry = plain(/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(parts.find((one) => /^les conditions/i.test(one.head))?.rest ?? '')?.[1] ?? '');
  const date = /^(\d{1,2})(?:er)? (\p{L}+)/u.exec(entry);
  const day = date && pastDay(Number(date[1]), date[2], now);
  const fresh = day && now - day < RECENT && day - DAY < stated;
  const counted = isOpen && !doubt;
  return state({ kind: 'edited', stated, doubt, runs: counted ? { open: tracks.filter((one) => one === 'ouvert').length, total: tracks.length, groomed: null } : null,
    notes: [...(counted && /^ouverte?$/i.test(head) ? [] : [quote(head)]), ...(fresh ? [quote(entry)] : [])] });
}

/** Compteurs sans année : le compte des pistes ne vaut que si le dernier traçage est récent et que le titre ne dit pas « fermé ». */
export function sources(body, now) {
  const { stated, html } = page(body, now);
  const counter = (title) => {
    const part = between(html, `elementor-counter-title">${title}<`, 'elementor-counter-title', true);
    return { value: Number(/data-to-value="(\d+)"/.exec(part)?.[1] ?? NaN), suffix: plain(`<${/elementor-counter-number-suffix"[^>]*>[^<]*/.exec(part)?.[0] ?? '>'}`) };
  };
  const [runs, track] = [counter('PISTES'), counter('TRACÉ')];
  const total = Number(/^\/ ?(\d{1,2})$/.exec(runs.suffix)?.[1] ?? NaN);
  if (!(runs.value <= total && total >= 5)) throw changed();
  const traced = pastDay(track.value, track.suffix, now);
  const head = plain(/<h2\b[^>]*>[\s\S]*?<\/h2>/i.exec(html)?.[0] ?? '');
  const recent = traced !== null && now - traced < RECENT;
  return state({ kind: 'edited', stated, traced: recent ? traced : null, runs: recent && !/ferm/i.test(head) ? { open: runs.value, total, groomed: null } : null,
    notes: /ouver|ferm|trac|condition|préparation/i.test(head) ? [quote(head)] : [] });
}

/** Un seul sentier. La Ville ne date pas son état : il est cité, jamais affirmé. */
export function saintAubin(body) {
  const part = between(body, 'id="accordion-sentiers-de-ski-de-fond"', 'c-rubric-card__cms-content');
  const read = (name) => plain(`<${new RegExp(`${name}[^>]*>[^<]*`).exec(part)?.[0] ?? '>'}`);
  const word = read('c-status-card__desc');
  if (!/^(ouvert|fermé)e?$/i.test(word)) throw changed();
  return state({ notes: [quote([word, read('c-status-card__note')].filter(Boolean).join(' – '))] });
}

const wordpress = (site, id) => `https://${site}/wp-json/wp/v2/pages/${id}?_fields=modified_gmt,content`;
/** `relay` : chemin du Worker, qui lit le site de la Ville à la place du serveur. */
export const NORDIC_SITES = [
  { centre: 'Mont Grand-Fonds', url: 'https://montgrandfonds.com/fr/live', type: 'text/html', parse: grandFonds },
  { centre: 'Sentier des Caps de Charlevoix', url: wordpress('www.sentierdescaps.com', 2905), type: 'application/json', parse: caps },
  { centre: 'Les Vallons des Éboulements', url: wordpress('vallonsdeseboulements.com', 32), type: 'application/json', parse: vallons },
  { centre: 'Les Sources Joyeuses', url: wordpress('lessourcesjoyeuses.com', 10), type: 'application/json', parse: sources },
  { centre: 'Centre éducatif Saint-Aubin', url: 'https://www.baiesaintpaul.com/loisirs-culture-et-vie-collective/installations-recreatives-et-plein-air/etats-des-sites', relay: '/etats-des-sites', type: 'text/html', parse: saintAubin },
];
