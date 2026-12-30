import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  downloadFile,
  isApiError,
  isUnauthorizedError,
  request,
} from './api';

describe('HTTP transport seam', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('request', () => {
    it('executes JSON requests with default Content-Type and merges custom init', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ id: 'acc-1', name: 'Checking' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const result = await request<{ id: string; name: string }>('/api/accounts', {
        method: 'POST',
        headers: { 'X-Custom': 'yes' },
        body: JSON.stringify({ name: 'Checking' }),
      });

      expect(result).toEqual({ id: 'acc-1', name: 'Checking' });
      expect(fetchMock).toHaveBeenCalledWith('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ name: 'Checking' }),
        headers: {
          'Content-Type': 'application/json',
          'X-Custom': 'yes',
        },
      });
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
        await request('/api/me');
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

      await expect(request('/api/me')).rejects.toSatisfy((err: unknown) => {
        return (
          isUnauthorizedError(err) &&
          err.status === 401 &&
          err.message === 'Authentication required' &&
          err.publicUrl === null
        );
      });
    });

    it('parses structured 403, 400 fieldErrors/formErrors, and non-JSON 502 responses without marking as unauthorized', async () => {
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
        await request('/api/me');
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

      let err400Field: unknown;
      try {
        await request('/api/settings');
      } catch (err) {
        err400Field = err;
      }
      expect(isApiError(err400Field)).toBe(true);
      expect(isUnauthorizedError(err400Field)).toBe(false);
      expect((err400Field as ApiError).status).toBe(400);
      expect((err400Field as ApiError).message).toBe('Name is required');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({ error: { formErrors: ['Invalid range', 'Missing month'] } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
      );

      let err400Form: unknown;
      try {
        await request('/api/settings');
      } catch (err) {
        err400Form = err;
      }
      expect(isApiError(err400Form)).toBe(true);
      expect((err400Form as ApiError).status).toBe(400);
      expect((err400Form as ApiError).message).toBe('Invalid range, Missing month');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 })),
      );

      let err502: unknown;
      try {
        await request('/api/settings');
      } catch (err) {
        err502 = err;
      }
      expect(isApiError(err502)).toBe(true);
      expect(isUnauthorizedError(err502)).toBe(false);
      expect((err502 as ApiError).status).toBe(502);
      expect((err502 as ApiError).message).toBe('Request failed (502)');
    });
  });

  describe('downloadFile', () => {
    it('extracts filename from Content-Disposition header and returns blob', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Disposition': 'attachment; filename="household-2026-12-29.db"',
            },
          }),
        ),
      );

      const { blob, filename } = await downloadFile('/api/owner/backup', 'fallback.db');
      expect(filename).toBe('household-2026-12-29.db');
      expect(blob.size).toBe(4);
    });

    it('falls back to fallbackFilename when Content-Disposition has no filename', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(new Uint8Array([9, 8]), {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
        ),
      );

      const { blob, filename } = await downloadFile('/api/owner/backup', 'budget-2026-12-29.db');
      expect(filename).toBe('budget-2026-12-29.db');
      expect(blob.size).toBe(2);
    });

    it('throws ApiError with status and publicUrl on 401', async () => {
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
        await downloadFile('/api/owner/backup', 'fallback.db');
      } catch (err) {
        caught = err;
      }
      expect(isUnauthorizedError(caught)).toBe(true);
      expect((caught as ApiError).publicUrl).toBe('https://budget.example.com');
    });
  });

  describe('demo mode transport seam', () => {
    it('routes request() and downloadFile() to the in-browser demo engine without calling fetch', async () => {
      vi.stubEnv('VITE_DEMO_MODE', 'true');
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      try {
        const me = await request<{ role: string }>('/api/me');
        expect(me.role).toBe('member');
        expect(fetchMock).not.toHaveBeenCalled();

        await expect(downloadFile('/api/owner/backup', 'budget.db')).rejects.toMatchObject({
          name: 'ApiError',
          status: 403,
        });
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });
});
