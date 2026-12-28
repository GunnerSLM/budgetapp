import {
  addMonths,
  currentYearMonth,
  listMonthsInclusive,
  yearMonthSchema,
  type MonthlyBudgetCategory,
  type OverviewResponse,
  type TrendsCategoryBreakdownItem,
  type TrendsMonthlyPoint,
  type TrendsResponse,
} from '@budgetapp/shared';
import { categories, categoryGroups } from '../db/schema.js';
import { computeMonthlyBudget } from './budgetService.js';
import {
  countUncategorizedTransactionsForMonth,
  listTransactions,
} from './ledgerService.js';
import type { MemberWorkspace } from './memberWorkspace.js';
import { loadMonthlyCashflow } from './monthlyCashflow.js';
import { listUpcoming } from './recurringService.js';

export type ReportingErrorCode = 'VALIDATION';

export class ReportingError extends Error {
  constructor(
    public readonly code: ReportingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ReportingError';
  }
}

export function reportingErrorStatus(error: ReportingError): 400 {
  switch (error.code) {
    case 'VALIDATION':
      return 400;
  }
}

const FALLBACK_COLORS = [
  '#3D7A5A',
  '#C4513B',
  '#C88A2E',
  '#4A7C9B',
  '#8B6D9C',
  '#5C8D73',
  '#B86B52',
  '#6E7F80',
];

const OVERVIEW_SNAPSHOT_LIMIT = 6;
const OVERVIEW_RECENT_TRANSACTIONS_LIMIT = 8;

function assertValidYearMonth(value: string, label: 'month' | 'endMonth'): void {
  if (!yearMonthSchema.safeParse(value).success) {
    throw new ReportingError('VALIDATION', `Invalid ${label} format. Expected YYYY-MM.`);
  }
}

function attentionRatio(cat: MonthlyBudgetCategory): number {
  if (cat.effectiveLimitCents > 0) {
    return cat.spentCents / cat.effectiveLimitCents;
  }
  return cat.spentCents > 0 ? 2 : 0;
}

export function computeOverview(
  workspace: MemberWorkspace,
  month: string = currentYearMonth(),
): OverviewResponse {
  assertValidYearMonth(month, 'month');

  const budget = computeMonthlyBudget(workspace, month);
  const uncategorizedCount = countUncategorizedTransactionsForMonth(workspace, month);
  const { transactions: recentTransactions } = listTransactions(workspace, {
    month,
    limit: OVERVIEW_RECENT_TRANSACTIONS_LIMIT,
  });

  // Expense categories with activity or limits, prioritized by attention needed
  const budgetSnapshot = budget.groups
    .filter((g) => g.kind === 'expense')
    .flatMap((g) => g.categories)
    .filter((cat) => cat.spentCents > 0 || cat.effectiveLimitCents > 0)
    .sort((a, b) => {
      const ratioDiff = attentionRatio(b) - attentionRatio(a);
      if (ratioDiff !== 0) return ratioDiff;
      return b.spentCents - a.spentCents;
    })
    .slice(0, OVERVIEW_SNAPSHOT_LIMIT);

  return {
    month,
    summary: {
      incomeCents: budget.summary.totalIncomeCents,
      spentCents: budget.summary.totalSpentCents,
      budgetedCents: budget.summary.totalBudgetedCents,
      effectiveBudgetCents: budget.summary.totalEffectiveBudgetCents,
      remainingBudgetCents: budget.summary.totalRemainingCents,
      netCashflowCents: budget.summary.totalIncomeCents - budget.summary.totalSpentCents,
      uncategorizedCount,
    },
    budgetSnapshot,
    recentTransactions,
    upcomingRecurring: listUpcoming(workspace, month),
  };
}

export function computeTrends(
  workspace: MemberWorkspace,
  months: 6 | 12,
  endMonth: string = currentYearMonth(),
): TrendsResponse {
  if (months !== 6 && months !== 12) {
    throw new ReportingError('VALIDATION', 'Invalid months parameter. Expected 6 or 12.');
  }
  assertValidYearMonth(endMonth, 'endMonth');

  const startMonth = addMonths(endMonth, -(months - 1));
  const monthList = listMonthsInclusive(startMonth, endMonth);

  const groups = workspace.findAll(categoryGroups);
  const allCategories = workspace.findAll(categories);

  const groupById = new Map(groups.map((g) => [g.id, g]));
  const categoryById = new Map(allCategories.map((c) => [c.id, c]));

  const cashflow = loadMonthlyCashflow(workspace, startMonth, endMonth, {
    groups,
    categories: allCategories,
  });

  const monthlyCashflow: TrendsMonthlyPoint[] = monthList.map((m) => {
    const totals = cashflow.getMonthTotals(m);
    return {
      month: m,
      incomeCents: totals.incomeCents,
      spentCents: totals.spentCents,
      netCents: totals.netCents,
    };
  });

  const totalIncomeCents = monthlyCashflow.reduce((acc, p) => acc + p.incomeCents, 0);
  const totalSpentCents = monthlyCashflow.reduce((acc, p) => acc + p.spentCents, 0);
  const netSavingsCents = totalIncomeCents - totalSpentCents;

  // Build category breakdown (only positive net spending categories, including archived)
  const rawBreakdown: Omit<TrendsCategoryBreakdownItem, 'sharePct'>[] = [];
  let colorIdx = 0;

  for (const [catId, mMap] of cashflow.expenseByCategoryMonth.entries()) {
    const cat = categoryById.get(catId);
    const group = cat ? groupById.get(cat.groupId) : undefined;
    const monthlySeries = monthList.map((m) => ({
      month: m,
      spentCents: mMap.get(m) ?? 0,
    }));
    const catTotal = monthlySeries.reduce((acc, p) => acc + p.spentCents, 0);
    if (catTotal <= 0) continue;

    rawBreakdown.push({
      categoryId: catId,
      categoryName: cat?.name ?? 'Unknown Category',
      groupName: group?.name ?? 'Other',
      color: cat?.color ?? FALLBACK_COLORS[colorIdx++ % FALLBACK_COLORS.length],
      totalSpentCents: catTotal,
      avgMonthlySpentCents: Math.round(catTotal / months),
      monthlySeries,
    });
  }

  const totalUncatExpense = monthList.reduce(
    (acc, m) => acc + cashflow.getMonthTotals(m).uncategorizedExpenseCents,
    0,
  );
  if (totalUncatExpense > 0) {
    rawBreakdown.push({
      categoryId: null,
      categoryName: 'Uncategorized',
      groupName: 'Uncategorized',
      color: '#C88A2E',
      totalSpentCents: totalUncatExpense,
      avgMonthlySpentCents: Math.round(totalUncatExpense / months),
      monthlySeries: monthList.map((m) => ({
        month: m,
        spentCents: cashflow.getMonthTotals(m).uncategorizedExpenseCents,
      })),
    });
  }

  rawBreakdown.sort((a, b) => b.totalSpentCents - a.totalSpentCents);

  const breakdownTotal = rawBreakdown.reduce((acc, item) => acc + item.totalSpentCents, 0);
  const categoryBreakdown: TrendsCategoryBreakdownItem[] = rawBreakdown.map((item) => ({
    ...item,
    sharePct:
      breakdownTotal > 0 ? Math.round((item.totalSpentCents / breakdownTotal) * 1000) / 10 : 0,
  }));

  return {
    months,
    startMonth,
    endMonth,
    summary: {
      totalIncomeCents,
      totalSpentCents,
      netSavingsCents,
      avgMonthlyIncomeCents: Math.round(totalIncomeCents / months),
      avgMonthlySpentCents: Math.round(totalSpentCents / months),
      savingsRatePct:
        totalIncomeCents > 0
          ? Math.round((netSavingsCents / totalIncomeCents) * 1000) / 10
          : null,
    },
    monthlyCashflow,
    categoryBreakdown,
  };
}
