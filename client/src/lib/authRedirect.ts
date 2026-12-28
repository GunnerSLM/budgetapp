import type { QueryClient } from '@tanstack/react-query';
import { isApiError, isUnauthorizedError, type ApiError } from './api';

export function buildPublicAuthUrl(
  publicUrl: string | null | undefined,
  pathname: string,
  search: string,
): string | null {
  const trimmed = publicUrl?.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search;
  return `${parsed.origin}${normalizedPath}${normalizedSearch}`;
}

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && (error.status === 401 || error.status === 403)) {
    return false;
  }
  return failureCount < 3;
}

export function findUnauthorizedQueryError(queryClient: QueryClient): ApiError | null {
  let fallback: ApiError | null = null;
  for (const query of queryClient.getQueryCache().getAll()) {
    const err = query.state.error;
    if (isUnauthorizedError(err)) {
      if (err.publicUrl) {
        return err;
      }
      if (!fallback) {
        fallback = err;
      }
    }
  }
  return fallback;
}
