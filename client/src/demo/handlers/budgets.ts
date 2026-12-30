import {
  addMonths,
  listMonthsInclusive,
  type MonthlyBudgetCategory,
  type MonthlyBudgetGroup,
  type MonthlyBudgetResponse,
} from '@budgetapp/shared';
import { loadDemoMonthlyCashflow, type DemoMonthlyCashflow } from '../cashflow';
import type { DemoRouteHandler, DemoState } from '../types';

export function computeDemoMonthlyBudget(
  state: DemoState,
  month: string,
  options?: { cashflow?: DemoMonthlyCashflow },
): MonthlyBudgetResponse {
  const groups = [...state.categoryGroups].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  const allCategories = [...state.categories].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );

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

  const overrideMap = new Map<string, number>();
  for (const o of state.monthlyBudgets) {
    if (o.month >= earliestMonth && o.month <= month) {
      overrideMap.set(`${o.categoryId}|${o.month}`, o.limitCents);
    }
  }

  const preloaded = options?.cashflow;
  const cashflow =
    preloaded && preloaded.startMonth <= earliestMonth && preloaded.endMonth >= month
      ? preloaded
      : loadDemoMonthlyCashflow(state, earliestMonth, month);
  const monthTotals = cashflow.getMonthTotals(month);

  const groupKindById = new Map(groups.map((g) => [g.id, g.kind]));
  const catsByGroup = new Map<string, MonthlyBudgetCategory[]>();

  let totalBudgetedCents = 0;
  let totalCarryoverCents = 0;
  let totalEffectiveBudgetCents = 0;

  for (const cat of allCategories) {
    if (cat.isArchived) continue;

    const kind = groupKindById.get(cat.groupId) ?? 'expense';
    const overrideKey = `${cat.id}|${month}`;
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
        const mSpent = cashflow.getCategorySpentCents(cat.id, m);
        carryoverCents = Math.max(0, carryoverCents + mLimit - mSpent);
      }
    }

    const list = catsByGroup.get(cat.groupId) ?? [];
    if (kind === 'income') {
      const receivedCents = cashflow.getCategoryIncomeCents(cat.id, month);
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
    } else {
      const spentCents = cashflow.getCategorySpentCents(cat.id, month);
      const effectiveLimitCents = limitCents + carryoverCents;
      const remainingCents = effectiveLimitCents - spentCents;

      totalBudgetedCents += limitCents;
      totalCarryoverCents += carryoverCents;
      totalEffectiveBudgetCents += effectiveLimitCents;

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
    }
    catsByGroup.set(cat.groupId, list);
  }

  const budgetGroups: MonthlyBudgetGroup[] = groups.map((g) => {
    const gCats = catsByGroup.get(g.id) ?? [];
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      sortOrder: g.sortOrder,
      categories: gCats,
      totalLimitCents: gCats.reduce((acc, c) => acc + c.limitCents, 0),
      totalCarryoverCents: gCats.reduce((acc, c) => acc + c.carryoverCents, 0),
      totalEffectiveLimitCents: gCats.reduce((acc, c) => acc + c.effectiveLimitCents, 0),
      totalSpentCents: gCats.reduce((acc, c) => acc + c.spentCents, 0),
      totalRemainingCents: gCats.reduce((acc, c) => acc + c.remainingCents, 0),
    };
  });

  return {
    month,
    summary: {
      totalIncomeCents: monthTotals.incomeCents,
      totalBudgetedCents,
      totalCarryoverCents,
      totalEffectiveBudgetCents,
      totalSpentCents: monthTotals.spentCents,
      totalRemainingCents: totalEffectiveBudgetCents - monthTotals.spentCents,
      uncategorizedExpenseCents: monthTotals.uncategorizedExpenseCents,
      uncategorizedIncomeCents: monthTotals.uncategorizedIncomeCents,
    },
    groups: budgetGroups,
  };
}

// Budget HTTP routes (GET /budgets/:month, PUT/DELETE /budgets/:month/categories/:categoryId)
// are plugged in by #59.
export const budgetHandlers: DemoRouteHandler[] = [];
