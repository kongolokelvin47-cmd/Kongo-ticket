// ============================================
// Kongo-Ticket — Service Worker Production
// À placer à la racine sous : sw.js
// ============================================

const CACHE_NAME = 'kongoticket-pwa-v3';

const ASSETS_STATIQUES = [
  './',
  './index.html',
  './organisateur.html',
  './achat-invitations.html',
  './creer-invitation.html',
  './dg.html',
  './manifest.json',
  './supabase.js',
  './qr-sign.js',
  './billet-visuel.js',
  './offline-db.js',
  './scan-offline.js',
  './auth-scanner-local.js',
  './agents-dg.js',
  './public-events-flow.js',
  './paiements.js',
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
  if (!estMemeOrigine || url.pathname.includes('/rest/') || url.pathname.includes('/rpc/') || url.pathname.includes('/storage/')) {
    return;
  }

  const estScriptOuHtml =
    request.mode === 'navigate' ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.html');

  // Navigation & scripts/modules : réseau d'abord (évite les décalages Vercel), repli cache hors-ligne
  if (estScriptOuHtml) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || caches.match('./index.html') || new Response('Hors-ligne', { status: 503 });
        })
    );
    return;
  }

  // Autres assets statiques : cache d'abord, mise à jour en arrière-plan
  event.respondWith(
    caches.match(request).then(async (cached) => {
      const fetchPromise = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => null);

      if (cached) return cached;
      const networkRes = await fetchPromise;
      return networkRes || new Response('Ressource indisponible', { status: 503 });
    })
  );
});
