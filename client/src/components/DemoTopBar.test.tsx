import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { AuthRequiredGate } from './AuthRequiredGate';
import { DemoTopBar } from './DemoTopBar';
import { Sidebar } from './Sidebar';
import { ToastProvider } from './ToastProvider';

describe('Demo mode UI contracts (DemoTopBar, AuthRequiredGate bypass, theme toggle)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('renders Project Demo top bar with Back to Poster, Interactive Demo badge, Reset Demo button, and GitHub link', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <DemoTopBar />
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(html).toContain('Back to Poster');
    expect(html).toContain('href="../../"');
    expect(html).toContain('Interactive Demo');
    expect(html).toMatch(/<button\b[^>]*>.*Reset Demo.*<\/button>/);
    expect(html).toContain('GitHub');
    expect(html).toContain('href="https://github.com/GunnerSLM/budgetapp"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('bypasses AuthRequiredGate in demo mode even when me query is pending or 401', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await qc
      .fetchQuery({
        queryKey: ['me'],
        queryFn: async () => {
          throw new ApiError('Authentication required', 401);
        },
      })
      .catch(() => {});

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <AuthRequiredGate>
            <div data-testid="demo-workspace">Demo Workspace Ready</div>
          </AuthRequiredGate>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(html).toContain('Demo Workspace Ready');
    expect(html).not.toContain('Authentication required');
    expect(html).not.toContain('Loading Household');
  });

  it('includes data-theme-toggle attribute on Sidebar theme toggle button', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <Sidebar onOpenQuickAdd={() => {}} isDark={false} onToggleTheme={() => {}} />
      </MemoryRouter>,
    );

    expect(html).toMatch(/<button\b[^>]*data-theme-toggle[^>]*>.*Dark mode.*<\/button>/);
  });
});
