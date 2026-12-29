import { describe, expect, it } from 'vitest';
import type { TrendsResponse } from '@budgetapp/shared';
import {
  buildTrendsCashflowViewModel,
  formatCompactAxis,
  formatShortMonth,
  getTrendsChartLayout,
  parseTrendsUrlState,
  updateTrendsUrlParams,
} from './trendsChart';

const sampleTrends: TrendsResponse = {
  months: 6,
  startMonth: '2025-11',
  endMonth: '2026-04',
  summary: {
    totalIncomeCents: 600000,
    totalSpentCents: 250000,
    netSavingsCents: 350000,
    avgMonthlyIncomeCents: 100000,
    avgMonthlySpentCents: 41667,
    savingsRatePct: 58.3,
  },
  monthlyCashflow: [
    { month: '2025-11', incomeCents: 300000, spentCents: 150000, netCents: 150000 },
    { month: '2026-04', incomeCents: 300000, spentCents: 100000, netCents: 200000 },
  ],
  categoryBreakdown: [],
  cashflowByAccount: [
    {
      accountId: 'acc-checking',
      accountName: 'Checking',
      accountType: 'checking',
      isArchived: false,
      color: '#3D7A5A',
      totalIncomeCents: 450000,
      totalSpentCents: 100000,
      netSavingsCents: 350000,
      monthlySeries: [
        { month: '2025-11', incomeCents: 225000, spentCents: 50000, netCents: 175000 },
        { month: '2026-04', incomeCents: 225000, spentCents: 50000, netCents: 175000 },
      ],
    },
    {
      accountId: 'acc-card',
      accountName: 'Credit Card',
      accountType: 'credit_card',
      isArchived: false,
      color: '#C4513B',
      totalIncomeCents: 0,
      totalSpentCents: 150000,
      netSavingsCents: -150000,
      monthlySeries: [
        { month: '2025-11', incomeCents: 0, spentCents: 100000, netCents: -100000 },
        { month: '2026-04', incomeCents: 0, spentCents: 50000, netCents: -50000 },
      ],
    },
    {
      accountId: 'acc-old',
      accountName: 'Old Savings',
      accountType: 'savings',
      isArchived: true,
      color: '#C88A2E',
      totalIncomeCents: 150000,
      totalSpentCents: 0,
      netSavingsCents: 150000,
      monthlySeries: [
        { month: '2025-11', incomeCents: 75000, spentCents: 0, netCents: 75000 },
        { month: '2026-04', incomeCents: 75000, spentCents: 0, netCents: 75000 },
      ],
    },
  ],
};

describe('formatShortMonth & formatCompactAxis', () => {
  it('formats YYYY-MM with optional 2-digit year and falls back on malformed input', () => {
    expect(formatShortMonth('2026-03', 'en-US')).toBe('Mar');
    expect(formatShortMonth('2026-03', 'en-US', true)).toBe('Mar 26');
    expect(formatShortMonth('invalid', 'en-US')).toBe('invalid');
  });

  it('formats axis amounts using compact notation at or above 1,000', () => {
    expect(formatCompactAxis(45000, 'USD', 'en-US')).toBe('$450');
    expect(formatCompactAxis(150000, 'USD', 'en-US')).toBe('$1.5K');
    expect(formatCompactAxis(-250000, 'USD', 'en-US')).toBe('-$2.5K');
  });
});

describe('getTrendsChartLayout', () => {
  it('returns desktop cartesian geometry without dead pie fields', () => {
    const layout = getTrendsChartLayout({ isCompact: false, windowMonths: 6 });
    expect(layout).toEqual({
      yAxisWidth: 64,
      tickFontSize: 12,
      xAxisMinTickGap: 12,
      maxBarSize: 28,
      cartesianMargin: { top: 8, right: 8, left: 0, bottom: 0 },
    });
    expect('pieInnerRadius' in layout).toBe(false);
    expect('pieOuterRadius' in layout).toBe(false);
  });

  it('tightens axis widths and widens tick gap for 12-month compact charts', () => {
    const compact6 = getTrendsChartLayout({ isCompact: true, windowMonths: 6 });
    const compact12 = getTrendsChartLayout({ isCompact: true, windowMonths: 12 });
    expect(compact6.yAxisWidth).toBeLessThan(64);
    expect(compact6.tickFontSize).toBeLessThan(12);
    expect(compact12.xAxisMinTickGap).toBeGreaterThan(compact6.xAxisMinTickGap);
    expect(compact12.maxBarSize).toBeLessThan(compact6.maxBarSize);
  });
});

describe('Trends URL state codec', () => {
  it('parses windowMonths, view, and accountId with safe fallbacks', () => {
    expect(parseTrendsUrlState(new URLSearchParams())).toEqual({
      windowMonths: 6,
      view: 'cashflow',
      accountId: null,
    });

    expect(
      parseTrendsUrlState(
        new URLSearchParams('months=12&view=expenses-by-account&account=%20acc-checking%20'),
      ),
    ).toEqual({
      windowMonths: 12,
      view: 'expenses-by-account',
      accountId: 'acc-checking',
    });

    expect(
      parseTrendsUrlState(new URLSearchParams('months=99&view=bogus&account=%20%20')),
    ).toEqual({
      windowMonths: 6,
      view: 'cashflow',
      accountId: null,
    });
  });

  it('updates individual params while preserving untouched params and clearing defaults', () => {
    const s1 = updateTrendsUrlParams(new URLSearchParams(), {
      windowMonths: 12,
      view: 'net-by-account',
      accountId: 'acc-checking',
    });
    expect(s1.toString()).toBe('months=12&view=net-by-account&account=acc-checking');

    const s2 = updateTrendsUrlParams(s1, { view: 'cashflow', accountId: null });
    expect(s2.toString()).toBe('months=12');
  });
});

describe('buildTrendsCashflowViewModel', () => {
  it('builds All Accounts cashflow with multi-year labels and falls back when accountId is unknown', () => {
    const vm = buildTrendsCashflowViewModel({
      trends: sampleTrends,
      view: 'cashflow',
      accountId: 'non-existent',
      hiddenAccountIds: new Set(),
      locale: 'en-US',
    });

    expect(vm.mode).toBe('cashflow');
    if (vm.mode !== 'cashflow') return;

    expect(vm.selectedAccount).toBeNull();
    expect(vm.subtitle).toBe('Income vs. expenses with net monthly savings');
    expect(vm.accounts.map((a) => a.label)).toEqual([
      'Checking',
      'Credit Card',
      'Old Savings (Archived)',
    ]);
    expect(vm.chartData.map((p) => p.label)).toEqual(['Nov 25', 'Apr 26']);
    expect(vm.chartData[0].incomeCents).toBe(300000);
  });

  it('filters Cashflow to a selected Account and reflects archived suffix in subtitle', () => {
    const vm = buildTrendsCashflowViewModel({
      trends: sampleTrends,
      view: 'cashflow',
      accountId: 'acc-old',
      hiddenAccountIds: new Set(),
      locale: 'en-US',
    });

    expect(vm.mode).toBe('cashflow');
    if (vm.mode !== 'cashflow') return;

    expect(vm.selectedAccount?.accountId).toBe('acc-old');
    expect(vm.subtitle).toContain('Old Savings (Archived)');
    expect(vm.chartData.map((p) => p.incomeCents)).toEqual([75000, 75000]);
  });

  it('filters & sorts overlay Accounts per metric, prunes stale hidden IDs, and totals only visible Accounts', () => {
    const expensesVm = buildTrendsCashflowViewModel({
      trends: sampleTrends,
      view: 'expenses-by-account',
      accountId: null,
      hiddenAccountIds: new Set(['acc-checking', 'acc-deleted']),
      locale: 'en-US',
    });

    expect(expensesVm.mode).toBe('overlay');
    if (expensesVm.mode !== 'overlay') return;

    expect(expensesVm.metric).toBe('expenses');
    // Old Savings has $0 expenses so it is excluded; Credit Card ($1500) sorts before Checking ($1000)
    expect(expensesVm.accounts.map((a) => a.accountId)).toEqual(['acc-card', 'acc-checking']);
    // Stale 'acc-deleted' is pruned, 'acc-checking' remains hidden
    expect([...expensesVm.hiddenAccountIds]).toEqual(['acc-checking']);
    expect(expensesVm.hasHiddenAccounts).toBe(true);
    expect(expensesVm.visibleAccounts.map((a) => a.accountId)).toEqual(['acc-card']);

    // Chart data contains only visible Account series
    expect(expensesVm.chartData[0]).toEqual({
      month: '2025-11',
      label: 'Nov 25',
      'acc-card': 100000,
    });

    // Tooltip sums only visible Accounts
    const tooltip = expensesVm.getTooltipData('2025-11');
    expect(tooltip.totalCents).toBe(100000);
    expect(tooltip.rows.map((r) => r.accountId)).toEqual(['acc-card']);
  });

  it('sorts net overlay by absolute net savings and includes archived Accounts', () => {
    const netVm = buildTrendsCashflowViewModel({
      trends: sampleTrends,
      view: 'net-by-account',
      accountId: null,
      hiddenAccountIds: new Set(),
      locale: 'en-US',
    });

    expect(netVm.mode).toBe('overlay');
    if (netVm.mode !== 'overlay') return;

    // Checking (+350k), Credit Card (|-150k| = 150k, 'Credit Card' < 'Old Savings'), Old Savings (+150k)
    expect(netVm.accounts.map((a) => a.accountId)).toEqual([
      'acc-checking',
      'acc-card',
      'acc-old',
    ]);
    expect(netVm.hasHiddenAccounts).toBe(false);
    expect(netVm.getTooltipData('2026-04').totalCents).toBe(200000);
  });
});
