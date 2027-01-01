import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Settings } from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { ToastProvider } from '../components/ToastProvider';
import { OverviewPage } from './OverviewPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

function renderOverview(initialEntry = '/?month=2026-06'): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(false), []);

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <OverviewPage onOpenQuickAdd={() => {}} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('OverviewPage header and month switcher contracts', () => {
  it('renders MonthSwitcher controls and marks the page-header Add Transaction button as desktop-only', () => {
    const html = renderOverview('/?month=2026-06');

    expect(html).toContain('aria-label="Previous month"');
    expect(html).toContain('aria-label="Next month"');
    expect(html).toMatch(/data-desktop-header-add=""/);
  });
});
