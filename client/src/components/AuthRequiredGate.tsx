import React, { useCallback, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { useMe } from '../hooks/useApi';
import { isUnauthorizedError, type ApiError } from '../lib/api';
import { buildPublicAuthUrl, findUnauthorizedQueryError } from '../lib/authRedirect';
import { Button, Card } from './ui';

export function AuthRequiredScreen({
  error,
  pathname,
  search,
  onRetry,
  isRetrying = false,
}: {
  error: ApiError;
  pathname: string;
  search: string;
  onRetry: () => void;
  isRetrying?: boolean;
}) {
  const targetUrl = buildPublicAuthUrl(error.publicUrl, pathname, search);

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12 text-ink">
      <main className="w-full max-w-lg" aria-labelledby="auth-required-heading">
        <Card className="p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-soft text-amber">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>

          <h1 id="auth-required-heading" className="text-xl font-semibold text-ink">
            Authentication required
          </h1>

          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {targetUrl
              ? 'This Household instance must be accessed through its configured reverse proxy so your Member session can be verified.'
              : 'This Household instance must be accessed through its configured reverse proxy (such as Tailscale Serve, Authelia, Authentik, or Cloudflare Access) so your Member session can be verified.'}
          </p>

          <div
            role="status"
            className="mt-4 rounded-xl border border-border-soft bg-surface-subtle px-3.5 py-2.5 text-left text-xs text-ink-muted"
          >
            <span className="font-medium text-ink">Details: </span>
            <span>{error.message}</span>
          </div>

          <div className="mt-6 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
            {targetUrl ? (
              <>
                <a
                  href={targetUrl}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sage px-4 py-2 text-sm font-medium text-white transition-colors hover:opacity-92 sm:w-auto"
                >
                  Open via reverse proxy
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
                <Button
                  variant="secondary"
                  onClick={onRetry}
                  disabled={isRetrying}
                  className="w-full sm:w-auto"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${isRetrying ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Try again
                </Button>
              </>
            ) : (
              <Button onClick={onRetry} disabled={isRetrying}>
                <RefreshCw
                  className={`h-4 w-4 ${isRetrying ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Try again
              </Button>
            )}
          </div>
        </Card>
      </main>
    </div>
  );
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const meQuery = useMe();

  const subscribe = useCallback(
    (onStoreChange: () => void) => queryClient.getQueryCache().subscribe(onStoreChange),
    [queryClient],
  );
  const getSnapshot = useCallback(
    () => findUnauthorizedQueryError(queryClient),
    [queryClient],
  );
  const cacheUnauthorizedError = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const unauthorizedError = isUnauthorizedError(meQuery.error)
    ? meQuery.error
    : cacheUnauthorizedError;

  const handleRetry = useCallback(() => {
    void queryClient.resetQueries();
  }, [queryClient]);

  if (unauthorizedError) {
    return (
      <AuthRequiredScreen
        error={unauthorizedError}
        pathname={location.pathname}
        search={location.search}
        onRetry={handleRetry}
        isRetrying={meQuery.isFetching}
      />
    );
  }

  const meState = queryClient.getQueryState(['me']);
  const isInitialAuthPending =
    meQuery.isPending && !meQuery.data && !meQuery.isError && meState?.status !== 'error';

  if (isInitialAuthPending) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-canvas text-ink-muted"
        role="status"
        aria-live="polite"
      >
        <span className="text-sm">Loading Household…</span>
      </div>
    );
  }

  return <>{children}</>;
}
