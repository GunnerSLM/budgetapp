import { eq } from 'drizzle-orm';
import {
  addMonths,
  listMonthsInclusive,
  type TrendsCategoryBreakdownItem,
  type TrendsMonthlyPoint,
  type TrendsResponse,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categories, categoryGroups } from '../db/schema.js';
import {
  loadCategoryMonthNetAmounts,
  loadUncategorizedTotalsByMonth,
} from './transactionQueries.js';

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

export function computeTrends(
  db: AppDatabase,
  memberId: string,
  months: 6 | 12,
  endMonth: string,
): TrendsResponse {
  const startMonth = addMonths(endMonth, -(months - 1));
  const monthList = listMonthsInclusive(startMonth, endMonth);

  const groups = db
    .select()
    .from(categoryGroups)
    .where(eq(categoryGroups.memberId, memberId))
    .all();
  const allCategories = db
    .select()
    .from(categories)
    .where(eq(categories.memberId, memberId))
    .all();

  const groupById = new Map(groups.map((g) => [g.id, g]));
  const categoryById = new Map(allCategories.map((c) => [c.id, c]));

  // Net transaction amounts per (categoryId, YYYY-MM)
  const netByCatMonth = loadCategoryMonthNetAmounts(db, memberId, startMonth, endMonth);

  // Uncategorized non-transfer, non-split transactions aggregated per month in SQL
  const uncatByMonth = loadUncategorizedTotalsByMonth(db, memberId, startMonth, endMonth);

  const incomeByMonth = new Map<string, number>();
  const spentByMonth = new Map<string, number>();
  const uncatExpenseByMonth = new Map<string, number>();

  for (const u of uncatByMonth) {
    if (u.incomeCents > 0) {
      incomeByMonth.set(u.month, (incomeByMonth.get(u.month) ?? 0) + u.incomeCents);
    }
    if (u.expenseCents > 0) {
      spentByMonth.set(u.month, (spentByMonth.get(u.month) ?? 0) + u.expenseCents);
      uncatExpenseByMonth.set(u.month, (uncatExpenseByMonth.get(u.month) ?? 0) + u.expenseCents);
    }
  }

  // Aggregate categorized net amounts into monthly cashflow and per-category expense series
  const expenseCatMonthMap = new Map<string, Map<string, number>>();

  for (const [key, netCents] of netByCatMonth.entries()) {
    const [catId, m] = key.split('|');
    const cat = categoryById.get(catId);
    const group = cat ? groupById.get(cat.groupId) : undefined;
    const kind = group?.kind ?? 'expense';

    if (kind === 'income') {
      incomeByMonth.set(m, (incomeByMonth.get(m) ?? 0) + netCents);
    } else {
      const spent = -netCents;
      spentByMonth.set(m, (spentByMonth.get(m) ?? 0) + spent);
      let mMap = expenseCatMonthMap.get(catId);
      if (!mMap) {
        mMap = new Map();
        expenseCatMonthMap.set(catId, mMap);
      }
      mMap.set(m, (mMap.get(m) ?? 0) + spent);
    }
  }

  const monthlyCashflow: TrendsMonthlyPoint[] = monthList.map((m) => {
    const incomeCents = incomeByMonth.get(m) ?? 0;
    const spentCents = spentByMonth.get(m) ?? 0;
    return {
      month: m,
      incomeCents,
      spentCents,
      netCents: incomeCents - spentCents,
    };
  });

  const totalIncomeCents = monthlyCashflow.reduce((acc, p) => acc + p.incomeCents, 0);
  const totalSpentCents = monthlyCashflow.reduce((acc, p) => acc + p.spentCents, 0);
  const netSavingsCents = totalIncomeCents - totalSpentCents;

  // Build category breakdown (only positive net spending categories)
  const rawBreakdown: Omit<TrendsCategoryBreakdownItem, 'sharePct'>[] = [];
  let colorIdx = 0;

  for (const [catId, mMap] of expenseCatMonthMap.entries()) {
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
    (acc, m) => acc + (uncatExpenseByMonth.get(m) ?? 0),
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
        spentCents: uncatExpenseByMonth.get(m) ?? 0,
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
