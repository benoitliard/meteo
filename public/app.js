// Coquille de l'app : onglets et chargement des blocs. Aucun import fixe : un module en échec ne vide pas la page.
const TABS = { '#meteo': 'weather', '#radar': 'radar', '#rivieres': 'rivers', '#fleuve': 'fleuve' };
// module -> [onglet, boîte où dire qu'il manque]
const BLOCKS = {
  station: ['#meteo', 'station-state'], forecast: ['#meteo', 'forecast'], radar: ['#radar', 'radar-card'],
  rivers: ['#rivieres', 'rivers-summary'], tides: ['#fleuve', 'tide-stations'], marine: ['#fleuve', 'marine'],
};
const $ = (id) => document.getElementById(id);
let tr = (text) => text; // sans le module de langue, l'app reste en français
const views = new Map();
const warmers = new Map();

// « #rivieres/station » vise une carte
const currentTab = () => Object.keys(TABS).find((tab) => location.hash.split('/')[0] === tab) ?? '#meteo';

function show(name) {
  try { views.get(name)?.(BLOCKS[name][0] === currentTab()); } catch (error) { console.warn(`Bloc ${name} :`, error); }
}

function showTab() {
  const tab = currentTab();
  for (const [hash, id] of Object.entries(TABS)) $(id).hidden = hash !== tab;
  for (const link of document.querySelectorAll('#tabs a')) {
    if (link.hash === tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  Object.keys(BLOCKS).forEach(show);
}

function missing(name) {
  const text = document.createElement('p');
  text.className = 'when warn';
  text.textContent = tr('Ce bloc ne s’est pas chargé.');
  const button = document.createElement('button');
  button.className = 'retry';
  button.textContent = tr('Recharger l’app');
  button.addEventListener('click', () => location.reload());
  $(BLOCKS[name][1]).replaceChildren(text, button);
  if (name === 'rivers') $('river-alerts').textContent = tr('Impossible de vérifier l’état des rivières.');
}

window.addEventListener('hashchange', () => { scrollTo(0, 0); showTab(); });
showTab();
import('./lang.js').then((module) => { tr = module.tr; module.translatePage(); }).catch((error) => console.warn('Langue :', error));
const loaded = Object.keys(BLOCKS).map((name) => import(`./${name}.js`)
  .then((module) => { views.set(name, module.show); warmers.set(name, module.warm); show(name); })
  .catch((error) => { console.warn(`Bloc ${name} :`, error); missing(name); }));

/** Lit d'avance les autres onglets, une source à la fois, après l'onglet affiché. Une donnée encore fraîche n'est pas relue. */
let warming = false;
async function warmTabs() {
  if (warming || document.hidden || navigator.connection?.saveData) return;
  warming = true;
  const names = [...warmers.keys()];
  const here = (name) => BLOCKS[name][0] === currentTab();
  for (const name of [...names.filter(here), ...names.filter((name) => !here(name))]) {
    if (document.hidden) break; // la suite attend le retour de la personne
    try { await warmers.get(name)?.(); } catch (error) { console.warn(`Préchargement ${name} :`, error); }
  }
  warming = false;
}
Promise.all(loaded).then(() => {
  warmTabs();
  document.addEventListener('visibilitychange', warmTabs);
});
// Fermée en touchant à côté, une bulle perd le focus : il revient au bouton qui l'a ouverte.
let opener = null;
document.addEventListener('click', (event) => {
  const button = event.target.closest?.('[popovertarget]:not([popovertargetaction])');
  if (!button) return;
  opener = button;
  if (button.className === 'link') $('about-tides').open = true;
}, true);
for (const panel of document.querySelectorAll('[popover]')) {
  panel.addEventListener('toggle', (event) => {
    if (event.newState === 'closed' && document.activeElement === document.body) opener?.focus({ preventScroll: true });
  });
}
navigator.serviceWorker?.register('sw.js').catch(() => {}); // l'app marche aussi sans lui
