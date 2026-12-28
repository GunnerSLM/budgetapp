// BudgetApp minimal service worker (ADR-0005).
// Mirrors client/src/lib/swPolicy.ts: never intercepts or caches /api/*,
// HTML navigations, cross-origin requests, non-GET requests, or /sw.js.

const CACHE_NAME = 'budgetapp-static-v1';
const CACHEABLE_PREFIXES = ['/assets/', '/icons/'];
const CACHEABLE_EXACT = new Set(['/manifest.webmanifest', '/apple-touch-icon.png']);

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

  const { pathname } = parsed;
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/sw.js') {
    return false;
  }

  if (CACHEABLE_EXACT.has(pathname)) {
    return true;
  }

  return CACHEABLE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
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
