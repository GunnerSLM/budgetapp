import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  ImportProfileDetail,
  Settings,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { ImportModal } from './ImportModal';
import { ToastProvider } from './ToastProvider';

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-checking',
    name: 'Primary Checking',
    type: 'checking',
    openingBalanceCents: 625000,
    openingBalanceDate: '2025-03-01',
    balanceCents: 625000,
    lastTransactionDate: '2026-02-12',
    transactionCount: 12,
    isArchived: false,
    createdAt: '2025-03-01T09:00:00.000Z',
  },
];

const sampleGroups: CategoryGroupWithCategories[] = [];
const sampleProfiles: ImportProfileDetail[] = [];
const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

function renderImportModal(): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(queryKeys.accounts.list(false), sampleAccounts);
  qc.setQueryData(queryKeys.categories.list(false), sampleGroups);
  qc.setQueryData(queryKeys.importProfiles, sampleProfiles);
  qc.setQueryData(queryKeys.settings, sampleSettings);

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <ImportModal open onClose={() => {}} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ImportModal demo-only sample CSV contract', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('renders the one-click sample CSV option in demo mode', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const html = renderImportModal();

    expect(html).toContain('Import Bank Statement');
    expect(html).toMatch(/<button\b[^>]*data-demo-sample-csv[^>]*>.*Load Sample CSV.*<\/button>/);
  });

  it('omits the demo-only sample CSV option in standard builds', () => {
    vi.stubEnv('VITE_DEMO_MODE', '');
    const html = renderImportModal();

    expect(html).toContain('Import Bank Statement');
    expect(html).not.toContain('data-demo-sample-csv');
    expect(html).not.toContain('Load Sample CSV');
  });
});
