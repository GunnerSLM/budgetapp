import {
  addMonths,
  currentYearMonth,
  listMonthsInclusive,
  yearMonthSchema,
  type MonthlyBudgetCategory,
  type OverviewResponse,
  type OverviewSpendingBreakdownItem,
  type TrendsAccountCashflowItem,
  type TrendsCategoryBreakdownItem,
  type TrendsIncomeByAccountItem,
  type TrendsMonthlyPoint,
  type TrendsResponse,
} from '@budgetapp/shared';
import { accounts, categories, categoryGroups } from '../db/schema.js';
import { computeMonthlyBudgetWithCashflow } from './budgetService.js';
import { listTransactions } from './ledgerService.js';
import type { MemberWorkspace } from './memberWorkspace.js';
import { loadMonthlyCashflow } from './monthlyCashflow.js';
import { listUpcoming } from './recurringService.js';

type ReportingErrorCode = 'VALIDATION';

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

function parseTrendsMonths(months: number | string): 6 | 12 {
  if (months === 6 || months === '6') return 6;
  if (months === 12 || months === '12') return 12;
  throw new ReportingError('VALIDATION', 'Invalid months parameter. Expected 6 or 12.');
}

function attentionRatio(cat: MonthlyBudgetCategory): number {
  if (cat.effectiveLimitCents > 0) {
    return cat.spentCents / cat.effectiveLimitCents;
  }
  return cat.spentCents > 0 ? 2 : 0;
}

export function computeOverview(
  workspace: MemberWorkspace,
  month?: string,
): OverviewResponse {
  const resolvedMonth = month ?? currentYearMonth();
  assertValidYearMonth(resolvedMonth, 'month');

  const {
    budget,
    cashflow,
    groups,
    categories: allCategories,
  } = computeMonthlyBudgetWithCashflow(workspace, resolvedMonth);
  const uncategorizedCount = workspace.countUncategorizedTransactionsForMonth(resolvedMonth);
  const { transactions: recentTransactions } = listTransactions(workspace, {
    month: resolvedMonth,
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

  // Full positive monthly spending breakdown (including archived categories and Uncategorized)
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const categoryById = new Map(allCategories.map((c) => [c.id, c]));
  const rawBreakdown: Omit<OverviewSpendingBreakdownItem, 'sharePct'>[] = [];
  let colorIdx = 0;

  for (const [catId, mMap] of cashflow.expenseByCategoryMonth.entries()) {
    const spentCents = mMap.get(resolvedMonth) ?? 0;
    if (spentCents <= 0) continue;

    const cat = categoryById.get(catId);
    const group = cat ? groupById.get(cat.groupId) : undefined;
    rawBreakdown.push({
      categoryId: catId,
      categoryName: cat?.name ?? 'Unknown Category',
      groupName: group?.name ?? 'Other',
      color: cat?.color ?? FALLBACK_COLORS[colorIdx++ % FALLBACK_COLORS.length],
      spentCents,
      isArchived: cat?.isArchived ?? false,
    });
  }

  const uncatExpenseCents = cashflow.getMonthTotals(resolvedMonth).uncategorizedExpenseCents;
  if (uncatExpenseCents > 0) {
    rawBreakdown.push({
      categoryId: null,
      categoryName: 'Uncategorized',
      groupName: 'Uncategorized',
      color: '#C88A2E',
      spentCents: uncatExpenseCents,
      isArchived: false,
    });
  }

  rawBreakdown.sort((a, b) => b.spentCents - a.spentCents);

  const breakdownTotal = rawBreakdown.reduce((acc, item) => acc + item.spentCents, 0);
  const spendingBreakdown: OverviewSpendingBreakdownItem[] = rawBreakdown.map((item) => ({
    ...item,
    sharePct: breakdownTotal > 0 ? Math.round((item.spentCents / breakdownTotal) * 1000) / 10 : 0,
  }));

  return {
    month: resolvedMonth,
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
    upcomingRecurring: listUpcoming(workspace, resolvedMonth),
  };
}

export function computeTrends(
  workspace: MemberWorkspace,
  months: number | string = 6,
  endMonth?: string,
): TrendsResponse {
  const resolvedMonths = parseTrendsMonths(months);
  const resolvedEndMonth = endMonth ?? currentYearMonth();
  assertValidYearMonth(resolvedEndMonth, 'endMonth');

  const startMonth = addMonths(resolvedEndMonth, -(resolvedMonths - 1));
  const monthList = listMonthsInclusive(startMonth, resolvedEndMonth);

  const groups = workspace.findAll(categoryGroups);
  const allCategories = workspace.findAll(categories);

  const groupById = new Map(groups.map((g) => [g.id, g]));
  const categoryById = new Map(allCategories.map((c) => [c.id, c]));

  const cashflow = loadMonthlyCashflow(workspace, startMonth, resolvedEndMonth, {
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
      avgMonthlySpentCents: Math.round(catTotal / resolvedMonths),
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
      avgMonthlySpentCents: Math.round(totalUncatExpense / resolvedMonths),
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

  // Build per-Account monthly cashflow & income series from the same normalized cashflow pass
  const allAccounts = workspace.findAll(accounts);
  const rawCashflowByAccount: Omit<TrendsAccountCashflowItem, 'color'>[] = [];
  const rawIncomeByAccount: Omit<TrendsIncomeByAccountItem, 'color'>[] = [];

  for (const acc of allAccounts) {
    const monthMap = cashflow.cashflowByAccountMonth.get(acc.id);
    if (!monthMap) continue;

    const monthlySeries: TrendsMonthlyPoint[] = monthList.map((m) => {
      const pt = monthMap.get(m);
      const incomeCents = pt?.incomeCents ?? 0;
      const spentCents = pt?.spentCents ?? 0;
      return {
        month: m,
        incomeCents,
        spentCents,
        netCents: incomeCents - spentCents,
      };
    });
    if (!monthlySeries.some((p) => p.incomeCents !== 0 || p.spentCents !== 0)) continue;

    const accIncomeCents = monthlySeries.reduce((accSum, p) => accSum + p.incomeCents, 0);
    const accSpentCents = monthlySeries.reduce((accSum, p) => accSum + p.spentCents, 0);
    rawCashflowByAccount.push({
      accountId: acc.id,
      accountName: acc.name,
      accountType: acc.type,
      isArchived: acc.isArchived,
      totalIncomeCents: accIncomeCents,
      totalSpentCents: accSpentCents,
      netSavingsCents: accIncomeCents - accSpentCents,
      monthlySeries,
    });

    if (monthlySeries.some((p) => p.incomeCents !== 0)) {
      rawIncomeByAccount.push({
        accountId: acc.id,
        accountName: acc.name,
        accountType: acc.type,
        isArchived: acc.isArchived,
        totalIncomeCents: accIncomeCents,
        avgMonthlyIncomeCents: Math.round(accIncomeCents / resolvedMonths),
        monthlySeries: monthlySeries.map((p) => ({
          month: p.month,
          incomeCents: p.incomeCents,
        })),
      });
    }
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

  rawIncomeByAccount.sort((a, b) => {
    const diff = b.totalIncomeCents - a.totalIncomeCents;
    if (diff !== 0) return diff;
    const nameDiff = a.accountName.localeCompare(b.accountName);
    if (nameDiff !== 0) return nameDiff;
    return a.accountId.localeCompare(b.accountId);
  });

  const incomeByAccount: TrendsIncomeByAccountItem[] = rawIncomeByAccount.map((item, idx) => ({
    ...item,
    color: FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
  }));

  return {
    months: resolvedMonths,
    startMonth,
    endMonth: resolvedEndMonth,
    summary: {
      totalIncomeCents,
      totalSpentCents,
      netSavingsCents,
      avgMonthlyIncomeCents: Math.round(totalIncomeCents / resolvedMonths),
      avgMonthlySpentCents: Math.round(totalSpentCents / resolvedMonths),
      savingsRatePct:
        totalIncomeCents > 0
          ? Math.round((netSavingsCents / totalIncomeCents) * 1000) / 10
          : null,
    },
    monthlyCashflow,
    categoryBreakdown,
    cashflowByAccount,
    incomeByAccount,
  };
}
