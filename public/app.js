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
const firsts = []; // premières réponses attendues en haut de l'onglet Météo
const loaded = Object.keys(BLOCKS).map((name) => import(`./${name}.js`)
  .then((module) => { views.set(name, module.show); warmers.set(name, module.warm); firsts.push(module.first); show(name); })
  .catch((error) => { console.warn(`Bloc ${name} :`, error); missing(name); }));

// L'onglet Météo se montre d'un coup : un avis arrivé après les mesures les ferait descendre sous les yeux.
// style.css le montre de toute façon après 1 s.
Promise.all(loaded).then(() => Promise.all(firsts)).then(() => $('weather').classList.add('ready'));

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

// Installation : une invitation sur téléphone, puis un bouton dans le menu.
// L'événement de Chrome arrive seulement si l'app peut être installée et ne l'est pas déjà.
const INVITE_EVERY = 20_000; // ms avant l'invitation, puis entre deux essais
const INVITE_AGAIN = 30 * 86400e3; // ms de silence après l'invitation
const invite = $('invite');
// L'iPhone n'a pas d'événement : l'invitation explique le geste. Les navigateurs de Facebook et d'Instagram ne savent pas installer.
const iphone = /iPhone|iPad/.test(navigator.userAgent) && !/FBAN|FBAV|Instagram/.test(navigator.userAgent) && !navigator.standalone;
let installer = null;
const offerInstall = (event) => { installer = event; $('install').hidden = !event; };
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); offerInstall(event); }); // une seule invitation : la nôtre
window.addEventListener('appinstalled', () => { offerInstall(null); invite.hidden = true; });

const inviting = setInterval(() => {
  if (document.hidden || !(installer || iphone) || !matchMedia('(pointer: coarse)').matches || document.querySelector(':popover-open, dialog[open]')) return;
  clearInterval(inviting);
  try {
    if (Date.now() - Number(localStorage.getItem('invitation')) < INVITE_AGAIN) return;
    localStorage.setItem('invitation', Date.now());
  } catch { return; } // sans mémoire, elle reviendrait à chaque visite
  $('invite-tap').hidden = $('invite-install').hidden = !installer;
  $('invite-iphone').hidden = Boolean(installer);
  invite.hidden = false;
}, INVITE_EVERY);
$('invite-close').addEventListener('click', () => { invite.hidden = true; });
for (const id of ['install', 'invite-install']) $(id).addEventListener('click', () => {
  const event = installer;
  invite.hidden = true;
  offerInstall(null); // une demande ne sert qu'une fois ; Chrome en envoie une autre après un refus
  event?.prompt()?.catch((error) => console.warn('Installation :', error));
});

// Le menu de partage du téléphone, sinon le lien copié.
$('share').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}`;
  const label = $('share-label');
  try {
    if (navigator.share) return await navigator.share({ title: document.title, url });
    await navigator.clipboard.writeText(url);
    label.textContent = tr('Lien copié');
  } catch (error) {
    if (error.name === 'AbortError') return; // menu fermé sans choisir
    label.textContent = url; // à copier à la main
  }
  setTimeout(() => { label.textContent = tr('Partager l’app'); }, 5000);
});

// Une app gardée en arrière-plan, ou ouverte sur sa copie, a un ancien code : à l'ouverture et à chaque retour,
// elle se recharge si le serveur a une autre version. Si la personne l'utilise déjà, elle se recharge en quittant l'écran.
const CHECK = 60 * 1000; // ms entre deux vérifications
const LATE = 3000; // ms : plus tard, la personne utilise déjà l'app
const version = document.querySelector('meta[name="version"]')?.content;
let checked = -Infinity;
let touched = false; // la personne a touché l'app depuis son retour
let stale = false; // une autre version attend
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { touched = true; }, { capture: true, passive: true });
const busy = () => document.querySelector(':popover-open, dialog[open]');
async function checkVersion(opening) {
  if (!version || Date.now() - checked < CHECK) return;
  try {
    const response = await fetch('api/version', { signal: AbortSignal.timeout(LATE) });
    if (!response.ok) return;
    const { version: latest } = await response.json();
    checked = Date.now();
    if (!latest || latest === version) return;
    // Sur un réseau lent, la page rechargée peut encore venir de la copie : jamais deux fois de suite.
    if (opening && sessionStorage.getItem('rechargée') === latest) return;
    sessionStorage.setItem('rechargée', latest);
    if (touched || document.hidden || busy()) stale = true;
    else location.reload();
  } catch { /* hors connexion : prochain retour */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (stale && !busy()) location.reload();
    return;
  }
  touched = false;
  checkVersion(false);
});
checkVersion(true);
navigator.serviceWorker?.register('sw.js').catch(() => {}); // l'app marche aussi sans lui
