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
  incomeByAccount: [
    {
      accountId: 'acc-checking',
      accountName: 'Checking',
      accountType: 'checking',
      isArchived: false,
      color: '#3D7A5A',
      totalIncomeCents: 450000,
      avgMonthlyIncomeCents: 75000,
      monthlySeries: [
        { month: '2026-01', incomeCents: 75000 },
        { month: '2026-02', incomeCents: 75000 },
        { month: '2026-03', incomeCents: 75000 },
        { month: '2026-04', incomeCents: 75000 },
        { month: '2026-05', incomeCents: 75000 },
        { month: '2026-06', incomeCents: 75000 },
      ],
    },
    {
      accountId: 'acc-old',
      accountName: 'Old Savings',
      accountType: 'savings',
      isArchived: true,
      color: '#C4513B',
      totalIncomeCents: 150000,
      avgMonthlyIncomeCents: 25000,
      monthlySeries: [
        { month: '2026-01', incomeCents: 25000 },
        { month: '2026-02', incomeCents: 25000 },
        { month: '2026-03', incomeCents: 25000 },
        { month: '2026-04', incomeCents: 25000 },
        { month: '2026-05', incomeCents: 25000 },
        { month: '2026-06', incomeCents: 25000 },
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

describe('TrendsPage Cashflow / Income by Account view toggle', () => {
  it('defaults to Cashflow view when view param is absent or invalid', () => {
    for (const url of ['/trends', '/trends?view=invalid']) {
      const html = renderTrendsPage(sampleTrends6, url, 6);

      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="true"[^>]*>Cashflow<\/button>/,
      );
      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="false"[^>]*>Income by Account<\/button>/,
      );
      expect(html).toContain('Income vs. expenses with net monthly savings');
      expect(html).not.toContain('Old Savings (Archived)');
    }
  });

  it('renders Income by Account view with archived Account labels and updated subtitle when ?view=income-by-account', () => {
    const html = renderTrendsPage(sampleTrends6, '/trends?view=income-by-account', 6);

    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="false"[^>]*>Cashflow<\/button>/,
    );
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>Income by Account<\/button>/,
    );
    expect(html).not.toContain('Income vs. expenses with net monthly savings');
    expect(html).toContain('Checking');
    expect(html).toContain('Old Savings (Archived)');
  });

  it('syncs Income by Account view with the 12-month window selector', () => {
    const trends12: TrendsResponse = {
      ...sampleTrends6,
      months: 12,
      startMonth: '2025-07',
      endMonth: '2026-06',
    };
    const html = renderTrendsPage(trends12, '/trends?months=12&view=income-by-account', 12);

    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>12 Months<\/button>/);
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>Income by Account<\/button>/,
    );
  });

  it('renders an in-card empty state in Income by Account view when expenses exist but no income was recorded', () => {
    const expensesOnlyTrends: TrendsResponse = {
      ...sampleTrends6,
      summary: {
        totalIncomeCents: 0,
        totalSpentCents: 200000,
        netSavingsCents: -200000,
        avgMonthlyIncomeCents: 0,
        avgMonthlySpentCents: 33333,
        savingsRatePct: null,
      },
      monthlyCashflow: sampleTrends6.monthlyCashflow.map((p) => ({
        ...p,
        incomeCents: 0,
        netCents: -p.spentCents,
      })),
      incomeByAccount: [],
    };

    const html = renderTrendsPage(expensesOnlyTrends, '/trends?view=income-by-account', 6);

    expect(html).not.toContain('No trend data yet');
    expect(html).toContain('No income recorded');
    expect(html).toContain('6-month window');
  });
});
