// Garde une copie de l'app pour l'ouvrir hors connexion. Le réseau reste prioritaire.
const CACHE = 'app-v3';
const FILES = ['./', 'style.css', 'app.js', 'chart.js', 'format.js', 'alert.js', 'rivers.js', 'icon.svg', 'icon-180.png', 'manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)));
    }
    return response;
  }).catch(async () => (await caches.match(event.request)) || Response.error()));
});
