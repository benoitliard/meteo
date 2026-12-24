// Affichage d'un bloc : chaque erreur de rendu reste dans son bloc.
import { el } from './chart.js';
import { ageText } from './format.js';
import { tr } from './lang.js';

const TICK = 15_000; // les heures relatives avancent même sans réseau
const drawn = new WeakMap();

/** Remplace le contenu ; garde le focus, le défilement et les détails ouverts des nœuds « data-keep ». */
export function replace(box, nodes) {
  const kept = [...box.querySelectorAll('[data-keep]')].map((node) => ({
    name: node.dataset.keep, open: node.open, left: node.scrollLeft, focus: node.contains(document.activeElement),
  }));
  box.replaceChildren(...nodes);
  for (const { name, open, left, focus } of kept) {
    const node = [...box.querySelectorAll('[data-keep]')].find((candidate) => candidate.dataset.keep === name);
    if (!node) continue;
    if (open) node.open = true;
    if (left) node.scrollLeft = left;
    if (focus) (node.querySelector(':scope > summary') ?? node).focus({ preventScroll: true });
  }
}

/** Ne touche à la page que si le contenu change : un lecteur d'écran ne relit rien. */
export function swap(box, nodes) {
  const next = el('div', {}, ...nodes);
  const content = next.innerHTML;
  if (drawn.get(box) === content) return;
  drawn.set(box, content);
  replace(box, [...next.childNodes]);
}

export function retryButton(source, name) {
  const loading = source.state.loading;
  const button = el('button', { type: 'button', class: 'retry', 'data-keep': `retry-${name}`, ...(loading ? { 'aria-disabled': 'true' } : {}) },
    loading ? tr('Nouvel essai…') : tr('Réessayer'));
  button.addEventListener('click', () => source.retry());
  return button;
}

/** Phrase courte et bouton. Avec une ancienne donnée, son âge est dit. */
export function trouble(source, name, text) {
  const { at } = source.state;
  return el('div', { class: 'trouble' },
    el('p', { class: 'when warn' }, `${text}${at === null ? '' : tr(' Dernière lecture il y a {age}.', { age: ageText(Date.now() / 1000 - at) })}`),
    retryButton(source, name));
}

/** Espace réservé pendant la première lecture. */
export const waiting = (text, height) => el('div', { class: 'waiting', style: `min-height: ${height}px` }, el('p', { class: 'when' }, text));

/** Rend `draw()` dans la boîte ; une donnée imprévue n'abîme que ce bloc. */
export function paint(box, draw) {
  try {
    swap(box, draw());
  } catch (error) {
    console.warn('Affichage :', error);
    swap(box, [el('p', { class: 'when warn' }, tr('Ce bloc ne peut pas être affiché pour le moment.'))]);
  }
}

export function onTick(update) {
  const safe = () => {
    if (document.hidden) return;
    try { update(); } catch (error) { console.warn('Affichage :', error); }
  };
  setInterval(safe, TICK);
  document.addEventListener('visibilitychange', safe);
}

/** Lit d'avance les sources d'un bloc, l'une après l'autre. */
export const warmer = (...sources) => async () => { for (const source of sources) await source.warm(); };

/** Relie des sources à un rendu. `also` : sources lues par un autre bloc. La fonction rendue montre ou cache la vue. */
export function createView(sources, render, also = []) {
  let visible = false;
  const draw = () => { if (visible) render(); };
  [...sources, ...also].forEach((source) => source.subscribe(draw));
  onTick(draw);
  return (value) => {
    if (value === visible) return;
    visible = value;
    draw();
    sources.forEach((source) => source.setActive(value));
  };
}
