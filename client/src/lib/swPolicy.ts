export interface SwRequestInfo {
  url: string;
  method: string;
  mode?: string;
  destination?: string;
  origin: string;
}

const CACHEABLE_PATH_PREFIXES = ['/assets/', '/icons/'] as const;
const CACHEABLE_EXACT_PATHS = new Set(['/manifest.webmanifest', '/apple-touch-icon.png']);

/**
 * Pure request-classification policy for the BudgetApp service worker (ADR-0005).
 *
 * Strictly rejects:
 * - `/api` and `/api/*` (never cache live financial data or Account balances)
 * - HTML navigation / document requests (prevents stale shells and reverse-proxy auth redirect loops)
 * - Cross-origin requests
 * - Non-GET requests
 * - The service worker script itself (`/sw.js`) and arbitrary SPA routes
 *
 * Only same-origin GET static assets (`/assets/*`, `/icons/*`, `/manifest.webmanifest`,
 * `/apple-touch-icon.png`) are eligible for caching.
 */
export function shouldCacheRequest(req: SwRequestInfo): boolean {
  if (req.method.toUpperCase() !== 'GET') {
    return false;
  }

  if (req.mode === 'navigate' || req.destination === 'document' || req.destination === 'serviceworker') {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(req.url);
  } catch {
    return false;
  }

  if (parsed.origin !== req.origin) {
    return false;
  }

  const { pathname } = parsed;

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return false;
  }

  if (pathname === '/sw.js') {
    return false;
  }

  if (CACHEABLE_EXACT_PATHS.has(pathname)) {
    return true;
  }

  return CACHEABLE_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}
