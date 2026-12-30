import { ApiError } from '../lib/api';
import { dispatchDemoRequest } from './router';
import { createDemoStore, parseDemoBody } from './store';
import type { DemoRouteContext, StorageLike } from './types';

export interface DemoEngine {
  request<T>(apiPath: string, init?: RequestInit): Promise<T>;
  downloadFile(apiPath: string, fallbackFilename: string): Promise<{ blob: Blob; filename: string }>;
  reset(): void;
}

function parseApiUrl(apiPath: string): { path: string; query: URLSearchParams } {
  const normalized = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const queryIdx = normalized.indexOf('?');
  if (queryIdx === -1) {
    return { path: normalized, query: new URLSearchParams() };
  }
  return {
    path: normalized.slice(0, queryIdx),
    query: new URLSearchParams(normalized.slice(queryIdx + 1)),
  };
}

function parseRequestBody(body: BodyInit | null | undefined): unknown {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed);
    } catch {
      throw new ApiError('Invalid JSON request body', 400);
    }
  }
  return body;
}

export function createDemoEngine(options?: {
  storage?: StorageLike;
  now?: () => Date;
}): DemoEngine {
  const store = createDemoStore(options);
  const ctx: DemoRouteContext = {
    store,
    parseBody: parseDemoBody,
  };

  return {
    async request<T>(apiPath: string, init?: RequestInit): Promise<T> {
      const method = (init?.method ?? 'GET').toUpperCase();
      const { path, query } = parseApiUrl(apiPath);
      const body = parseRequestBody(init?.body);
      return dispatchDemoRequest(ctx, { method, path, query, body }) as T;
    },

    async downloadFile(
      apiPath: string,
      _fallbackFilename: string,
    ): Promise<{ blob: Blob; filename: string }> {
      const { path } = parseApiUrl(apiPath);
      if (/^\/owner(?:\/.*)?$/.test(path)) {
        throw new ApiError('Owner access is disabled in demo mode', 403);
      }
      throw new ApiError(`Download not supported in demo mode: ${path}`, 404);
    },

    reset(): void {
      store.reset();
    },
  };
}
