import {
  addMonths,
  listMonthsInclusive,
  yearMonthSchema,
  type TrendsAccountCashflowItem,
  type TrendsCategoryBreakdownItem,
  type TrendsMonthlyPoint,
  type TrendsResponse,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import { loadDemoMonthlyCashflow } from '../cashflow';
import type { DemoRouteHandler, DemoState } from '../types';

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

function parseTrendsMonths(raw: string | null): 6 | 12 {
  if (raw === null || raw === '' || raw === '6') return 6;
  if (raw === '12') return 12;
  throw new ApiError('Invalid months parameter. Expected 6 or 12.', 400);
}

function computeDemoTrends(
  state: DemoState,
  months: 6 | 12,
  endMonth: string,
): TrendsResponse {
  if (!yearMonthSchema.safeParse(endMonth).success) {
    throw new ApiError('Invalid endMonth format. Expected YYYY-MM.', 400);
  }

  const startMonth = addMonths(endMonth, -(months - 1));
  const monthList = listMonthsInclusive(startMonth, endMonth);
  const cashflow = loadDemoMonthlyCashflow(state, startMonth, endMonth);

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

  const groupById = new Map(state.categoryGroups.map((g) => [g.id, g]));
  const categoryById = new Map(state.categories.map((c) => [c.id, c]));

  const rawBreakdown: Omit<TrendsCategoryBreakdownItem, 'sharePct' | 'avgMonthlySpentCents'>[] = [];
  let colorIdx = 0;

  for (const series of cashflow.listPositiveCategoryExpenses(monthList)) {
    const cat = categoryById.get(series.categoryId);
    const group = cat ? groupById.get(cat.groupId) : undefined;
    rawBreakdown.push({
      categoryId: series.categoryId,
      categoryName: cat?.name ?? 'Unknown Category',
      groupName: group?.name ?? 'Other',
      color: cat?.color ?? FALLBACK_COLORS[colorIdx++ % FALLBACK_COLORS.length],
      totalSpentCents: series.totalSpentCents,
      monthlySeries: series.monthlySeries,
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
      color: UNCATEGORIZED_COLOR,
      totalSpentCents: totalUncatExpense,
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
    avgMonthlySpentCents: Math.round(item.totalSpentCents / months),
    sharePct:
      breakdownTotal > 0 ? Math.round((item.totalSpentCents / breakdownTotal) * 1000) / 10 : 0,
  }));

  const accountById = new Map(state.accounts.map((acc) => [acc.id, acc]));
  const rawCashflowByAccount: Omit<TrendsAccountCashflowItem, 'color'>[] = [];

  for (const series of cashflow.listAccountCashflowSeries(monthList)) {
    const acc = accountById.get(series.accountId);
    if (!acc) continue;
    rawCashflowByAccount.push({
      accountId: acc.id,
      accountName: acc.name,
      accountType: acc.type,
      isArchived: acc.isArchived,
      totalIncomeCents: series.totalIncomeCents,
      totalSpentCents: series.totalSpentCents,
      netSavingsCents: series.netSavingsCents,
      monthlySeries: series.monthlySeries,
    });
  }

  rawCashflowByAccount.sort((a, b) => {
    const activityDiff =
      Math.abs(b.totalIncomeCents) +
      Math.abs(b.totalSpentCents) -
      (Math.abs(a.totalIncomeCents) + Math.abs(a.totalSpentCents));
    if (activityDiff !== 0) return activityDiff;
    const nameDiff = a.accountName.localeCompare(b.accountName);
    if (nameDiff !== 0) return nameDiff;
    return a.accountId.localeCompare(b.accountId);
  });

  const cashflowByAccount: TrendsAccountCashflowItem[] = rawCashflowByAccount.map((item, idx) => ({
    ...item,
    color: FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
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
    cashflowByAccount,
  };
}

export const trendsHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/reports\/trends$/,
    handle(ctx, req) {
      const months = parseTrendsMonths(req.query.get('months'));
      const endMonth = req.query.get('endMonth') ?? ctx.store.currentMonth();
      return computeDemoTrends(ctx.store.getState(), months, endMonth);
    },
  },
];
