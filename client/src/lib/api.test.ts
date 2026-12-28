import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, isApiError, isUnauthorizedError } from './api';

describe('API client structured error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves HTTP 401 status, error message, and publicUrl metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: 'Authentication required (missing Remote-User header)',
            publicUrl: 'https://budget.tailnet.ts.net',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    let caught: unknown;
    try {
      await api.getMe();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(isApiError(caught)).toBe(true);
    expect(isUnauthorizedError(caught)).toBe(true);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(401);
    expect(apiErr.message).toBe('Authentication required (missing Remote-User header)');
    expect(apiErr.publicUrl).toBe('https://budget.tailnet.ts.net');
  });

  it('preserves HTTP 401 status with null publicUrl when omitted by server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(api.getMe()).rejects.toSatisfy((err: unknown) => {
      return (
        isUnauthorizedError(err) &&
        err.status === 401 &&
        err.message === 'Authentication required' &&
        err.publicUrl === null
      );
    });
  });

  it('preserves non-401 HTTP statuses (403, 400 validation, 500) without marking as unauthorized', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: 'Your Member access has been deactivated by the Owner' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    let err403: unknown;
    try {
      await api.getMe();
    } catch (err) {
      err403 = err;
    }
    expect(isApiError(err403)).toBe(true);
    expect(isUnauthorizedError(err403)).toBe(false);
    expect((err403 as ApiError).status).toBe(403);
    expect((err403 as ApiError).message).toBe(
      'Your Member access has been deactivated by the Owner',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { fieldErrors: { name: ['Name is required'] } } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    let err400: unknown;
    try {
      await api.getSettings();
    } catch (err) {
      err400 = err;
    }
    expect(isApiError(err400)).toBe(true);
    expect(isUnauthorizedError(err400)).toBe(false);
    expect((err400 as ApiError).status).toBe(400);
    expect((err400 as ApiError).message).toBe('Name is required');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 })),
    );

    let err502: unknown;
    try {
      await api.getSettings();
    } catch (err) {
      err502 = err;
    }
    expect(isApiError(err502)).toBe(true);
    expect(isUnauthorizedError(err502)).toBe(false);
    expect((err502 as ApiError).status).toBe(502);
    expect((err502 as ApiError).message).toBe('Request failed (502)');
  });

  it('throws ApiError with status and publicUrl from downloadAdminBackup on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: 'Authentication required',
            publicUrl: 'https://budget.example.com',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    let caught: unknown;
    try {
      await api.downloadAdminBackup();
    } catch (err) {
      caught = err;
    }
    expect(isUnauthorizedError(caught)).toBe(true);
    expect((caught as ApiError).publicUrl).toBe('https://budget.example.com');
  });
});
