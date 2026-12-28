// BudgetApp minimal service worker (ADR-0005).
// Strictly caches only same-origin GET requests for Vite's content-hashed static
// build assets under /assets/. Never intercepts or caches /api/*, HTML navigations,
// unhashed icons/manifest, cross-origin requests, non-GET requests, or /sw.js.

const CACHE_NAME = 'budgetapp-static-v1';

function shouldCacheRequest(request) {
  if (request.method.toUpperCase() !== 'GET') {
    return false;
  }

  if (
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    request.destination === 'serviceworker'
  ) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(request.url);
  } catch {
    return false;
  }

  if (parsed.origin !== self.location.origin) {
    return false;
  }

  return parsed.pathname.startsWith('/assets/');
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (!shouldCacheRequest(event.request)) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(event.request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    }),
  );
});
