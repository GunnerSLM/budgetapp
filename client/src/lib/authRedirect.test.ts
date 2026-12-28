import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import {
  buildPublicAuthUrl,
  findUnauthorizedQueryError,
  shouldRetryQuery,
} from './authRedirect';

describe('buildPublicAuthUrl', () => {
  it('combines publicUrl origin with current pathname and query string', () => {
    expect(
      buildPublicAuthUrl('https://budget.tailnet.ts.net', '/transactions', '?month=2026-12&q=rent'),
    ).toBe('https://budget.tailnet.ts.net/transactions?month=2026-12&q=rent');
  });

  it('normalizes trailing slashes and root paths', () => {
    expect(buildPublicAuthUrl('https://budget.example.com/', '/', '')).toBe(
      'https://budget.example.com/',
    );
    expect(buildPublicAuthUrl('http://budget.home.arpa:8443/ignored', '/budget', '')).toBe(
      'http://budget.home.arpa:8443/budget',
    );
  });

  it('returns null for missing, malformed, credentialed, or non-http(s) URLs', () => {
    expect(buildPublicAuthUrl(null, '/', '')).toBeNull();
    expect(buildPublicAuthUrl('', '/', '')).toBeNull();
    expect(buildPublicAuthUrl('not-a-url', '/', '')).toBeNull();
    expect(buildPublicAuthUrl('javascript:alert(1)', '/', '')).toBeNull();
    expect(buildPublicAuthUrl('https://user:pass@budget.example.com', '/', '')).toBeNull();
  });
});

describe('shouldRetryQuery', () => {
  it('skips retries for 401 ApiError', () => {
    expect(shouldRetryQuery(0, new ApiError('Unauthorized', 401))).toBe(false);
  });

  it('retries non-401 errors up to 3 times', () => {
    const forbiddenError = new ApiError('Deactivated', 403);
    expect(shouldRetryQuery(0, forbiddenError)).toBe(true);
    expect(shouldRetryQuery(2, forbiddenError)).toBe(true);
    expect(shouldRetryQuery(3, forbiddenError)).toBe(false);

    const serverError = new ApiError('Server error', 500);
    expect(shouldRetryQuery(0, serverError)).toBe(true);
    expect(shouldRetryQuery(2, serverError)).toBe(true);
    expect(shouldRetryQuery(3, serverError)).toBe(false);
    expect(shouldRetryQuery(0, new Error('Network error'))).toBe(true);
  });
});

describe('findUnauthorizedQueryError', () => {
  it('returns null when queries have no errors or only non-401 errors', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['me'], { id: 'm1' });
    await qc
      .fetchQuery({
        queryKey: ['settings'],
        queryFn: async () => {
          throw new ApiError('Your Member access has been deactivated by the Owner', 403);
        },
      })
      .catch(() => {});
    await qc
      .fetchQuery({
        queryKey: ['accounts'],
        queryFn: async () => {
          throw new ApiError('Internal server error', 500);
        },
      })
      .catch(() => {});

    expect(findUnauthorizedQueryError(qc)).toBeNull();
  });

  it('returns the 401 ApiError and prefers one with publicUrl when multiple exist', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const errWithoutUrl = new ApiError('Authentication required', 401);
    const errWithUrl = new ApiError(
      'Authentication required (missing Remote-User header)',
      401,
      'https://budget.tailnet.ts.net',
    );

    await qc
      .fetchQuery({
        queryKey: ['settings'],
        queryFn: async () => {
          throw errWithoutUrl;
        },
      })
      .catch(() => {});
    expect(findUnauthorizedQueryError(qc)).toBe(errWithoutUrl);

    await qc
      .fetchQuery({
        queryKey: ['me'],
        queryFn: async () => {
          throw errWithUrl;
        },
      })
      .catch(() => {});
    expect(findUnauthorizedQueryError(qc)).toBe(errWithUrl);
  });
});
