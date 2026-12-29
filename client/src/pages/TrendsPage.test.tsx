import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Settings, TrendsResponse } from '@budgetapp/shared';
import { TrendsPage } from './TrendsPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

const sampleTrends6: TrendsResponse = {
  months: 6,
  startMonth: '2026-01',
  endMonth: '2026-06',
  summary: {
    totalIncomeCents: 600000,
    totalSpentCents: 200000,
    netSavingsCents: 400000,
    avgMonthlyIncomeCents: 100000,
    avgMonthlySpentCents: 33333,
    savingsRatePct: 66.7,
  },
  monthlyCashflow: [
    { month: '2026-01', incomeCents: 100000, spentCents: 50000, netCents: 50000 },
    { month: '2026-02', incomeCents: 100000, spentCents: 50000, netCents: 50000 },
    { month: '2026-03', incomeCents: 100000, spentCents: 25000, netCents: 75000 },
    { month: '2026-04', incomeCents: 100000, spentCents: 25000, netCents: 75000 },
    { month: '2026-05', incomeCents: 100000, spentCents: 25000, netCents: 75000 },
    { month: '2026-06', incomeCents: 100000, spentCents: 25000, netCents: 75000 },
  ],
  categoryBreakdown: [
    {
      categoryId: 'cat-groceries',
      categoryName: 'Groceries',
      groupName: 'Living',
      color: '#3D7A5A',
      totalSpentCents: 200000,
      avgMonthlySpentCents: 33333,
      sharePct: 100,
      monthlySeries: [
        { month: '2026-01', spentCents: 50000 },
        { month: '2026-02', spentCents: 50000 },
        { month: '2026-03', spentCents: 25000 },
        { month: '2026-04', spentCents: 25000 },
        { month: '2026-05', spentCents: 25000 },
        { month: '2026-06', spentCents: 25000 },
      ],
    },
  ],
  cashflowByAccount: [
    {
      accountId: 'acc-checking',
      accountName: 'Checking',
      accountType: 'checking',
      isArchived: false,
      totalIncomeCents: 450000,
      totalSpentCents: 200000,
      netSavingsCents: 250000,
      monthlySeries: [
        { month: '2026-01', incomeCents: 75000, spentCents: 50000, netCents: 25000 },
        { month: '2026-02', incomeCents: 75000, spentCents: 50000, netCents: 25000 },
        { month: '2026-03', incomeCents: 75000, spentCents: 25000, netCents: 50000 },
        { month: '2026-04', incomeCents: 75000, spentCents: 25000, netCents: 50000 },
        { month: '2026-05', incomeCents: 75000, spentCents: 25000, netCents: 50000 },
        { month: '2026-06', incomeCents: 75000, spentCents: 25000, netCents: 50000 },
      ],
    },
    {
      accountId: 'acc-old',
      accountName: 'Old Savings',
      accountType: 'savings',
      isArchived: true,
      totalIncomeCents: 150000,
      totalSpentCents: 0,
      netSavingsCents: 150000,
      monthlySeries: [
        { month: '2026-01', incomeCents: 25000, spentCents: 0, netCents: 25000 },
        { month: '2026-02', incomeCents: 25000, spentCents: 0, netCents: 25000 },
        { month: '2026-03', incomeCents: 25000, spentCents: 0, netCents: 25000 },
        { month: '2026-04', incomeCents: 25000, spentCents: 0, netCents: 25000 },
        { month: '2026-05', incomeCents: 25000, spentCents: 0, netCents: 25000 },
        { month: '2026-06', incomeCents: 25000, spentCents: 0, netCents: 25000 },
      ],
    },
  ],
};

function renderTrendsPage(
  trends: TrendsResponse,
  initialEntry: string,
  months: 6 | 12 = 6,
): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['settings'], sampleSettings);
  qc.setQueryData(['trends', months, 'current'], trends);

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <TrendsPage onOpenQuickAdd={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TrendsPage per-Account Monthly Cashflow filter', () => {
  it('defaults to All Accounts when account param is absent or invalid and lists Account pills with (Archived) labels', () => {
    for (const url of ['/trends', '/trends?account=unknown-account']) {
      const html = renderTrendsPage(sampleTrends6, url, 6);

      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="true"[^>]*>All Accounts<\/button>/,
      );
      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="false"[^>]*>Checking<\/button>/,
      );
      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="false"[^>]*>Old Savings \(Archived\)<\/button>/,
      );
      expect(html).toContain('Income vs. expenses with net monthly savings');
    }
  });

  it('selects an individual Account from ?account=<id>, updates the subtitle, and shows that Account window totals', () => {
    const html = renderTrendsPage(sampleTrends6, '/trends?account=acc-checking', 6);

    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="false"[^>]*>All Accounts<\/button>/,
    );
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>Checking<\/button>/,
    );
    expect(html).toContain('Checking · Income vs. expenses with net monthly savings');
    expect(html).toContain('$4,500.00');
    expect(html).toContain('$2,000.00');
    expect(html).toContain('+$2,500.00');
  });

  it('renders archived Account label in subtitle when an archived Account is selected', () => {
    const html = renderTrendsPage(sampleTrends6, '/trends?account=acc-old', 6);

    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>Old Savings \(Archived\)<\/button>/,
    );
    expect(html).toContain(
      'Old Savings (Archived) · Income vs. expenses with net monthly savings',
    );
  });

  it('syncs per-Account cashflow selection with the 12-month window selector', () => {
    const trends12: TrendsResponse = {
      ...sampleTrends6,
      months: 12,
      startMonth: '2025-07',
      endMonth: '2026-06',
    };
    const html = renderTrendsPage(trends12, '/trends?months=12&account=acc-checking', 12);

    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>12 Months<\/button>/);
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>Checking<\/button>/,
    );
  });

  it('renders Trends charts when offsetting monthly reversals net to zero total income and spending', () => {
    const offsettingTrends: TrendsResponse = {
      ...sampleTrends6,
      summary: {
        totalIncomeCents: 0,
        totalSpentCents: 0,
        netSavingsCents: 0,
        avgMonthlyIncomeCents: 0,
        avgMonthlySpentCents: 0,
        savingsRatePct: null,
      },
      monthlyCashflow: [
        { month: '2026-01', incomeCents: 100000, spentCents: 0, netCents: 100000 },
        { month: '2026-02', incomeCents: -100000, spentCents: 0, netCents: -100000 },
        { month: '2026-03', incomeCents: 0, spentCents: 0, netCents: 0 },
        { month: '2026-04', incomeCents: 0, spentCents: 0, netCents: 0 },
        { month: '2026-05', incomeCents: 0, spentCents: 0, netCents: 0 },
        { month: '2026-06', incomeCents: 0, spentCents: 0, netCents: 0 },
      ],
      categoryBreakdown: [],
      cashflowByAccount: [
        {
          accountId: 'acc-checking',
          accountName: 'Checking',
          accountType: 'checking',
          isArchived: false,
          totalIncomeCents: 0,
          totalSpentCents: 0,
          netSavingsCents: 0,
          monthlySeries: [
            { month: '2026-01', incomeCents: 100000, spentCents: 0, netCents: 100000 },
            { month: '2026-02', incomeCents: -100000, spentCents: 0, netCents: -100000 },
            { month: '2026-03', incomeCents: 0, spentCents: 0, netCents: 0 },
            { month: '2026-04', incomeCents: 0, spentCents: 0, netCents: 0 },
            { month: '2026-05', incomeCents: 0, spentCents: 0, netCents: 0 },
            { month: '2026-06', incomeCents: 0, spentCents: 0, netCents: 0 },
          ],
        },
      ],
    };

    const html = renderTrendsPage(offsettingTrends, '/trends?account=acc-checking', 6);

    expect(html).not.toContain('No trend data yet');
    expect(html).toContain('Monthly Cashflow');
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>Checking<\/button>/);
  });
});
