import crypto from 'node:crypto';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  addMonths,
  currentYearMonth,
  listMonthsInclusive,
  yearMonthSchema,
  type CategoryGroupWithCategories,
  type CreateCategoryGroupInput,
  type CreateCategoryInput,
  type MonthlyBudgetCategory,
  type MonthlyBudgetGroup,
  type MonthlyBudgetResponse,
  type SetMonthlyBudgetInput,
  type UpdateCategoryGroupInput,
  type UpdateCategoryInput,
} from '@budgetapp/shared';
import { categories, categoryGroups, monthlyBudgets } from '../db/schema.js';
import { hasPatchValues } from '../lib/http.js';
import type { MemberWorkspace } from './memberWorkspace.js';

export type BudgetErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT';

export class BudgetError extends Error {
  constructor(
    public readonly code: BudgetErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BudgetError';
  }
}

export function budgetErrorStatus(error: BudgetError): 400 | 404 | 409 {
  switch (error.code) {
    case 'VALIDATION':
      return 400;
    case 'NOT_FOUND':
      return 404;
    case 'CONFLICT':
      return 409;
  }
}

export type CategoryGroupRecord = typeof categoryGroups.$inferSelect;
export type CategoryRecord = typeof categories.$inferSelect;

export interface DeleteBudgetEntityResult {
  deleted: true;
  id: string;
}

export function listCategoryGroups(
  workspace: MemberWorkspace,
  options?: { includeArchived?: boolean },
): CategoryGroupWithCategories[] {
  const includeArchived = options?.includeArchived ?? false;

  const groups = workspace.findAll(categoryGroups, {
    orderBy: [asc(categoryGroups.sortOrder), asc(categoryGroups.name)],
  });

  const cats = workspace
    .findAll(categories, {
      orderBy: [asc(categories.sortOrder), asc(categories.name)],
    })
    .filter((cat) => includeArchived || !cat.isArchived);

  const byGroup = new Map<string, typeof cats>();
  for (const cat of cats) {
    const list = byGroup.get(cat.groupId) ?? [];
    list.push(cat);
    byGroup.set(cat.groupId, list);
  }

  return groups.map((g) => ({
    ...g,
    categories: byGroup.get(g.id) ?? [],
  }));
}

export function createCategoryGroup(
  workspace: MemberWorkspace,
  input: CreateCategoryGroupInput,
): CategoryGroupWithCategories {
  const inserted = workspace.insert(categoryGroups, {
    id: crypto.randomUUID(),
    name: input.name,
    kind: input.kind,
    sortOrder: input.sortOrder ?? 0,
  });

  return { ...inserted, categories: [] };
}

export function updateCategoryGroup(
  workspace: MemberWorkspace,
  id: string,
  input: UpdateCategoryGroupInput,
): CategoryGroupRecord {
  const existing = workspace.findById(categoryGroups, id);
  if (!existing) {
    throw new BudgetError('NOT_FOUND', 'Category group not found');
  }

  if (!hasPatchValues(input)) {
    return existing;
  }

  return workspace.updateById(categoryGroups, id, input)!;
}

export function deleteCategoryGroup(
  workspace: MemberWorkspace,
  id: string,
): DeleteBudgetEntityResult {
  const existing = workspace.findById(categoryGroups, id);
  if (!existing) {
    throw new BudgetError('NOT_FOUND', 'Category group not found');
  }

  const groupCatIds = workspace
    .findAll(categories, { where: eq(categories.groupId, id) })
    .map((cat) => cat.id);

  if (workspace.hasSplitReferencingCategories(groupCatIds)) {
    throw new BudgetError(
      'CONFLICT',
      'Cannot delete category group because one or more of its categories are used by split transactions. Archive them or reassign those splits first.',
    );
  }

  workspace.deleteById(categoryGroups, id);
  return { deleted: true, id };
}

function resolveRolloverStartMonth(
  rolloverEnabled: boolean,
  requestedStartMonth: string | null | undefined,
  existingStartMonth: string | null = null,
): string | null | undefined {
  if (rolloverEnabled) {
    if (requestedStartMonth !== undefined) {
      return requestedStartMonth ?? currentYearMonth();
    }
    return existingStartMonth ?? currentYearMonth();
  }
  return requestedStartMonth;
}

export function createCategory(
  workspace: MemberWorkspace,
  input: CreateCategoryInput,
): CategoryRecord {
  const group = workspace.findById(categoryGroups, input.groupId);
  if (!group) {
    throw new BudgetError('NOT_FOUND', 'Category group not found');
  }

  const rolloverStartMonth =
    resolveRolloverStartMonth(input.rolloverEnabled, input.rolloverStartMonth) ?? null;

  return workspace.insert(categories, {
    id: crypto.randomUUID(),
    groupId: input.groupId,
    name: input.name,
    icon: input.icon ?? null,
    color: input.color ?? null,
    defaultMonthlyLimitCents: input.defaultMonthlyLimitCents,
    rolloverEnabled: input.rolloverEnabled,
    rolloverStartMonth,
    isArchived: false,
    sortOrder: input.sortOrder ?? 0,
  });
}

export function updateCategory(
  workspace: MemberWorkspace,
  id: string,
  input: UpdateCategoryInput,
): CategoryRecord {
  const existing = workspace.findById(categories, id);
  if (!existing) {
    throw new BudgetError('NOT_FOUND', 'Category not found');
  }

  if (!hasPatchValues(input)) {
    return existing;
  }

  if (input.groupId !== undefined && !workspace.findById(categoryGroups, input.groupId)) {
    throw new BudgetError('NOT_FOUND', 'Category group not found');
  }

  const patchValues: UpdateCategoryInput = { ...input };
  const effectiveRolloverEnabled = patchValues.rolloverEnabled ?? existing.rolloverEnabled;
  const resolvedStartMonth = resolveRolloverStartMonth(
    effectiveRolloverEnabled,
    patchValues.rolloverStartMonth,
    existing.rolloverStartMonth,
  );
  if (resolvedStartMonth !== undefined) {
    patchValues.rolloverStartMonth = resolvedStartMonth;
  }

  return workspace.updateById(categories, id, patchValues)!;
}

export function deleteCategory(
  workspace: MemberWorkspace,
  id: string,
): DeleteBudgetEntityResult {
  const existing = workspace.findById(categories, id);
  if (!existing) {
    throw new BudgetError('NOT_FOUND', 'Category not found');
  }

  if (workspace.hasSplitReferencingCategories([id])) {
    throw new BudgetError(
      'CONFLICT',
      'Cannot delete category because it is used by split transactions. Archive it or reassign those splits first.',
    );
  }

  workspace.deleteById(categories, id);
  return { deleted: true, id };
}

function assertValidMonth(month: string): void {
  if (!yearMonthSchema.safeParse(month).success) {
    throw new BudgetError('VALIDATION', 'Invalid month format. Expected YYYY-MM.');
  }
}

function monthlyBudgetKey(categoryId: string, month: string) {
  return and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month))!;
}

function assertValidMonthAndCategory(
  workspace: MemberWorkspace,
  month: string,
  categoryId: string,
): CategoryRecord {
  assertValidMonth(month);

  const cat = workspace.findById(categories, categoryId);
  if (!cat) {
    throw new BudgetError('NOT_FOUND', 'Category not found');
  }
  return cat;
}

export function setMonthlyBudgetOverride(
  workspace: MemberWorkspace,
  month: string,
  categoryId: string,
  input: SetMonthlyBudgetInput,
): MonthlyBudgetResponse {
  assertValidMonthAndCategory(workspace, month, categoryId);

  const { limitCents, applyToDefault } = input;
  const overrideKey = monthlyBudgetKey(categoryId, month);

  workspace.transaction((tx) => {
    if (applyToDefault) {
      tx.updateById(categories, categoryId, { defaultMonthlyLimitCents: limitCents });
      tx.deleteWhere(monthlyBudgets, overrideKey);
    } else {
      const existing = tx.findFirst(monthlyBudgets, overrideKey);

      if (existing) {
        tx.updateById(monthlyBudgets, existing.id, { limitCents });
      } else {
        tx.insert(monthlyBudgets, {
          id: crypto.randomUUID(),
          categoryId,
          month,
          limitCents,
        });
      }
    }
  });

  return computeMonthlyBudget(workspace, month);
}

export function clearMonthlyBudgetOverride(
  workspace: MemberWorkspace,
  month: string,
  categoryId: string,
): MonthlyBudgetResponse {
  assertValidMonthAndCategory(workspace, month, categoryId);

  workspace.deleteWhere(monthlyBudgets, monthlyBudgetKey(categoryId, month));

  return computeMonthlyBudget(workspace, month);
}

export function computeMonthlyBudget(
  workspace: MemberWorkspace,
  month: string,
): MonthlyBudgetResponse {
  assertValidMonth(month);

  const groups = workspace.findAll(categoryGroups, {
    orderBy: [asc(categoryGroups.sortOrder), asc(categoryGroups.name)],
  });

  const allCategories = workspace.findAll(categories, {
    orderBy: [asc(categories.sortOrder), asc(categories.name)],
  });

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
  const overrideRows = workspace.findAll(monthlyBudgets, {
    where: and(gte(monthlyBudgets.month, earliestMonth), lte(monthlyBudgets.month, month)),
  });

  const overrideMap = new Map<string, number>();
  for (const o of overrideRows) {
    overrideMap.set(`${o.categoryId}|${o.month}`, o.limitCents);
  }

  // Load net transaction amounts per (categoryId, month) in [earliestMonth, month]
  const netByCatMonth = workspace.loadCategoryMonthNetAmounts(earliestMonth, month);

  // Aggregate uncategorized non-transfer, non-split transactions for target month in SQL
  const uncatTotals = workspace.loadUncategorizedTotalsByMonth(month, month)[0];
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
