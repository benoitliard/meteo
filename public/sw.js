// Garde une copie de l'app pour l'ouvrir hors connexion. Le réseau reste prioritaire.
const CACHE = 'app-v4';
const FILES = ['./', 'style.css', 'app.js', 'chart.js', 'format.js', 'alert.js', 'rivers.js', 'push.js', 'tides.js', 'tide.js', 'ec.js', 'forecast.js', 'marine.js', 'radar.js', 'map.js', 'icon.svg', 'icon-180.png', 'manifest.webmanifest'];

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

self.addEventListener('push', (event) => {
  const { title, body, url, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, tag, renotify: true, icon: 'icon-180.png', lang: 'fr', data: url }));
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
