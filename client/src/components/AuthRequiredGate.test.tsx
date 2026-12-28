import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Member } from '@budgetapp/shared';
import { ApiError } from '../lib/api';
import { AuthRequiredGate } from './AuthRequiredGate';

const sampleMember: Member = {
  id: 'member-1',
  externalIdentity: 'alice@example.com',
  email: 'alice@example.com',
  displayName: 'Alice',
  role: 'owner',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function renderAuthRequiredGate(
  queryClient: QueryClient,
  initialEntry = '/transactions?month=2026-12',
): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthRequiredGate>
          <div data-testid="app-shell">Protected Household Workspace</div>
        </AuthRequiredGate>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AuthRequiredGate', () => {
  it('renders an accessible Authentication required screen with publicUrl link preserving path and query on 401', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await qc
      .fetchQuery({
        queryKey: ['me'],
        queryFn: async () => {
          throw new ApiError(
            'Authentication required (missing Remote-User header)',
            401,
            'https://budget.tailnet.ts.net',
          );
        },
      })
      .catch(() => {});

    const html = renderAuthRequiredGate(qc, '/transactions?month=2026-12');

    expect(html).not.toContain('Protected Household Workspace');
    expect(html).toMatch(/<main\b[^>]*aria-labelledby="auth-required-heading"/);
    expect(html).toMatch(/<h1\b[^>]*id="auth-required-heading"[^>]*>Authentication required<\/h1>/);
    expect(html).toContain('Authentication required (missing Remote-User header)');
    expect(html).toContain('href="https://budget.tailnet.ts.net/transactions?month=2026-12"');
  });

  it('renders reverse proxy guidance and retry button when 401 has no publicUrl', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await qc
      .fetchQuery({
        queryKey: ['me'],
        queryFn: async () => {
          throw new ApiError('Authentication required (missing Remote-User header)', 401);
        },
      })
      .catch(() => {});

    const html = renderAuthRequiredGate(qc, '/budget');

    expect(html).not.toContain('Protected Household Workspace');
    expect(html).toContain('Authentication required');
    expect(html).toContain('Household');
    expect(html).toContain('reverse proxy');
    expect(html).toContain('Tailscale Serve');
    expect(html).toContain('Authentication required (missing Remote-User header)');
    expect(html).toMatch(/<button\b[^>]*>.*Try again.*<\/button>/);
    expect(html).not.toMatch(/<a\b[^>]*href=/);
  });

  it('triggers the 401 gate when an active app query fails with 401', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['me'], sampleMember);
    await qc
      .fetchQuery({
        queryKey: ['overview', '2026-12'],
        queryFn: async () => {
          throw new ApiError(
            'Authentication required (missing Remote-User header)',
            401,
            'https://budget.example.com',
          );
        },
      })
      .catch(() => {});

    const html = renderAuthRequiredGate(qc, '/?month=2026-12');

    expect(html).not.toContain('Protected Household Workspace');
    expect(html).toContain('Authentication required');
    expect(html).toContain('href="https://budget.example.com/?month=2026-12"');
  });

  it('renders protected children normally when authenticated', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['me'], sampleMember);

    const html = renderAuthRequiredGate(qc, '/');

    expect(html).toContain('Protected Household Workspace');
    expect(html).not.toContain('Authentication required');
  });

  it('does not trigger the 401 gate for 403 deactivated Member, 400, or 500 errors', async () => {
    for (const err of [
      new ApiError('Your Member access has been deactivated by the Owner', 403),
      new ApiError('Invalid month format', 400),
      new ApiError('Internal server error', 500),
    ]) {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      await qc
        .fetchQuery({
          queryKey: ['me'],
          queryFn: async () => {
            throw err;
          },
        })
        .catch(() => {});

      const html = renderAuthRequiredGate(qc, '/');

      expect(html).toContain('Protected Household Workspace');
      expect(html).not.toContain('id="auth-required-heading"');
    }
  });
});
