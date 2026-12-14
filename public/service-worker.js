const CACHE_NAME = 'driver-mobilidade-sw-v4';
const ESSENTIAL_ASSETS = [
  '/passageiro',
  '/manifest.webmanifest',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
];

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        ESSENTIAL_ASSETS.map(async (assetUrl) => {
          const controller =
            typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
          try {
            const response = await fetch(assetUrl, {
              cache: 'no-cache',
              credentials: 'same-origin',
              signal: controller ? controller.signal : undefined,
            });
            if (response && response.ok && response.type === 'basic') {
              await cache.put(assetUrl, response.clone());
            }
          } catch {
            // Falha individual ou timeout não bloqueia a instalação do Service Worker
          } finally {
            if (timer) clearTimeout(timer);
          }
        })
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.allSettled(
          keys
            .filter(
              (key) =>
                (key.startsWith('driver-') || key.startsWith('workbox-')) &&
                key !== CACHE_NAME
            )
            .map((key) => caches.delete(key))
        )
      ),
    ])
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Intercepta apenas requisições da mesma origem; externas seguem direto para a rede
  if (url.origin !== self.location.origin) return;

  // Arquivo do próprio SW, APIs, autenticação e módulos internos passam direto para a rede
  if (
    url.pathname === '/service-worker.js' ||
    url.pathname === '/sw.js' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/auth/') ||
    url.pathname.startsWith('/__/firebase/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/src/') ||
    url.searchParams.has('code') ||
    url.searchParams.has('state') ||
    req.headers.has('authorization')
  ) {
    return;
  }

  if (req.mode === 'navigate') {
    const cacheKey = url.pathname.startsWith('/passageiro') ? '/passageiro' : '/';
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            void caches.open(CACHE_NAME).then((c) => c.put(cacheKey, copy));
          }
          return res;
        })
        .catch(async () => {
          const cachedRoute = await caches.match(cacheKey);
          if (cachedRoute) return cachedRoute;
          const cachedRoot = await caches.match('/');
          return cachedRoot || Response.error();
        })
    );
    return;
  }

  if (
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/client-manifest.json' ||
    url.pathname === '/driver-manifest.json'
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            void caches.open(CACHE_NAME).then((c) => c.put(url.pathname, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(url.pathname)) || Response.error())
    );
    return;
  }

  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/pwa-') ||
    url.pathname === '/apple-touch-icon.png'
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              void caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached || Response.error());
        return cached || networkFetch;
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow('/passageiro');
        }
        return undefined;
      })
  );
});
