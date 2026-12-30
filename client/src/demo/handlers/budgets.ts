import {
  addMonths,
  listMonthsInclusive,
  setMonthlyBudgetSchema,
  yearMonthSchema,
  type MonthlyBudgetCategory,
  type MonthlyBudgetGroup,
  type MonthlyBudgetResponse,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import { loadDemoMonthlyCashflow, type DemoMonthlyCashflow } from '../cashflow';
import type { DemoCategoryRecord, DemoRouteHandler, DemoState } from '../types';

function assertValidMonth(month: string): void {
  if (!yearMonthSchema.safeParse(month).success) {
    throw new ApiError('Invalid month format. Expected YYYY-MM.', 400);
  }
}

function assertValidMonthAndCategory(
  state: DemoState,
  month: string,
  categoryId: string,
): DemoCategoryRecord {
  assertValidMonth(month);
  const category = state.categories.find((c) => c.id === categoryId);
  if (!category) {
    throw new ApiError('Category not found', 404);
  }
  return category;
}

function removeMonthlyOverride(state: DemoState, month: string, categoryId: string): void {
  const idx = state.monthlyBudgets.findIndex(
    (b) => b.categoryId === categoryId && b.month === month,
  );
  if (idx !== -1) {
    state.monthlyBudgets.splice(idx, 1);
  }
}

export function computeDemoMonthlyBudget(
  state: DemoState,
  month: string,
  options?: { cashflow?: DemoMonthlyCashflow },
): MonthlyBudgetResponse {
  assertValidMonth(month);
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

export const budgetHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/budgets\/([^/]+)$/,
    handle(ctx, _req, match) {
      const month = decodeURIComponent(match[1]);
      return computeDemoMonthlyBudget(ctx.store.getState(), month);
    },
  },
  {
    method: 'PUT',
    pattern: /^\/budgets\/([^/]+)\/categories\/([^/]+)$/,
    handle(ctx, req, match) {
      const input = ctx.parseBody(setMonthlyBudgetSchema, req.body);
      const month = decodeURIComponent(match[1]);
      const categoryId = decodeURIComponent(match[2]);
      const state = ctx.store.getState();
      const category = assertValidMonthAndCategory(state, month, categoryId);

      if (input.applyToDefault) {
        category.defaultMonthlyLimitCents = input.limitCents;
        removeMonthlyOverride(state, month, categoryId);
      } else {
        const existing = state.monthlyBudgets.find(
          (b) => b.categoryId === categoryId && b.month === month,
        );
        if (existing) {
          existing.limitCents = input.limitCents;
        } else {
          state.monthlyBudgets.push({
            categoryId,
            month,
            limitCents: input.limitCents,
          });
        }
      }

      ctx.store.save();
      return computeDemoMonthlyBudget(state, month);
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/budgets\/([^/]+)\/categories\/([^/]+)$/,
    handle(ctx, _req, match) {
      const month = decodeURIComponent(match[1]);
      const categoryId = decodeURIComponent(match[2]);
      const state = ctx.store.getState();
      assertValidMonthAndCategory(state, month, categoryId);

      removeMonthlyOverride(state, month, categoryId);
      ctx.store.save();
      return computeDemoMonthlyBudget(state, month);
    },
  },
];
