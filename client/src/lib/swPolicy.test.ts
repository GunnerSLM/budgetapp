import { describe, expect, it } from 'vitest';
import { shouldCacheRequest } from './swPolicy';

const ORIGIN = 'https://budget.household.example';

describe('shouldCacheRequest', () => {
  it('rejects /api and /api/* requests', () => {
    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/api`,
        method: 'GET',
        mode: 'cors',
        destination: '',
        origin: ORIGIN,
      }),
    ).toBe(false);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/api/accounts`,
        method: 'GET',
        mode: 'cors',
        destination: '',
        origin: ORIGIN,
      }),
    ).toBe(false);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/api/transactions?month=2026-12`,
        method: 'GET',
        mode: 'same-origin',
        destination: '',
        origin: ORIGIN,
      }),
    ).toBe(false);
  });

  it('rejects HTML navigation and document requests', () => {
    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/`,
        method: 'GET',
        mode: 'navigate',
        destination: 'document',
        origin: ORIGIN,
      }),
    ).toBe(false);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/transactions`,
        method: 'GET',
        mode: 'navigate',
        destination: 'document',
        origin: ORIGIN,
      }),
    ).toBe(false);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/assets/index.html`,
        method: 'GET',
        mode: 'same-origin',
        destination: 'document',
        origin: ORIGIN,
      }),
    ).toBe(false);
  });

  it('rejects cross-origin requests', () => {
    expect(
      shouldCacheRequest({
        url: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans',
        method: 'GET',
        mode: 'cors',
        destination: 'style',
        origin: ORIGIN,
      }),
    ).toBe(false);

    expect(
      shouldCacheRequest({
        url: 'https://evil.example/assets/app.js',
        method: 'GET',
        mode: 'cors',
        destination: 'script',
        origin: ORIGIN,
      }),
    ).toBe(false);
  });

  it('rejects non-GET requests', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect(
        shouldCacheRequest({
          url: `${ORIGIN}/assets/index-abc123.js`,
          method,
          mode: 'same-origin',
          destination: 'script',
          origin: ORIGIN,
        }),
      ).toBe(false);
    }
  });

  it('rejects the service worker script itself and non-asset SPA routes', () => {
    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/sw.js`,
        method: 'GET',
        mode: 'same-origin',
        destination: 'serviceworker',
        origin: ORIGIN,
      }),
    ).toBe(false);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/budget`,
        method: 'GET',
        mode: 'same-origin',
        destination: '',
        origin: ORIGIN,
      }),
    ).toBe(false);
  });

  it('allows same-origin GET static build assets, icons, and manifest', () => {
    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/assets/index-abc123.js`,
        method: 'GET',
        mode: 'cors',
        destination: 'script',
        origin: ORIGIN,
      }),
    ).toBe(true);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/assets/index-abc123.css`,
        method: 'GET',
        mode: 'cors',
        destination: 'style',
        origin: ORIGIN,
      }),
    ).toBe(true);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/icons/icon-192.png`,
        method: 'GET',
        mode: 'no-cors',
        destination: 'image',
        origin: ORIGIN,
      }),
    ).toBe(true);

    expect(
      shouldCacheRequest({
        url: `${ORIGIN}/manifest.webmanifest`,
        method: 'GET',
        mode: 'cors',
        destination: 'manifest',
        origin: ORIGIN,
      }),
    ).toBe(true);
  });

  it('rejects malformed URLs safely', () => {
    expect(
      shouldCacheRequest({
        url: 'not-a-valid-url',
        method: 'GET',
        origin: ORIGIN,
      }),
    ).toBe(false);
  });
});
