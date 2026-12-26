const CACHE_NAME = 'svoya-igra-v0.5.0';
const SHELL = [
  './',
  './index.html',
  './styles.css?v=0.5.0',
  './app.js?v=0.5.0',
  './firebase-config.js?v=0.5.0',
  './demo-pack.js?v=0.5.0',
  './packs.js?v=0.5.0',
  './manifest.json?v=0.5.0',
  './editor.html',
  './editor.js?v=0.5.0',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // По одному файлу: отсутствующая PNG-иконка не должна ломать установку SW.
      .then((cache) => Promise.allSettled(SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first: обновления подхватываются сразу, кэш — только офлайн-фолбэк.
// Чужие домены (Firebase, CDN) не кэшируем.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
