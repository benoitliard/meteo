// Tendance sur 14 jours : le graphique déjà calculé par meteosimple.org, lu balise par balise. Sans DOM : partagé par le serveur, l'app et les tests.
export const FORTNIGHT_LIFE = 3 * 3600; // s : une lecture plus vieille n'est plus montrée
const DAYS = 14;
const TAGS = new Set(['div', 'ul', 'li', 'span', 'b', 'i', 'p', 'bdi', 'svg', 'path', 'rect', 'text']);
const ATTRIBUTES = new Set(['class', 'dir', 'lang', 'role', 'tabindex', 'aria-label', 'aria-hidden', 'd', 'x', 'y', 'width', 'height', 'rx', 'viewBox']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const plain = (text) => text.replace(/&([^;&\s]{1,8});/g, (all, name) => { if (!(name in ENTITIES)) throw new Error('caractère inattendu'); return ENTITIES[name]; });

/** Balises -> [nom, attributs, ...contenu]. Toute balise ou tout attribut inconnu fait échouer la lecture. */
export function readMarkup(markup) {
  const root = ['root', {}];
  const open = [root];
  let end = 0;
  const add = (text) => { if (/[<>]/.test(text)) throw new Error('balise illisible'); if (text.trim() || (text && !text.includes('\n'))) open.at(-1).push(plain(text)); };
  for (const { 0: all, 1: close, 2: name, 3: inside, 4: alone, index } of markup.matchAll(/<(\/?)([a-z]+)((?: [A-Za-z-]+="[^"<>]*")*)(\/?)>/g)) {
    add(markup.slice(end, index));
    end = index + all.length;
    if (!TAGS.has(name)) throw new Error(`balise inattendue : ${name}`);
    if (close) { if (open.length < 2 || open.pop()[0] !== name) throw new Error('balises mal fermées'); continue; }
    const attributes = {};
    for (const [, key, value] of inside.matchAll(/ ([A-Za-z-]+)="([^"]*)"/g)) {
      if (!ATTRIBUTES.has(key)) throw new Error(`attribut inattendu : ${key}`);
      attributes[key] = plain(value);
    }
    const node = [name, attributes];
    open.at(-1).push(node);
    if (!alone) open.push(node);
  }
  add(markup.slice(end));
  if (open.length !== 1) throw new Error('balises mal fermées');
  return root.slice(2);
}

const all = (nodes, name) => nodes.flatMap((node) => (Array.isArray(node) ? [...(node[0] === name ? [node] : []), ...all(node.slice(2), name)] : []));
/** Réponse de meteosimple.org -> éléments du graphique et de sa légende. */
export function parseTrend(text) {
  const markup = JSON.parse(text);
  if (typeof markup !== 'string') throw new Error('réponse inattendue');
  const nodes = readMarkup(markup).filter(Array.isArray);
  const drawn = all(nodes, 'path').every(([, { d }]) => /^[MCLZ\d\s.-]*$/.test(d ?? 'x'));
  if (all(nodes, 'li').length !== DAYS || all(nodes, 'svg').length !== 1 || all(nodes, 'text').length < DAYS || !drawn || /NaN|undefined/.test(markup)) throw new Error('tendance incomplète');
  return nodes;
}

/** Réponse de notre serveur : { read, nodes }, ou rien si la lecture est trop vieille. */
export function parseFortnight(text) {
  const { read, nodes } = JSON.parse(text);
  if (!Number.isFinite(read) || !Array.isArray(nodes) || !nodes.length) throw new Error('tendance illisible');
  return { read, nodes };
}
export const currentFortnight = (known, now) => (known && now - known.read < FORTNIGHT_LIFE ? known : null);
