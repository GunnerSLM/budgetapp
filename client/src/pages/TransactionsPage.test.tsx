import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Settings } from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { ToastProvider } from '../components/ToastProvider';
import { TransactionsPage } from './TransactionsPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

function renderTransactions(initialEntry: string): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(true), []);
  qc.setQueryData(queryKeys.categories.list(false), []);

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <TransactionsPage onOpenQuickAdd={() => {}} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('TransactionsPage mobile layout parity and search contracts', () => {
  it('keeps Search visible and renders a collapsed Filters toggle with no count when only search is active', () => {
    const html = renderTransactions('/transactions?search=coffee');

    expect(html).toContain('aria-label="Search payee or notes"');
    expect(html).toMatch(
      /<button\b[^>]*aria-expanded="false"[^>]*aria-controls="[^"]+"[^>]*>.*Filters<\/span><\/button>/,
    );
    expect(html).not.toContain('Filters (');
  });

  it('shows the active secondary filter count on the Filters toggle button', () => {
    const html = renderTransactions(
      '/transactions?search=coffee&accountId=acc-1&month=2026-06&uncategorized=1',
    );

    expect(html).toContain('Filters (3)');
    expect(html).toContain('aria-expanded="false"');
  });

  it('marks the page-header Add Transaction button as desktop-only', () => {
    const html = renderTransactions('/transactions');

    expect(html).toMatch(/data-desktop-header-add=""/);
  });
});
