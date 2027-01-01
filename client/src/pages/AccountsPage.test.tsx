import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { AccountWithBalance, Settings } from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { AccountsPage } from './AccountsPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-checking',
    name: 'Main Checking',
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    balanceCents: 245000,
    lastTransactionDate: '2026-06-15',
    transactionCount: 12,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'acc-visa',
    name: 'Sapphire Visa',
    type: 'credit_card',
    openingBalanceCents: 0,
    openingBalanceDate: '2026-01-01',
    balanceCents: -42500,
    lastTransactionDate: '2026-06-14',
    transactionCount: 4,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

function renderAccountsPage(accounts: AccountWithBalance[]): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(false), accounts);

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/accounts']}>
        <AccountsPage onOpenTransfer={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AccountsPage cross-navigation drilldowns', () => {
  it('links each Account card to Transactions pre-filtered to that Account', () => {
    const html = renderAccountsPage(sampleAccounts);

    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?accountId=acc-checking"[^>]*>Main Checking<\/a>/,
    );
    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?accountId=acc-visa"[^>]*>Sapphire Visa<\/a>/,
    );
  });

  it('keeps Edit, Archive, and Delete buttons as sibling controls outside the drilldown link', () => {
    const html = renderAccountsPage(sampleAccounts);

    // Every <a> tag must not wrap nested <button> controls
    const anchorMatches = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    expect(anchorMatches.length).toBeGreaterThanOrEqual(2);
    for (const anchor of anchorMatches) {
      expect(anchor).not.toContain('<button');
    }

    // Action buttons remain accessible for each Account
    expect(html).toMatch(/<button\b[^>]*aria-label="Edit Main Checking"/);
    expect(html).toMatch(/<button\b[^>]*aria-label="Archive Main Checking"/);
    expect(html).toMatch(/<button\b[^>]*aria-label="Delete Main Checking"/);
    expect(html).toMatch(/<button\b[^>]*aria-label="Edit Sapphire Visa"/);
    expect(html).toMatch(/<button\b[^>]*aria-label="Archive Sapphire Visa"/);
    expect(html).toMatch(/<button\b[^>]*aria-label="Delete Sapphire Visa"/);
  });
});
