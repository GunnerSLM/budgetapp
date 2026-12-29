import { describe, expect, it } from 'vitest';
import type { TrendsAccountCashflowItem } from '@budgetapp/shared';
import {
  applyTrendsAccountParam,
  applyTrendsViewParam,
  buildAccountOverlayChartData,
  buildAccountOverlayTooltipData,
  buildCashflowChartData,
  formatAccountSeriesLabel,
  formatCompactAxis,
  formatShortMonth,
  getAccountsForOverlayMetric,
  getOverlayMetricFromView,
  getTrendsChartLayout,
  getVisibleOverlayAccounts,
  overlayMetricToView,
  parseTrendsAccountParam,
  parseTrendsViewParam,
  pruneHiddenAccountIds,
  resolveSelectedCashflowAccount,
  toggleHiddenAccountId,
} from './trendsChart';

describe('formatShortMonth', () => {
  it('formats YYYY-MM as short month name', () => {
    expect(formatShortMonth('2026-03', 'en-US')).toBe('Mar');
  });

  it('includes 2-digit year when includeYear is true', () => {
    expect(formatShortMonth('2026-03', 'en-US', true)).toBe('Mar 26');
  });

  it('returns the original input when yearMonth is malformed', () => {
    expect(formatShortMonth('invalid', 'en-US')).toBe('invalid');
  });
});

describe('formatCompactAxis', () => {
  it('formats amounts under 1,000 without decimals', () => {
    expect(formatCompactAxis(45000, 'USD', 'en-US')).toBe('$450');
  });

  it('formats amounts at or above 1,000 in compact notation', () => {
    expect(formatCompactAxis(150000, 'USD', 'en-US')).toBe('$1.5K');
  });

  it('formats negative amounts in compact notation', () => {
    expect(formatCompactAxis(-250000, 'USD', 'en-US')).toBe('-$2.5K');
  });
});

describe('getTrendsChartLayout', () => {
  it('preserves standard desktop geometry', () => {
    expect(getTrendsChartLayout({ isCompact: false, windowMonths: 6 })).toEqual({
      yAxisWidth: 64,
      tickFontSize: 12,
      xAxisMinTickGap: 12,
      maxBarSize: 28,
      cartesianMargin: { top: 8, right: 8, left: 0, bottom: 0 },
      pieInnerRadius: 62,
      pieOuterRadius: 94,
    });
  });

  it('tightens axis widths, font sizes, and pie radii on compact viewports', () => {
    const compact6 = getTrendsChartLayout({ isCompact: true, windowMonths: 6 });
    expect(compact6.yAxisWidth).toBeLessThan(64);
    expect(compact6.tickFontSize).toBeLessThan(12);
    expect(compact6.pieOuterRadius).toBeLessThan(94);
    expect(compact6.xAxisMinTickGap).toBeGreaterThanOrEqual(16);
  });

  it('increases tick gap and narrows bars for 12-month compact charts to prevent label overlap', () => {
    const compact6 = getTrendsChartLayout({ isCompact: true, windowMonths: 6 });
    const compact12 = getTrendsChartLayout({ isCompact: true, windowMonths: 12 });
    expect(compact12.xAxisMinTickGap).toBeGreaterThan(compact6.xAxisMinTickGap);
    expect(compact12.maxBarSize).toBeLessThan(compact6.maxBarSize);
  });
});

describe('parseTrendsViewParam, applyTrendsViewParam, and metric mapping', () => {
  it('parses all overlay views and falls back to cashflow for absent or invalid values', () => {
    expect(parseTrendsViewParam('income-by-account')).toBe('income-by-account');
    expect(parseTrendsViewParam('expenses-by-account')).toBe('expenses-by-account');
    expect(parseTrendsViewParam('net-by-account')).toBe('net-by-account');
    expect(parseTrendsViewParam('cashflow')).toBe('cashflow');
    expect(parseTrendsViewParam(null)).toBe('cashflow');
    expect(parseTrendsViewParam('invalid-view')).toBe('cashflow');
  });

  it('maps between card views and overlay metrics and persists view param while preserving months', () => {
    expect(getOverlayMetricFromView('cashflow')).toBeNull();
    expect(getOverlayMetricFromView('income-by-account')).toBe('income');
    expect(getOverlayMetricFromView('expenses-by-account')).toBe('expenses');
    expect(getOverlayMetricFromView('net-by-account')).toBe('net');
    expect(overlayMetricToView('expenses')).toBe('expenses-by-account');
    expect(overlayMetricToView('net')).toBe('net-by-account');

    const initial = new URLSearchParams('months=12');
    const expensesView = applyTrendsViewParam(initial, 'expenses-by-account');
    expect(expensesView.toString()).toBe('months=12&view=expenses-by-account');

    const backToCashflow = applyTrendsViewParam(expensesView, 'cashflow');
    expect(backToCashflow.toString()).toBe('months=12');
  });
});

describe('parseTrendsAccountParam & applyTrendsAccountParam', () => {
  it('parses non-empty account IDs and returns null for absent or blank values', () => {
    expect(parseTrendsAccountParam('acc-checking')).toBe('acc-checking');
    expect(parseTrendsAccountParam('  acc-savings  ')).toBe('acc-savings');
    expect(parseTrendsAccountParam(null)).toBeNull();
    expect(parseTrendsAccountParam('')).toBeNull();
  });

  it('sets and clears account param while preserving months', () => {
    const initial = new URLSearchParams('months=12');
    const selected = applyTrendsAccountParam(initial, 'acc-checking');
    expect(selected.toString()).toBe('months=12&account=acc-checking');

    const cleared = applyTrendsAccountParam(selected, null);
    expect(cleared.toString()).toBe('months=12');
  });
});

describe('formatAccountSeriesLabel', () => {
  it('appends (Archived) suffix only for archived Accounts', () => {
    expect(formatAccountSeriesLabel('Checking', false)).toBe('Checking');
    expect(formatAccountSeriesLabel('Old Checking', true)).toBe('Old Checking (Archived)');
  });
});

describe('Account cashflow filter & Income / Expenses / Net overlay helpers', () => {
  const sampleAccounts: TrendsAccountCashflowItem[] = [
    {
      accountId: 'acc-checking',
      accountName: 'Checking',
      accountType: 'checking',
      isArchived: false,
      color: '#3D7A5A',
      totalIncomeCents: 500000,
      totalSpentCents: 150000,
      netSavingsCents: 350000,
      monthlySeries: [
        { month: '2026-05', incomeCents: 300000, spentCents: 100000, netCents: 200000 },
        { month: '2026-06', incomeCents: 200000, spentCents: 50000, netCents: 150000 },
      ],
    },
    {
      accountId: 'acc-card',
      accountName: 'Credit Card',
      accountType: 'credit_card',
      isArchived: false,
      color: '#C4513B',
      totalIncomeCents: 0,
      totalSpentCents: 220000,
      netSavingsCents: -220000,
      monthlySeries: [
        { month: '2026-05', incomeCents: 0, spentCents: 120000, netCents: -120000 },
        { month: '2026-06', incomeCents: 0, spentCents: 100000, netCents: -100000 },
      ],
    },
    {
      accountId: 'acc-old',
      accountName: 'Old Savings',
      accountType: 'savings',
      isArchived: true,
      color: '#C88A2E',
      totalIncomeCents: 100000,
      totalSpentCents: 0,
      netSavingsCents: 100000,
      monthlySeries: [
        { month: '2026-05', incomeCents: 100000, spentCents: 0, netCents: 100000 },
        { month: '2026-06', incomeCents: 0, spentCents: 0, netCents: 0 },
      ],
    },
  ];

  it('resolves selected cashflow Account and builds formatted monthly cashflow rows', () => {
    expect(resolveSelectedCashflowAccount(sampleAccounts, 'acc-checking')?.accountName).toBe(
      'Checking',
    );
    expect(resolveSelectedCashflowAccount(sampleAccounts, 'missing')).toBeNull();
    expect(buildCashflowChartData(sampleAccounts[0].monthlySeries, 'en-US', false)).toEqual([
      { month: '2026-05', label: 'May', incomeCents: 300000, spentCents: 100000, netCents: 200000 },
      { month: '2026-06', label: 'Jun', incomeCents: 200000, spentCents: 50000, netCents: 150000 },
    ]);
  });

  it('filters and sorts Accounts per overlay metric while preserving stable Account colors', () => {
    expect(getAccountsForOverlayMetric(sampleAccounts, 'income').map((a) => a.accountId)).toEqual([
      'acc-checking',
      'acc-old',
    ]);
    expect(getAccountsForOverlayMetric(sampleAccounts, 'expenses').map((a) => a.accountId)).toEqual(
      ['acc-card', 'acc-checking'],
    );
    expect(getAccountsForOverlayMetric(sampleAccounts, 'net').map((a) => a.accountId)).toEqual([
      'acc-checking',
      'acc-card',
      'acc-old',
    ]);
    // Credit Card keeps its assigned color across expenses and net views
    expect(getAccountsForOverlayMetric(sampleAccounts, 'expenses')[0].color).toBe('#C4513B');
    expect(getAccountsForOverlayMetric(sampleAccounts, 'net')[1].color).toBe('#C4513B');
  });

  it('builds overlaid chart rows and visible-only tooltip totals for income, expenses, and net', () => {
    const expenseAccounts = getAccountsForOverlayMetric(sampleAccounts, 'expenses');
    const expenseRows = buildAccountOverlayChartData(
      [{ month: '2026-05' }, { month: '2026-06' }],
      expenseAccounts,
      'expenses',
      'en-US',
      false,
    );
    expect(expenseRows).toEqual([
      { month: '2026-05', label: 'May', 'acc-card': 120000, 'acc-checking': 100000 },
      { month: '2026-06', label: 'Jun', 'acc-card': 100000, 'acc-checking': 50000 },
    ]);

    const netTooltipAll = buildAccountOverlayTooltipData(sampleAccounts, '2026-05', 'net');
    expect(netTooltipAll.totalCents).toBe(180000); // 200000 - 120000 + 100000

    const hidden = toggleHiddenAccountId(new Set(), 'acc-checking');
    const visible = getVisibleOverlayAccounts(sampleAccounts, hidden);
    const netTooltipVisible = buildAccountOverlayTooltipData(visible, '2026-05', 'net');
    expect(netTooltipVisible).toEqual({
      rows: [
        { accountId: 'acc-card', label: 'Credit Card', color: '#C4513B', amountCents: -120000 },
        {
          accountId: 'acc-old',
          label: 'Old Savings (Archived)',
          color: '#C88A2E',
          amountCents: 100000,
        },
      ],
      totalCents: -20000,
    });
  });

  it('prunes hidden Account IDs that are not present in the updated time window', () => {
    const hiddenIn12MonthWindow = new Set(['acc-checking', 'acc-12mo-only']);
    const pruned = pruneHiddenAccountIds(hiddenIn12MonthWindow, sampleAccounts);
    expect([...pruned]).toEqual(['acc-checking']);
  });
});
