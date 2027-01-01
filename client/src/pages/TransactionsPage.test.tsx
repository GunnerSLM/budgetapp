import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  ListTransactionsResponse,
  Settings,
  TransactionDetail,
} from '@budgetapp/shared';
import { ToastProvider } from '../components/ToastProvider';
import { queryKeys } from '../hooks/useApi';
import { parseTransactionFilters } from '../lib/transactionFilters';
import { TransactionsPage } from './TransactionsPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-checking',
    name: 'Checking',
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    balanceCents: 250000,
    lastTransactionDate: '2026-06-15',
    transactionCount: 5,
  },
];

const sampleCategories: CategoryGroupWithCategories[] = [];

function makeTx(overrides: Partial<TransactionDetail> = {}): TransactionDetail {
  return {
    id: 'tx-1',
    accountId: 'acc-checking',
    accountName: 'Checking',
    date: '2026-06-15',
    payee: 'Corner Market',
    notes: null,
    amountCents: -4500,
    categoryId: 'cat-groc',
    categoryName: 'Groceries',
    isTransfer: false,
    transferPeerId: null,
    transferPeerAccountId: null,
    transferPeerAccountName: null,
    recurringItemId: null,
    createdAt: '2026-06-15T12:00:00.000Z',
    updatedAt: '2026-06-15T12:00:00.000Z',
    splits: [],
    ...overrides,
  };
}

function renderTransactionsPage(
  initialEntry: string,
  page: ListTransactionsResponse,
): string {
  const url = new URL(initialEntry, 'http://localhost');
  const parsed = parseTransactionFilters(url.searchParams);
  const queryFilters = {
    month: parsed.month || undefined,
    startDate: parsed.startDate || undefined,
    endDate: parsed.endDate || undefined,
    accountId: parsed.accountId || undefined,
    categoryId: parsed.categoryId || undefined,
    search: parsed.search || undefined,
    uncategorizedOnly: parsed.uncategorizedOnly,
    transfersOnly: parsed.transfersOnly,
  };

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(true), sampleAccounts);
  qc.setQueryData(queryKeys.categories.list(false), sampleCategories);
  const infiniteData: InfiniteData<ListTransactionsResponse, number> = {
    pages: [page],
    pageParams: [0],
  };
  qc.setQueryData(queryKeys.transactions.infinite(queryFilters, 50), infiniteData);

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

describe('TransactionsPage filtered summary strip and CSV export', () => {
  it('renders server-computed Cashflow summary (Inflow, Outflow, Net) across all matching rows even when paginated', () => {
    const html = renderTransactionsPage('/transactions?month=2026-06', {
      // Only 1 row loaded (-$45.00), while server summary covers all 5 matching rows (3 non-transfer + 2 transfer legs)
      transactions: [makeTx({ amountCents: -4500 })],
      total: 5,
      summary: {
        mode: 'cashflow',
        count: 3,
        inflowCents: 250000,
        outflowCents: 16500,
        netCents: 233500,
        transferVolumeCents: 0,
      },
    });

    expect(html).toContain('aria-label="Filtered Cashflow summary"');
    expect(html).toContain('Inflow');
    expect(html).toContain('$2,500.00');
    expect(html).toContain('Outflow');
    expect(html).toContain('$165.00');
    expect(html).toContain('Net');
    expect(html).toContain('+$2,335.00');
    expect(html).toContain('Export CSV');
    expect(html).toContain('Showing 1 of 5 transactions');
  });

  it('switches to a neutral Transfers summary (count + total volume) when Transfers filter is active', () => {
    const html = renderTransactionsPage('/transactions?month=2026-06&transfers=1', {
      transactions: [
        makeTx({
          id: 'tx-xfer-1',
          payee: 'Transfer to Savings',
          amountCents: -50000,
          categoryId: null,
          categoryName: null,
          isTransfer: true,
          transferPeerId: 'tx-xfer-2',
          transferPeerAccountName: 'Savings',
        }),
      ],
      total: 2,
      summary: {
        mode: 'transfers',
        count: 2,
        inflowCents: 0,
        outflowCents: 0,
        netCents: 0,
        transferVolumeCents: 50000,
      },
    });

    expect(html).toContain('aria-label="Filtered Transfers summary"');
    expect(html).toContain('Transfer Volume');
    expect(html).toContain('$500.00');
    expect(html).toContain('2 transfer rows');
    expect(html).not.toContain('aria-label="Filtered Cashflow summary"');
  });

  it('omits the summary strip and Export CSV button when no transactions match', () => {
    const html = renderTransactionsPage('/transactions?month=2026-06', {
      transactions: [],
      total: 0,
      summary: {
        mode: 'cashflow',
        count: 0,
        inflowCents: 0,
        outflowCents: 0,
        netCents: 0,
        transferVolumeCents: 0,
      },
    });

    expect(html).not.toContain('aria-label="Filtered Cashflow summary"');
    expect(html).not.toContain('aria-label="Filtered Transfers summary"');
    expect(html).not.toContain('Export CSV');
  });
});
