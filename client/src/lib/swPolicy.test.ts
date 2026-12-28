import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://budget.household.example';
const SW_PATH = path.resolve(import.meta.dirname, '../../public/sw.js');

interface MockSwRequest {
  url: string;
  method: string;
  mode?: string;
  destination?: string;
}

interface MockFetchEvent {
  request: MockSwRequest;
  respondWith: ReturnType<typeof vi.fn>;
}

function loadServiceWorker(origin = ORIGIN) {
  const source = fs.readFileSync(SW_PATH, 'utf8');
  const listeners = new Map<string, (event: unknown) => void>();
  const cacheStore = new Map<string, unknown>();

  const cache = {
    put: vi.fn(async (req: MockSwRequest, res: unknown) => {
      cacheStore.set(req.url, res);
    }),
  };

  const cachesMock = {
    keys: vi.fn(async () => []),
    delete: vi.fn(async () => true),
    match: vi.fn(async (req: MockSwRequest) => cacheStore.get(req.url)),
    open: vi.fn(async () => cache),
  };

  const fetchMock = vi.fn(async () => ({
    ok: true,
    type: 'basic',
    clone: () => ({ ok: true, type: 'basic' }),
  }));

  const selfStub = {
    location: { origin },
    addEventListener: vi.fn((type: string, handler: (event: unknown) => void) => {
      listeners.set(type, handler);
    }),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}) },
  };

  const context = vm.createContext({
    self: selfStub,
    caches: cachesMock,
    fetch: fetchMock,
    URL,
  });

  vm.runInContext(source, context, { filename: 'sw.js' });

  return {
    shouldCacheRequest: context.shouldCacheRequest as (req: MockSwRequest) => boolean,
    dispatchFetch(request: MockSwRequest): MockFetchEvent {
      const handler = listeners.get('fetch');
      if (!handler) throw new Error('fetch listener not registered');
      const event: MockFetchEvent = {
        request,
        respondWith: vi.fn(),
      };
      handler(event);
      return event;
    },
    cachesMock,
    fetchMock,
  };
}

describe('service worker caching policy (client/public/sw.js)', () => {
  it('rejects /api and /api/* requests', () => {
    const sw = loadServiceWorker();

    for (const url of [
      `${ORIGIN}/api`,
      `${ORIGIN}/api/accounts`,
      `${ORIGIN}/api/transactions?month=2026-12`,
    ]) {
      const req = { url, method: 'GET', mode: 'same-origin', destination: '' };
      expect(sw.shouldCacheRequest(req)).toBe(false);
      expect(sw.dispatchFetch(req).respondWith).not.toHaveBeenCalled();
    }
  });

  it('rejects HTML navigation and document requests', () => {
    const sw = loadServiceWorker();

    for (const req of [
      { url: `${ORIGIN}/`, method: 'GET', mode: 'navigate', destination: 'document' },
      { url: `${ORIGIN}/transactions`, method: 'GET', mode: 'navigate', destination: 'document' },
      { url: `${ORIGIN}/assets/index.html`, method: 'GET', mode: 'same-origin', destination: 'document' },
    ]) {
      expect(sw.shouldCacheRequest(req)).toBe(false);
      expect(sw.dispatchFetch(req).respondWith).not.toHaveBeenCalled();
    }
  });

  it('rejects cross-origin requests', () => {
    const sw = loadServiceWorker();

    for (const req of [
      {
        url: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans',
        method: 'GET',
        mode: 'cors',
        destination: 'style',
      },
      {
        url: 'https://evil.example/assets/app.js',
        method: 'GET',
        mode: 'cors',
        destination: 'script',
      },
    ]) {
      expect(sw.shouldCacheRequest(req)).toBe(false);
      expect(sw.dispatchFetch(req).respondWith).not.toHaveBeenCalled();
    }
  });

  it('rejects non-GET requests', () => {
    const sw = loadServiceWorker();

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const req = {
        url: `${ORIGIN}/assets/index-abc123.js`,
        method,
        mode: 'same-origin',
        destination: 'script',
      };
      expect(sw.shouldCacheRequest(req)).toBe(false);
      expect(sw.dispatchFetch(req).respondWith).not.toHaveBeenCalled();
    }
  });

  it('rejects /sw.js, SPA routes, and unhashed icons/manifest files', () => {
    const sw = loadServiceWorker();

    for (const req of [
      { url: `${ORIGIN}/sw.js`, method: 'GET', mode: 'same-origin', destination: 'serviceworker' },
      { url: `${ORIGIN}/budget`, method: 'GET', mode: 'same-origin', destination: '' },
      { url: `${ORIGIN}/icons/icon-192.png`, method: 'GET', mode: 'no-cors', destination: 'image' },
      { url: `${ORIGIN}/icons/icon-512.png`, method: 'GET', mode: 'no-cors', destination: 'image' },
      { url: `${ORIGIN}/manifest.webmanifest`, method: 'GET', mode: 'cors', destination: 'manifest' },
      { url: `${ORIGIN}/apple-touch-icon.png`, method: 'GET', mode: 'no-cors', destination: 'image' },
    ]) {
      expect(sw.shouldCacheRequest(req)).toBe(false);
      expect(sw.dispatchFetch(req).respondWith).not.toHaveBeenCalled();
    }
  });

  it('caches same-origin GET content-hashed /assets/* build files', async () => {
    const sw = loadServiceWorker();

    for (const req of [
      { url: `${ORIGIN}/assets/index-abc123.js`, method: 'GET', mode: 'cors', destination: 'script' },
      { url: `${ORIGIN}/assets/index-abc123.css`, method: 'GET', mode: 'cors', destination: 'style' },
    ]) {
      expect(sw.shouldCacheRequest(req)).toBe(true);
      const event = sw.dispatchFetch(req);
      expect(event.respondWith).toHaveBeenCalledTimes(1);
      await event.respondWith.mock.calls[0][0];
    }

    expect(sw.fetchMock).toHaveBeenCalledTimes(2);
    expect(sw.cachesMock.open).toHaveBeenCalledWith('budgetapp-static-v1');
  });

  it('rejects malformed URLs safely', () => {
    const sw = loadServiceWorker();
    const req = { url: 'not-a-valid-url', method: 'GET' };
    expect(sw.shouldCacheRequest(req)).toBe(false);
    expect(sw.dispatchFetch(req).respondWith).not.toHaveBeenCalled();
  });
});
