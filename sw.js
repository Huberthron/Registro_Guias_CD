const CACHE_NAME = 'chavez-guias-v78-pwa-install-button';
const urlsToCache = [
  './',
  './index.html',
  './manifest.json',
  './styles.css',
  './gps.css',
  './scripts/theme.js',
  './scripts/utils.js',
  './scripts/audit.js',
  './scripts/notifications.js',
  './scripts/transports.js',
  './scripts/ui-actions.js',
  './scripts/main.js',
  './scripts/landing-media.js',
  './scripts/pwa-install.js',
  './scripts/app-state.js',
  './scripts/auth.js',
  './scripts/profile-settings.js',
  './scripts/app-shell.js',
  './scripts/form-tools.js',
  './scripts/guides-list.js',
  './scripts/history.js',
  './scripts/guide-workflows.js',
  './scripts/guide-details.js',
  './scripts/dashboard.js',
  './scripts/gps-tracking.js',
  './scripts/distribucion-local.js',
  './scripts/manifiestos.js',
  './scripts/distribucion-local-monitor.js',
  './scripts/dl-mapa.js',
  './logo chavez 3.png',
  './icon-192.png',
  './icon-512.png',
  './logo-bcplus.png',
  './logo-kolla.png',
  './logo-osyuaa.png',
  './logo-thunupa.png',
  './logo-deltax.png',
  './logo-app-blanco.png',
  './cedis-dia.webp',
  './cedis-noche.webp'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME) return caches.delete(cacheName);
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  const isAppAsset = event.request.destination === 'document' ||
    event.request.destination === 'script' ||
    event.request.destination === 'style' ||
    url.pathname.endsWith('/sw.js') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/manifest.json');

  if (!isAppAsset) {
    event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)));
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.ok && url.origin === self.location.origin) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseClone));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html')))
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close(); 
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (let client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow('./');
    })
  );
});
