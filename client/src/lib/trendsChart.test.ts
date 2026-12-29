import { describe, expect, it } from 'vitest';
import type { TrendsIncomeByAccountItem } from '@budgetapp/shared';
import {
  applyTrendsViewParam,
  buildIncomeByAccountChartData,
  buildIncomeByAccountTooltipData,
  formatAccountSeriesLabel,
  formatCompactAxis,
  formatShortMonth,
  getTrendsChartLayout,
  getVisibleIncomeAccounts,
  parseTrendsViewParam,
  pruneHiddenAccountIds,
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

describe('parseTrendsViewParam & applyTrendsViewParam', () => {
  it('parses income-by-account and falls back to cashflow for absent or invalid values', () => {
    expect(parseTrendsViewParam('income-by-account')).toBe('income-by-account');
    expect(parseTrendsViewParam('cashflow')).toBe('cashflow');
    expect(parseTrendsViewParam(null)).toBe('cashflow');
    expect(parseTrendsViewParam('')).toBe('cashflow');
    expect(parseTrendsViewParam('invalid-view')).toBe('cashflow');
  });

  it('persists view=income-by-account and cleans up view param on cashflow while preserving months', () => {
    const initial = new URLSearchParams('months=12');
    const incomeView = applyTrendsViewParam(initial, 'income-by-account');
    expect(incomeView.toString()).toBe('months=12&view=income-by-account');

    const backToCashflow = applyTrendsViewParam(incomeView, 'cashflow');
    expect(backToCashflow.toString()).toBe('months=12');
  });
});

describe('formatAccountSeriesLabel', () => {
  it('appends (Archived) suffix only for archived Accounts', () => {
    expect(formatAccountSeriesLabel('Checking', false)).toBe('Checking');
    expect(formatAccountSeriesLabel('Old Checking', true)).toBe('Old Checking (Archived)');
  });
});

describe('buildIncomeByAccountChartData & buildIncomeByAccountTooltipData', () => {
  const sampleAccounts: TrendsIncomeByAccountItem[] = [
    {
      accountId: 'acc-checking',
      accountName: 'Checking',
      accountType: 'checking',
      isArchived: false,
      color: '#3D7A5A',
      totalIncomeCents: 500000,
      avgMonthlyIncomeCents: 250000,
      monthlySeries: [
        { month: '2026-05', incomeCents: 300000 },
        { month: '2026-06', incomeCents: 200000 },
      ],
    },
    {
      accountId: 'acc-old',
      accountName: 'Old Savings',
      accountType: 'savings',
      isArchived: true,
      color: '#C4513B',
      totalIncomeCents: 100000,
      avgMonthlyIncomeCents: 50000,
      monthlySeries: [
        { month: '2026-05', incomeCents: 100000 },
        { month: '2026-06', incomeCents: 0 },
      ],
    },
  ];

  it('builds chart rows keyed by accountId with formatted month labels', () => {
    const rows = buildIncomeByAccountChartData(
      [{ month: '2026-05' }, { month: '2026-06' }],
      sampleAccounts,
      'en-US',
      false,
    );

    expect(rows).toEqual([
      {
        month: '2026-05',
        label: 'May',
        'acc-checking': 300000,
        'acc-old': 100000,
      },
      {
        month: '2026-06',
        label: 'Jun',
        'acc-checking': 200000,
        'acc-old': 0,
      },
    ]);
  });

  it('builds tooltip rows with (Archived) labels and sums visible Account income into totalIncomeCents', () => {
    const mayTooltip = buildIncomeByAccountTooltipData(sampleAccounts, '2026-05');
    expect(mayTooltip).toEqual({
      rows: [
        {
          accountId: 'acc-checking',
          label: 'Checking',
          color: '#3D7A5A',
          incomeCents: 300000,
        },
        {
          accountId: 'acc-old',
          label: 'Old Savings (Archived)',
          color: '#C4513B',
          incomeCents: 100000,
        },
      ],
      totalIncomeCents: 400000,
    });
  });

  it('toggles Account visibility without mutating the previous set or changing assigned palette colors', () => {
    const initialHidden = new Set<string>();
    expect(getVisibleIncomeAccounts(sampleAccounts, initialHidden).map((a) => a.accountId)).toEqual(
      ['acc-checking', 'acc-old'],
    );

    const hideChecking = toggleHiddenAccountId(initialHidden, 'acc-checking');
    expect(initialHidden.size).toBe(0);
    const visibleAfterHide = getVisibleIncomeAccounts(sampleAccounts, hideChecking);
    expect(visibleAfterHide).toHaveLength(1);
    expect(visibleAfterHide[0].accountId).toBe('acc-old');
    expect(visibleAfterHide[0].color).toBe('#C4513B');

    const restored = toggleHiddenAccountId(hideChecking, 'acc-checking');
    expect(restored.size).toBe(0);
    const visibleAfterRestore = getVisibleIncomeAccounts(sampleAccounts, restored);
    expect(visibleAfterRestore.map((a) => [a.accountId, a.color])).toEqual([
      ['acc-checking', '#3D7A5A'],
      ['acc-old', '#C4513B'],
    ]);
  });

  it('computes visible-only tooltip rows and Total when some Accounts are hidden', () => {
    const hidden = toggleHiddenAccountId(new Set(), 'acc-checking');
    const visible = getVisibleIncomeAccounts(sampleAccounts, hidden);
    const mayTooltip = buildIncomeByAccountTooltipData(visible, '2026-05');

    expect(mayTooltip).toEqual({
      rows: [
        {
          accountId: 'acc-old',
          label: 'Old Savings (Archived)',
          color: '#C4513B',
          incomeCents: 100000,
        },
      ],
      totalIncomeCents: 100000,
    });
  });

  it('prunes hidden Account IDs that are not present in the updated time window', () => {
    const hiddenIn12MonthWindow = new Set(['acc-checking', 'acc-12mo-only']);
    const prunedFor6MonthWindow = pruneHiddenAccountIds(hiddenIn12MonthWindow, sampleAccounts);

    expect([...prunedFor6MonthWindow]).toEqual(['acc-checking']);
    expect(hiddenIn12MonthWindow.has('acc-12mo-only')).toBe(true);
  });
});
