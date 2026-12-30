import {
  yearMonthSchema,
  type MonthlyBudgetCategory,
  type OverviewResponse,
  type OverviewSpendingBreakdownItem,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import { loadDemoMonthlyCashflow } from '../cashflow';
import type { DemoRouteHandler, DemoState } from '../types';
import { computeDemoMonthlyBudget } from './budgets';
import { listUpcomingDemoRecurring } from './recurring';
import { listDemoTransactions } from './transactions';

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
const UNCATEGORIZED_COLOR = '#C88A2E';
const OVERVIEW_SNAPSHOT_LIMIT = 6;
const OVERVIEW_RECENT_TRANSACTIONS_LIMIT = 8;

function attentionRatio(cat: MonthlyBudgetCategory): number {
  if (cat.effectiveLimitCents > 0) {
    return cat.spentCents / cat.effectiveLimitCents;
  }
  return cat.spentCents > 0 ? 2 : 0;
}

function countUncategorizedForMonth(state: DemoState, month: string): number {
  let count = 0;
  for (const tx of state.transactions) {
    if (
      tx.date.startsWith(month) &&
      !tx.isTransfer &&
      tx.categoryId === null &&
      tx.splits.length === 0
    ) {
      count += 1;
    }
  }
  return count;
}

function computeDemoOverview(state: DemoState, month: string): OverviewResponse {
  if (!yearMonthSchema.safeParse(month).success) {
    throw new ApiError('Invalid month format. Expected YYYY-MM.', 400);
  }

  const cashflow = loadDemoMonthlyCashflow(state, month, month);
  const budget = computeDemoMonthlyBudget(state, month, { cashflow });
  const uncategorizedCount = countUncategorizedForMonth(state, month);
  const { transactions: recentTransactions } = listDemoTransactions(state, {
    month,
    limit: OVERVIEW_RECENT_TRANSACTIONS_LIMIT,
  });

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

  const groupById = new Map(state.categoryGroups.map((g) => [g.id, g]));
  const categoryById = new Map(state.categories.map((c) => [c.id, c]));
  const rawBreakdown: Omit<OverviewSpendingBreakdownItem, 'sharePct'>[] = [];
  let colorIdx = 0;

  for (const series of cashflow.listPositiveCategoryExpenses([month])) {
    const cat = categoryById.get(series.categoryId);
    const group = cat ? groupById.get(cat.groupId) : undefined;
    rawBreakdown.push({
      categoryId: series.categoryId,
      categoryName: cat?.name ?? 'Unknown Category',
      groupName: group?.name ?? 'Other',
      color: cat?.color ?? FALLBACK_COLORS[colorIdx++ % FALLBACK_COLORS.length],
      spentCents: series.totalSpentCents,
      isArchived: cat?.isArchived ?? false,
    });
  }

  const monthTotals = cashflow.getMonthTotals(month);
  if (monthTotals.uncategorizedExpenseCents > 0) {
    rawBreakdown.push({
      categoryId: null,
      categoryName: 'Uncategorized',
      groupName: 'Uncategorized',
      color: UNCATEGORIZED_COLOR,
      spentCents: monthTotals.uncategorizedExpenseCents,
      isArchived: false,
    });
  }

  rawBreakdown.sort((a, b) => b.spentCents - a.spentCents);
  const breakdownTotal = rawBreakdown.reduce((acc, item) => acc + item.spentCents, 0);
  const spendingBreakdown: OverviewSpendingBreakdownItem[] = rawBreakdown.map((item) => ({
    ...item,
    sharePct:
      breakdownTotal > 0 ? Math.round((item.spentCents / breakdownTotal) * 1000) / 10 : 0,
  }));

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
    spendingBreakdown,
    recentTransactions,
    upcomingRecurring: listUpcomingDemoRecurring(state, month),
  };
}

export const overviewHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/reports\/overview$/,
    handle(ctx, req) {
      const month = req.query.get('month') ?? ctx.store.currentMonth();
      return computeDemoOverview(ctx.store.getState(), month);
    },
  },
];
