// Coquille de l'app : onglets et chargement des blocs. Aucun import fixe : un module en échec ne vide pas la page.
const TABS = { '#meteo': 'weather', '#radar': 'radar', '#rivieres': 'rivers', '#fleuve': 'fleuve' };
// module -> [onglet, boîte où dire qu'il manque]
const BLOCKS = {
  station: ['#meteo', 'station-state'], forecast: ['#meteo', 'forecast'], fortnightpanel: ['#meteo', 'fortnight'], mountain: ['#meteo', 'mountain'], fallpanel: ['#meteo', 'fallen'], power: ['#meteo', 'power'], night: ['#meteo', 'night'], ski: ['#meteo', 'ski'], quakepanel: ['#meteo', 'quakes'], sappanel: ['#meteo', 'sap'], springpanel: ['#meteo', 'spring'], curious: ['#meteo', 'curious'], radar: ['#radar #fleuve', 'radar-card'], // la même carte sert aux deux onglets
  rivers: ['#rivieres', 'rivers-summary'], gauges: ['#rivieres', 'gauges'], wharf: ['#fleuve', 'wharf'], tides: ['#fleuve', 'tide-stations'], water: ['#fleuve', 'current'], ice: ['#fleuve', 'ice'], marine: ['#fleuve', 'marine'], zones: ['#fleuve', 'zones'], buoypanel: ['#fleuve', 'buoys'],
};
const $ = (id) => document.getElementById(id);
let tr = (text) => text; // sans le module de langue, l'app reste en français
const views = new Map();
const warmers = new Map();

// « #rivieres/station » vise une carte
const currentTab = () => Object.keys(TABS).find((tab) => location.hash.split('/')[0] === tab) ?? '#meteo';

const isHere = (name) => BLOCKS[name][0].split(' ').includes(currentTab());
function show(name) {
  try { views.get(name)?.(isHere(name)); } catch (error) { console.warn(`Bloc ${name} :`, error); }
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
  if (name === 'zones') $('marine-warnings').textContent = tr('Impossible de vérifier les avertissements maritimes.');
  if (name === 'radar') { const card = document.createElement('div'); card.className = 'card'; card.append(text.cloneNode(true)); $('river-map').replaceChildren(card); }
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
  for (const name of [...names.filter(isHere), ...names.filter((name) => !isHere(name))]) {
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
  if (button.className !== 'link') return;
  $('sources').open = $('about-tides').open = true;
  requestAnimationFrame(() => $('about-tides').scrollIntoView({ block: 'center' })); // une fois le menu ouvert
}, true);
for (const panel of document.querySelectorAll('[popover]')) {
  panel.addEventListener('toggle', (event) => {
    if (event.newState === 'closed' && document.activeElement === document.body) opener?.focus({ preventScroll: true });
  });
}

// Un navigateur d'avant 2023 refuse « :popover-open » et lance une erreur ; le menu y reste dans la page.
const OPEN = CSS.supports('selector(:popover-open)') ? ':popover-open, dialog[open]' : 'dialog[open]';
const busy = () => document.querySelector(OPEN) !== null;

// Installation : une invitation sur téléphone, puis un bouton dans le menu.
// L'événement de Chrome arrive seulement si l'app peut être installée et ne l'est pas déjà.
const INVITE_EVERY = 20_000; // ms avant l'invitation, puis entre deux essais
const INVITE_AGAIN = 30 * 86400e3; // ms de silence après l'invitation
const invite = $('invite');
// Les navigateurs de Facebook et d'Instagram ne savent pas installer : l'invitation dit d'ouvrir la page dans le vrai navigateur.
const inApp = /FBAN|FBAV|Instagram/.test(navigator.userAgent);
// L'iPhone n'a pas d'événement : l'invitation explique le geste.
const iphone = /iPhone|iPad/.test(navigator.userAgent) && !inApp && !navigator.standalone;
let installer = null;
const offerInstall = (event) => { installer = event; $('install').hidden = !event; };
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); offerInstall(event); }); // une seule invitation : la nôtre
window.addEventListener('appinstalled', () => { offerInstall(null); invite.hidden = true; });

const inviting = setInterval(() => {
  if (document.hidden || !(installer || iphone || inApp) || !matchMedia('(pointer: coarse)').matches || busy()) return;
  clearInterval(inviting);
  try {
    if (Date.now() - Number(localStorage.getItem('invitation')) < INVITE_AGAIN) return;
    localStorage.setItem('invitation', Date.now());
  } catch { return; } // sans mémoire, elle reviendrait à chaque visite
  $('invite-tap').hidden = $('invite-install').hidden = !installer;
  $('invite-iphone').hidden = Boolean(installer) || inApp;
  $('invite-in-app').hidden = Boolean(installer) || !inApp;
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
function sharing(button, label, text, path) {
  button.addEventListener('click', async () => {
    const url = `${location.origin}${path}`;
    try {
      if (navigator.share) return await navigator.share({ title: document.title, url });
      await navigator.clipboard.writeText(url);
      label.textContent = tr('Lien copié');
    } catch (error) {
      if (error.name === 'AbortError') return; // menu fermé sans choisir
      label.textContent = url; // à copier à la main
    }
    setTimeout(() => { label.textContent = tr(text); }, 5000);
  });
}
sharing($('share'), $('share-label'), 'Partager l’app', '/');
sharing($('send-install'), $('send-install').querySelector('span'), 'Envoyer ces instructions', '/installer');

// Adresse du serveur MCP, à coller dans un assistant. Sans copie permise, elle reste à l'écran.
$('copy-mcp').addEventListener('click', async () => {
  const label = $('copy-mcp').querySelector('span');
  const address = $('helpers').querySelector('code').textContent;
  try { await navigator.clipboard.writeText(address); label.textContent = tr('Adresse copiée'); } catch { label.textContent = address; }
  setTimeout(() => { label.textContent = tr('Copier l’adresse'); }, 5000);
});

// Adresse envoyée par quelqu'un : le menu s'ouvre sur les étapes de ce téléphone. Fermé, l'adresse redevient celle de l'app.
if (location.pathname === '/installer') {
  const [apple, android] = $('how-install').querySelectorAll('details');
  const phone = /iPhone|iPad/.test(navigator.userAgent) ? apple : /Android/.test(navigator.userAgent) ? android : null;
  for (const one of [apple, android]) one.open = !phone || one === phone;
  try { $('about').showPopover(); } catch { /* sans popover, le menu est déjà dans la page */ }
  $('how-install').scrollIntoView({ block: 'nearest' });
  $('about').addEventListener('toggle', (event) => { if (event.newState === 'closed') history.replaceState(null, '', `/${location.hash}`); });
}

// Une app gardée en arrière-plan, ou ouverte sur sa copie, a un ancien code. Elle se recharge si le serveur a une autre version.
// Elle vérifie à l'ouverture, à chaque retour, au retour du réseau, puis chaque minute : au réveil, un téléphone est souvent
// quelques secondes sans réseau. Si la personne l'utilise, elle attend une pause ou la sortie de l'écran.
const CHECK = 60 * 1000; // ms entre deux vérifications
const SOON = 5000; // ms : écart minimal quand la personne revient
const LATE = 3000; // ms : plus tard, la personne utilise déjà l'app
const IDLE = 60 * 1000; // ms sans toucher : une pause
const LONG = 10 * 60 * 1000; // ms hors de l'écran : une vraie absence
let left = Infinity; // heure de sortie de l'écran
const version = document.querySelector('meta[name="version"]')?.content;
let checked = -Infinity;
let touched = -Infinity; // dernier toucher depuis le retour
let waiting = null; // version qui attend
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { touched = Date.now(); }, { capture: true, passive: true });
function update(leaving = false) {
  if (!waiting || busy() || (!leaving && (document.hidden || Date.now() - touched < IDLE))) return;
  try {
    // Sur un réseau lent, la page rechargée peut encore venir de la copie : un seul essai par minute.
    const [tried, at] = JSON.parse(sessionStorage.getItem('mise-à-jour') ?? '[]');
    if (tried === waiting && Date.now() - at < CHECK) return;
    sessionStorage.setItem('mise-à-jour', JSON.stringify([waiting, Date.now()]));
  } catch { return; } // sans mémoire, elle pourrait se recharger sans fin
  location.reload();
}
async function checkVersion(gap) {
  if (!version || document.hidden || Date.now() - checked < gap) return;
  try {
    const response = await fetch('api/version', { signal: AbortSignal.timeout(LATE) });
    if (!response.ok) return;
    const { version: latest } = await response.json();
    checked = Date.now();
    waiting = latest && latest !== version ? latest : null;
    update();
  } catch { /* hors connexion : prochaine vérification */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { left = Date.now(); return update(true); }
  if (Date.now() - left > LONG && !busy()) scrollTo(0, 0); // après une vraie absence, l'onglet repart du haut
  touched = -Infinity;
  if (Date.now() - checked < SOON) return;
  checked = -Infinity; // sans réseau au réveil, l'essai recommence toutes les 15 s
  checkVersion(0);
});
addEventListener('online', () => checkVersion(SOON));
setInterval(() => { update(); checkVersion(CHECK - SOON); }, CHECK / 4);
checkVersion(0);
navigator.serviceWorker?.register('sw.js').catch(() => {}); // l'app marche aussi sans lui
