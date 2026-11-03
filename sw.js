  const CACHE_NAME = 'chavez-guias-v30-fix'; // SUBIMOS A v10.
  const urlsToCache = [
    './',
    './index.html',
    './app.js',
    './logo chavez 3.png',
    './logo-bcplus.png',
    './logo-kolla.png',
    './logo-osyuaa.png',
    './logo-thunupa.png'
  ];

  self.addEventListener('install', event => {
    event.waitUntil(
      caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache))
    );
    self.skipWaiting();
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

  self.addEventListener('fetch', event => {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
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
