import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  addMonths,
  listMonthsInclusive,
  type MonthlyBudgetCategory,
  type MonthlyBudgetGroup,
  type MonthlyBudgetResponse,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categories, categoryGroups, monthlyBudgets } from '../db/schema.js';
import {
  loadCategoryMonthNetAmounts,
  loadUncategorizedTotalsByMonth,
} from './transactionQueries.js';

export function computeMonthlyBudget(
  db: AppDatabase,
  memberId: string,
  month: string,
): MonthlyBudgetResponse {
  const groups = db
    .select()
    .from(categoryGroups)
    .where(eq(categoryGroups.memberId, memberId))
    .orderBy(asc(categoryGroups.sortOrder), asc(categoryGroups.name))
    .all();

  const allCategories = db
    .select()
    .from(categories)
    .where(eq(categories.memberId, memberId))
    .orderBy(asc(categories.sortOrder), asc(categories.name))
    .all();

  // Determine earliest month needed for rollover carryover calculations
  let earliestMonth = month;
  for (const cat of allCategories) {
    if (
      !cat.isArchived &&
      cat.rolloverEnabled &&
      cat.rolloverStartMonth &&
      cat.rolloverStartMonth < earliestMonth
    ) {
      earliestMonth = cat.rolloverStartMonth;
    }
  }

  // Load overrides in [earliestMonth, month]
  const overrideRows = db
    .select()
    .from(monthlyBudgets)
    .where(
      and(
        eq(monthlyBudgets.memberId, memberId),
        gte(monthlyBudgets.month, earliestMonth),
        lte(monthlyBudgets.month, month),
      ),
    )
    .all();

  const overrideMap = new Map<string, number>();
  for (const o of overrideRows) {
    overrideMap.set(`${o.categoryId}|${o.month}`, o.limitCents);
  }

  // Load net transaction amounts per (categoryId, month) in [earliestMonth, month]
  const netByCatMonth = loadCategoryMonthNetAmounts(db, memberId, earliestMonth, month);

  // Aggregate uncategorized non-transfer, non-split transactions for target month in SQL
  const uncatTotals = loadUncategorizedTotalsByMonth(db, memberId, month, month)[0];
  const uncategorizedExpenseCents = uncatTotals?.expenseCents ?? 0;
  const uncategorizedIncomeCents = uncatTotals?.incomeCents ?? 0;

  const groupKindById = new Map(groups.map((g) => [g.id, g.kind]));
  const catsByGroup = new Map<string, MonthlyBudgetCategory[]>();

  let totalIncomeCents = uncategorizedIncomeCents;
  let totalBudgetedCents = 0;
  let totalCarryoverCents = 0;
  let totalEffectiveBudgetCents = 0;
  let totalSpentCents = uncategorizedExpenseCents;

  for (const cat of allCategories) {
    const kind = groupKindById.get(cat.groupId) ?? 'expense';
    const overrideKey = `${cat.id}|${month}`;
    const netThisMonth = netByCatMonth.get(overrideKey) ?? 0;

    // Archived categories still count toward historical income/spent totals so Overview & Trends agree,
    // without adding their default limits to active budget rows.
    if (cat.isArchived) {
      if (kind === 'income') {
        totalIncomeCents += netThisMonth;
      } else {
        totalSpentCents += -netThisMonth;
      }
      continue;
    }

    const hasOverride = overrideMap.has(overrideKey);
    const limitCents = hasOverride ? overrideMap.get(overrideKey)! : cat.defaultMonthlyLimitCents;

    let carryoverCents = 0;
    if (
      kind === 'expense' &&
      cat.rolloverEnabled &&
      cat.rolloverStartMonth &&
      cat.rolloverStartMonth < month
    ) {
      const priorEnd = addMonths(month, -1);
      const priorMonths = listMonthsInclusive(cat.rolloverStartMonth, priorEnd);
      for (const m of priorMonths) {
        const mKey = `${cat.id}|${m}`;
        const mLimit = overrideMap.has(mKey)
          ? overrideMap.get(mKey)!
          : cat.defaultMonthlyLimitCents;
        const mNet = netByCatMonth.get(mKey) ?? 0;
        const mSpent = -mNet; // positive for expenses
        const mAvailable = carryoverCents + mLimit - mSpent;
        carryoverCents = Math.max(0, mAvailable);
      }
    }

    if (kind === 'income') {
      const receivedCents = netThisMonth; // positive for income
      totalIncomeCents += receivedCents;

      const list = catsByGroup.get(cat.groupId) ?? [];
      list.push({
        id: cat.id,
        groupId: cat.groupId,
        name: cat.name,
        icon: cat.icon,
        color: cat.color,
        defaultMonthlyLimitCents: cat.defaultMonthlyLimitCents,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        sortOrder: cat.sortOrder,
        limitCents,
        isMonthOverride: hasOverride,
        carryoverCents: 0,
        effectiveLimitCents: limitCents,
        spentCents: receivedCents,
        remainingCents: receivedCents - limitCents,
      });
      catsByGroup.set(cat.groupId, list);
    } else {
      const spentCents = -netThisMonth; // positive for expenses, reduced by refunds
      const effectiveLimitCents = limitCents + carryoverCents;
      const remainingCents = effectiveLimitCents - spentCents;

      totalBudgetedCents += limitCents;
      totalCarryoverCents += carryoverCents;
      totalEffectiveBudgetCents += effectiveLimitCents;
      totalSpentCents += spentCents;

      const list = catsByGroup.get(cat.groupId) ?? [];
      list.push({
        id: cat.id,
        groupId: cat.groupId,
        name: cat.name,
        icon: cat.icon,
        color: cat.color,
        defaultMonthlyLimitCents: cat.defaultMonthlyLimitCents,
        rolloverEnabled: cat.rolloverEnabled,
        rolloverStartMonth: cat.rolloverStartMonth,
        sortOrder: cat.sortOrder,
        limitCents,
        isMonthOverride: hasOverride,
        carryoverCents,
        effectiveLimitCents,
        spentCents,
        remainingCents,
      });
      catsByGroup.set(cat.groupId, list);
    }
  }

  const budgetGroups: MonthlyBudgetGroup[] = groups.map((g) => {
    const gCats = catsByGroup.get(g.id) ?? [];
    const gLimit = gCats.reduce((acc, c) => acc + c.limitCents, 0);
    const gCarry = gCats.reduce((acc, c) => acc + c.carryoverCents, 0);
    const gEffective = gCats.reduce((acc, c) => acc + c.effectiveLimitCents, 0);
    const gSpent = gCats.reduce((acc, c) => acc + c.spentCents, 0);
    const gRemaining = gCats.reduce((acc, c) => acc + c.remainingCents, 0);

    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      sortOrder: g.sortOrder,
      categories: gCats,
      totalLimitCents: gLimit,
      totalCarryoverCents: gCarry,
      totalEffectiveLimitCents: gEffective,
      totalSpentCents: gSpent,
      totalRemainingCents: gRemaining,
    };
  });

  return {
    month,
    summary: {
      totalIncomeCents,
      totalBudgetedCents,
      totalCarryoverCents,
      totalEffectiveBudgetCents,
      totalSpentCents,
      totalRemainingCents: totalEffectiveBudgetCents - totalSpentCents,
      uncategorizedExpenseCents,
      uncategorizedIncomeCents,
    },
    groups: budgetGroups,
  };
}
