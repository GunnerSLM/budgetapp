import { describe, expect, it } from 'vitest';
import type { MonthlyBudgetGroup } from '@budgetapp/shared';
import {
  OTHER_SLICE_KEY,
  buildBudgetAllocationItems,
  buildDonutRingSlices,
  buildTransactionsDrilldownHref,
  getNetRefundReconciliationDiffCents,
  type DonutBreakdownItem,
} from './donutChart';

function makeItem(index: number, amountCents: number): DonutBreakdownItem {
  return {
    key: `cat-${index}`,
    label: `Category ${index}`,
    color: '#4E8565',
    amountCents,
    sharePct: 0,
  };
}

describe('donutChart helpers', () => {
  it('keeps all slices when item count is at or below the max ring slice limit (7)', () => {
    const items = [
      makeItem(1, 7000),
      makeItem(2, 6000),
      makeItem(3, 5000),
      makeItem(4, 4000),
      makeItem(5, 3000),
      makeItem(6, 2000),
      makeItem(7, 1000),
    ];

    const slices = buildDonutRingSlices(items);
    expect(slices).toHaveLength(7);
    expect(slices.every((s) => !s.isOther)).toBe(true);
    expect(slices[0].key).toBe('cat-1');
    expect(slices[0].memberKeys).toEqual(['cat-1']);
    expect(slices[0].sharePct).toBe(25);
  });

  it('groups items past top 7 into an Other slice with tail memberKeys and accurate sharePct', () => {
    const items = [
      makeItem(1, 2000),
      makeItem(2, 1800),
      makeItem(3, 1600),
      makeItem(4, 1400),
      makeItem(5, 1000),
      makeItem(6, 800),
      makeItem(7, 600),
      makeItem(8, 500),
      makeItem(9, 300),
    ];
    // Total = 10000; tail = 500 + 300 = 800 (8.0%)

    const slices = buildDonutRingSlices(items);
    expect(slices).toHaveLength(8);
    expect(slices.slice(0, 7).every((s) => !s.isOther)).toBe(true);

    const other = slices[7];
    expect(other.key).toBe(OTHER_SLICE_KEY);
    expect(other.label).toBe('Other');
    expect(other.isOther).toBe(true);
    expect(other.amountCents).toBe(800);
    expect(other.sharePct).toBe(8);
    expect(other.memberKeys).toEqual(['cat-8', 'cat-9']);
  });

  it('builds /transactions drill-down URLs for single month, date range, category, and uncategorized', () => {
    expect(
      buildTransactionsDrilldownHref({ categoryId: 'cat-food', month: '2026-06' }),
    ).toBe('/transactions?month=2026-06&categoryId=cat-food');

    expect(
      buildTransactionsDrilldownHref({ categoryId: null, month: '2026-06' }),
    ).toBe('/transactions?month=2026-06&uncategorized=1');

    // Handles leap year February end date cleanly
    expect(
      buildTransactionsDrilldownHref({
        categoryId: 'cat-food',
        startMonth: '2023-09',
        endMonth: '2024-02',
      }),
    ).toBe('/transactions?startDate=2023-09-01&endDate=2024-02-29&categoryId=cat-food');

    expect(
      buildTransactionsDrilldownHref({
        categoryId: null,
        startMonth: '2026-01',
        endMonth: '2026-06',
      }),
    ).toBe('/transactions?startDate=2026-01-01&endDate=2026-06-30&uncategorized=1');
  });

  it('maps Budget Effective Budget expense categories, omitting income groups and zero-budget categories', () => {
    const groups: MonthlyBudgetGroup[] = [
      {
        id: 'grp-inc',
        name: 'Income',
        kind: 'income',
        sortOrder: 0,
        totalLimitCents: 500000,
        totalCarryoverCents: 0,
        totalEffectiveLimitCents: 500000,
        totalSpentCents: 500000,
        totalRemainingCents: 0,
        categories: [
          {
            id: 'cat-sal',
            groupId: 'grp-inc',
            name: 'Salary',
            icon: null,
            color: '#3D7A5A',
            defaultMonthlyLimitCents: 500000,
            rolloverEnabled: false,
            rolloverStartMonth: null,
            sortOrder: 0,
            limitCents: 500000,
            isMonthOverride: false,
            carryoverCents: 0,
            effectiveLimitCents: 500000,
            spentCents: 500000,
            remainingCents: 0,
          },
        ],
      },
      {
        id: 'grp-exp',
        name: 'Living',
        kind: 'expense',
        sortOrder: 1,
        totalLimitCents: 60000,
        totalCarryoverCents: 15000,
        totalEffectiveLimitCents: 75000,
        totalSpentCents: 40000,
        totalRemainingCents: 35000,
        categories: [
          {
            id: 'cat-zero',
            groupId: 'grp-exp',
            name: 'Unbudgeted',
            icon: null,
            color: '#7B746B',
            defaultMonthlyLimitCents: 0,
            rolloverEnabled: false,
            rolloverStartMonth: null,
            sortOrder: 0,
            limitCents: 0,
            isMonthOverride: false,
            carryoverCents: 0,
            effectiveLimitCents: 0,
            spentCents: 5000,
            remainingCents: -5000,
          },
          {
            id: 'cat-groc',
            groupId: 'grp-exp',
            name: 'Groceries',
            icon: null,
            color: '#4E8565',
            defaultMonthlyLimitCents: 40000,
            rolloverEnabled: true,
            rolloverStartMonth: '2026-01',
            sortOrder: 1,
            limitCents: 40000,
            isMonthOverride: false,
            carryoverCents: 15000,
            effectiveLimitCents: 55000,
            spentCents: 25000,
            remainingCents: 30000,
          },
          {
            id: 'cat-din',
            groupId: 'grp-exp',
            name: 'Dining',
            icon: null,
            color: null,
            defaultMonthlyLimitCents: 20000,
            rolloverEnabled: false,
            rolloverStartMonth: null,
            sortOrder: 2,
            limitCents: 20000,
            isMonthOverride: false,
            carryoverCents: 0,
            effectiveLimitCents: 20000,
            spentCents: 10000,
            remainingCents: 10000,
          },
        ],
      },
    ];

    const items = buildBudgetAllocationItems(groups, '2026-06');
    expect(items).toEqual([
      {
        key: 'cat-groc',
        label: 'Groceries',
        sublabel: 'Living',
        color: '#4E8565',
        amountCents: 55000,
        sharePct: 73.3,
        drilldownHref: '/transactions?month=2026-06&categoryId=cat-groc',
      },
      {
        key: 'cat-din',
        label: 'Dining',
        sublabel: 'Living',
        color: '#3D7A5A',
        amountCents: 20000,
        sharePct: 26.7,
        drilldownHref: '/transactions?month=2026-06&categoryId=cat-din',
      },
    ]);
  });

  it('detects net-refund reconciliation differences only when positive breakdown exceeds net spent', () => {
    expect(getNetRefundReconciliationDiffCents(30000, 26000)).toBe(4000);
    expect(getNetRefundReconciliationDiffCents(30000, 30000)).toBe(0);
    expect(getNetRefundReconciliationDiffCents(20000, 25000)).toBe(0);
  });
});
