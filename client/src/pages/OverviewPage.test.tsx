import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  currentYearMonth,
  type AccountWithBalance,
  type OverviewResponse,
  type Settings,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { ToastProvider } from '../components/ToastProvider';
import { OverviewPage } from './OverviewPage';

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
    balanceCents: 150000,
    lastTransactionDate: '2026-06-15',
    transactionCount: 5,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

function makeOverview(month: string): OverviewResponse {
  return {
    month,
    summary: {
      incomeCents: 500000,
      spentCents: 72000,
      budgetedCents: 100000,
      effectiveBudgetCents: 105000,
      remainingBudgetCents: 33000,
      netCashflowCents: 428000,
      uncategorizedCount: 0,
    },
    budgetSnapshot: [
      {
        id: 'cat-groceries',
        groupId: 'grp-living',
        name: 'Groceries',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 60000,
        rolloverEnabled: true,
        rolloverStartMonth: '2026-01',
        sortOrder: 0,
        limitCents: 60000,
        isMonthOverride: false,
        carryoverCents: 5000,
        effectiveLimitCents: 65000,
        spentCents: 42000,
        remainingCents: 23000,
      },
      {
        id: 'cat-dining',
        groupId: 'grp-living',
        name: 'Dining Out',
        icon: null,
        color: '#C4513B',
        defaultMonthlyLimitCents: 25000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        sortOrder: 1,
        limitCents: 25000,
        isMonthOverride: false,
        carryoverCents: 0,
        effectiveLimitCents: 25000,
        spentCents: 30000,
        remainingCents: -5000,
      },
    ],
    spendingBreakdown: [],
    recentTransactions: [],
    upcomingRecurring: [],
  };
}

function renderOverviewPage(
  initialEntry = '/?month=2026-06',
  overviewMonth?: string,
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(false), overviewMonth ? sampleAccounts : []);
  if (overviewMonth) {
    qc.setQueryData(queryKeys.overview.month(overviewMonth), makeOverview(overviewMonth));
  }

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
  it('renders MonthSwitcher controls and the page-header Add Transaction button', () => {
    const html = renderOverviewPage('/?month=2026-06');

    expect(html).toContain('aria-label="Previous month"');
    expect(html).toContain('aria-label="Next month"');
    expect(html).toMatch(/<button\b[^>]*>[\s\S]*?Add Transaction<\/button>/);
  });
});

describe('OverviewPage Budget Snapshot drilldowns', () => {
  it('links each Budget Snapshot row to Transactions filtered to that category and selected month', () => {
    const html = renderOverviewPage('/?month=2026-06', '2026-06');

    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?month=2026-06&amp;categoryId=cat-groceries"[^>]*>[\s\S]*?Groceries[\s\S]*?\$420\.00[\s\S]*?<\/a>/,
    );
    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?month=2026-06&amp;categoryId=cat-dining"[^>]*>[\s\S]*?Dining Out[\s\S]*?\$50\.00 over[\s\S]*?<\/a>/,
    );
  });

  it('defaults Budget Snapshot drilldown month to the current month when ?month is missing or invalid', () => {
    const activeMonth = currentYearMonth();
    const html = renderOverviewPage('/?month=invalid', activeMonth);

    expect(html).toContain(
      `href="/transactions?month=${activeMonth}&amp;categoryId=cat-groceries"`,
    );
    expect(html).toContain(
      `href="/transactions?month=${activeMonth}&amp;categoryId=cat-dining"`,
    );
  });
});
