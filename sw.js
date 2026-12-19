// ============================================
// Kongo-Ticket — Service Worker Production
// À placer à la racine sous : sw.js
// ============================================

const CACHE_NAME = 'kongoticket-pwa-v1';

const ASSETS_STATIQUES = [
  './',
  './index.html',
  './organisateur.html',
  './dg.html',
  './manifest.json',
  './qr-sign.js',
  './billet-visuel.js',
  './offline-db.js',
  './scan-offline.js',
  './agents-dg.js',
  './vendor/qrcode.min.js',
  './vendor/jsqr.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const asset of ASSETS_STATIQUES) {
        try {
          await cache.add(asset);
        } catch (_) {
          // N'interrompt pas l'installation si un fichier optionnel manque
        }
      }
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const estMemeOrigine = url.origin === self.location.origin;

  // Requêtes Supabase / API externes : réseau en priorité, jamais mises en cache durable
  if (!estMemeOrigine || url.pathname.includes('/rest/') || url.pathname.includes('/rpc/')) {
    return;
  }

  // Navigation HTML : réseau puis repli sur index.html / page en cache
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return res;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  // Assets statiques : cache d'abord, mise à jour en arrière-plan
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});
