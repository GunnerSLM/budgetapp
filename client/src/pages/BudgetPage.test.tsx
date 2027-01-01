import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Settings } from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { ToastProvider } from '../components/ToastProvider';
import { BudgetPage } from './BudgetPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

describe('BudgetPage month switcher contract', () => {
  it('renders MonthSwitcher controls for keyboard and button month navigation', () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(queryKeys.settings, sampleSettings);
    qc.setQueryData(queryKeys.categories.list(false), []);

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/budget?month=2026-06']}>
            <BudgetPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(html).toContain('aria-label="Previous month"');
    expect(html).toContain('aria-label="Next month"');
  });
});
