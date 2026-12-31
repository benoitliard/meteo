// Garde une copie de l'app pour l'ouvrir hors connexion. Le réseau reste prioritaire.
const CACHE = 'app-v64';
// La bibliothèque de carte et le rivage (gros) sont gardés à la première ouverture de la carte.
const FILES = ['./', 'style.css', 'app.js', 'source.js', 'block.js', 'api.js', 'station.js', 'record.js', 'chart.js', 'format.js', 'lang.js', 'texts.js', 'arabic.js', 'alert.js', 'rivers.js', 'gauges.js', 'gaugelist.js', 'photo.js', 'push.js', 'wharf.js', 'mountain.js', 'climate.js', 'curious.js', 'night.js', 'ski.js', 'hills.js', 'nordic.js', 'fortnight.js', 'fortnightpanel.js', 'fires.js', 'outages.js', 'power.js', 'fallen.js', 'fallpanel.js', 'quakes.js', 'quakepanel.js', 'sea.js', 'snowfall.js', 'energy.js', 'birds.js', 'spring.js', 'springpanel.js', 'sap.js', 'sappanel.js', 'trails.js', 'energypanel.js', 'satellite.js', 'tides.js', 'tide.js', 'water.js', 'current.js', 'cover.js', 'ice.js', 'flow.js', 'ec.js', 'city.js', 'amounts.js', 'readings.js', 'forecast.js', 'marine.js', 'zones.js', 'buoys.js', 'buoypanel.js', 'radar.js', 'nextradar.js', 'roads.js', 'sky.js', 'roadpanel.js', 'map.js', 'wind.js', 'windmap.js', 'airmap.js', 'aurora.js', 'dark.js', 'depth.js', 'basemap.js', 'particles.js', 'barlow-400.woff2', 'barlow-700.woff2', 'icon.svg', 'icon-180.png', 'manifest.webmanifest'];

const SLOW = 3000; // ms
const saved = async (request) => { try { return await (await caches.open(CACHE)).match(request); } catch { return undefined; } };

self.addEventListener('activate', (event) => {
  // Seules les copies d'anciennes versions de cette app sont effacées.
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith('app-') && name !== CACHE).map((name) => caches.delete(name)))));
});

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  const network = fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {})); // stockage plein
    }
    return response;
  });
  // Un réseau trop lent ne retient pas l'app : après 3 s, la copie sert.
  const late = new Promise((resolve) => { setTimeout(resolve, SLOW); }).then(() => saved(event.request)).then((copy) => copy ?? network);
  event.respondWith(Promise.race([network, late]).catch(async () => (await saved(event.request)) ?? Response.error()));
});

self.addEventListener('push', (event) => {
  const { title, body, url, tag, lang = 'fr' } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, tag, renotify: true, icon: 'icon-180.png', lang, dir: 'auto', data: url }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data || './', self.registration.scope).href;
  event.waitUntil(clients.matchAll({ type: 'window' }).then(async ([open]) => {
    if (!open) return clients.openWindow(url);
    await open.focus();
    return open.navigate(url).catch(() => clients.openWindow(url));
  }));
});
