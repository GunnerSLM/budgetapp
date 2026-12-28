import type { QueryClient } from '@tanstack/react-query';
import { parsePublicUrl } from '@budgetapp/shared';
import { isUnauthorizedError, type ApiError } from './api';

export function buildPublicAuthUrl(
  publicUrl: string | null | undefined,
  pathname: string,
  search: string,
): string | null {
  const origin = parsePublicUrl(publicUrl);
  if (!origin) {
    return null;
  }

  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search;
  return `${origin}${normalizedPath}${normalizedSearch}`;
}

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isUnauthorizedError(error)) {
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
