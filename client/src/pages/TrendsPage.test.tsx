import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Settings, TrendsResponse } from '@budgetapp/shared';
import { IncomeByAccountChart } from '../components/IncomeByAccountChart';
import { getTrendsChartLayout } from '../lib/trendsChart';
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

describe('TrendsPage Monthly Cashflow per-Account filter & Income by Account toggle', () => {
  it('defaults to Cashflow (All Accounts) when view/account params are absent or invalid', () => {
    for (const url of ['/trends', '/trends?view=invalid&account=unknown']) {
      const html = renderTrendsPage(sampleTrends6, url, 6);

      expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>Cashflow<\/button>/);
      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="false"[^>]*>Income by Account<\/button>/,
      );
      expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>All Accounts<\/button>/);
      expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>Checking<\/button>/);
      expect(html).toMatch(
        /<button\b[^>]*aria-pressed="false"[^>]*>Old Savings \(Archived\)<\/button>/,
      );
    }
  });

  it('filters Cashflow to an individual Account via ?account=<id> and displays Account totals', () => {
    const html = renderTrendsPage(sampleTrends6, '/trends?account=acc-checking', 6);

    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>All Accounts<\/button>/);
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>Checking<\/button>/);
    expect(html).toContain('Checking · Income vs. expenses with net monthly savings');
    expect(html).toContain('$4,500.00');
    expect(html).toContain('$2,000.00');
    expect(html).toContain('+$2,500.00');
  });

  it('renders Income by Account overlaid view with archived labels when ?view=income-by-account', () => {
    const html = renderTrendsPage(sampleTrends6, '/trends?view=income-by-account', 6);

    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>Cashflow<\/button>/);
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>Income by Account<\/button>/,
    );
    expect(html).toContain('Monthly income overlaid by Account (transfers excluded)');
    expect(html).toContain('Checking');
    expect(html).toContain('Old Savings (Archived)');
    expect(html).not.toContain('Show all');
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
      incomeByAccount: [
        {
          accountId: 'acc-checking',
          accountName: 'Checking',
          accountType: 'checking',
          isArchived: false,
          color: '#3D7A5A',
          totalIncomeCents: 0,
          avgMonthlyIncomeCents: 0,
          monthlySeries: [
            { month: '2026-01', incomeCents: 100000 },
            { month: '2026-02', incomeCents: -100000 },
            { month: '2026-03', incomeCents: 0 },
            { month: '2026-04', incomeCents: 0 },
            { month: '2026-05', incomeCents: 0 },
            { month: '2026-06', incomeCents: 0 },
          ],
        },
      ],
    };

    const html = renderTrendsPage(offsettingTrends, '/trends?view=income-by-account', 6);

    expect(html).not.toContain('No trend data yet');
    expect(html).toContain('Monthly Cashflow');
  });
});

describe('IncomeByAccountChart interactive legend states', () => {
  const desktopLayout = getTrendsChartLayout({ isCompact: false, windowMonths: 6 });

  function renderChart(hiddenAccountIds: ReadonlySet<string>): string {
    return renderToStaticMarkup(
      <IncomeByAccountChart
        accounts={sampleTrends6.incomeByAccount}
        months={sampleTrends6.monthlyCashflow}
        hiddenAccountIds={hiddenAccountIds}
        onToggleAccount={() => {}}
        onShowAll={() => {}}
        currency="USD"
        locale="en-US"
        windowMonths={6}
        spansMultipleYears={false}
        chartLayout={desktopLayout}
      />,
    );
  }

  it('marks hidden Account pills with aria-pressed="false" and reveals a Show all reset button', () => {
    const html = renderChart(new Set(['acc-checking']));

    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Checking(?:(?!<\/button>).)*<\/button>/,
    );
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Old Savings \(Archived\)(?:(?!<\/button>).)*<\/button>/,
    );
    expect(html).toMatch(/<button\b[^>]*>Show all<\/button>/);
    expect(html).toContain('#C4513B');
  });

  it('renders a clear in-chart prompt with a Show all action when all Accounts are hidden', () => {
    const html = renderChart(new Set(['acc-checking', 'acc-old']));

    expect(html).toContain('All Accounts hidden');
    expect(html.match(/<button\b[^>]*>Show all<\/button>/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
