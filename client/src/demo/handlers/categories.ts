import {
  createCategoryGroupSchema,
  createCategorySchema,
  updateCategoryGroupSchema,
  updateCategorySchema,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type {
  DemoCategoryGroupRecord,
  DemoCategoryRecord,
  DemoRouteHandler,
  DemoState,
} from '../types';

function listCategoryGroupsWithCategories(
  state: DemoState,
  includeArchived: boolean,
): CategoryGroupWithCategories[] {
  const groups = [...state.categoryGroups].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );

  return groups.map((group) => ({
    ...group,
    categories: state.categories
      .filter((c) => c.groupId === group.id && (includeArchived || !c.isArchived))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((c) => ({ ...c })),
  }));
}

function hasTransactionsOrSplitsReferencingCategories(
  state: DemoState,
  categoryIds: ReadonlySet<string>,
): boolean {
  if (categoryIds.size === 0) return false;
  return state.transactions.some(
    (tx) =>
      (tx.categoryId !== null && categoryIds.has(tx.categoryId)) ||
      tx.splits.some((split) => categoryIds.has(split.categoryId)),
  );
}

function cascadeRemoveCategories(state: DemoState, categoryIds: ReadonlySet<string>): void {
  if (categoryIds.size === 0) return;

  state.categories = state.categories.filter((c) => !categoryIds.has(c.id));
  state.monthlyBudgets = state.monthlyBudgets.filter((mb) => !categoryIds.has(mb.categoryId));

  const removedRecurringIds = new Set(
    state.recurringItems.filter((r) => categoryIds.has(r.categoryId)).map((r) => r.id),
  );
  if (removedRecurringIds.size > 0) {
    state.recurringItems = state.recurringItems.filter((r) => !removedRecurringIds.has(r.id));
    for (const tx of state.transactions) {
      if (tx.recurringItemId && removedRecurringIds.has(tx.recurringItemId)) {
        tx.recurringItemId = null;
      }
    }
  }

  for (const rule of state.rules) {
    if (rule.assignCategoryId && categoryIds.has(rule.assignCategoryId)) {
      rule.assignCategoryId = null;
    }
  }
}

function resolveRolloverStartMonth(
  rolloverEnabled: boolean,
  requestedStartMonth: string | null | undefined,
  currentMonth: string,
  existingStartMonth: string | null = null,
): string | null | undefined {
  if (rolloverEnabled) {
    if (requestedStartMonth !== undefined) {
      return requestedStartMonth ?? currentMonth;
    }
    return existingStartMonth ?? currentMonth;
  }
  return requestedStartMonth;
}

export const categoryHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/categories$/,
    handle(ctx, req) {
      const includeArchived = req.query.get('includeArchived') === 'true';
      return listCategoryGroupsWithCategories(ctx.store.getState(), includeArchived);
    },
  },
  {
    method: 'POST',
    pattern: /^\/category-groups$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createCategoryGroupSchema, req.body);
      const state = ctx.store.getState();

      const created: DemoCategoryGroupRecord = {
        id: ctx.store.nextId('grp'),
        name: input.name,
        kind: input.kind,
        sortOrder: input.sortOrder ?? 0,
      };
      state.categoryGroups.push(created);
      ctx.store.save();

      return { ...created, categories: [] };
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/category-groups\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const input = ctx.parseBody(updateCategoryGroupSchema, req.body);
      const state = ctx.store.getState();
      const existing = state.categoryGroups.find((g) => g.id === id);
      if (!existing) {
        throw new ApiError('Category group not found', 404);
      }

      if (input.name !== undefined) existing.name = input.name;
      if (input.sortOrder !== undefined) existing.sortOrder = input.sortOrder;

      ctx.store.save();
      return { ...existing };
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/category-groups\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.categoryGroups.find((g) => g.id === id);
      if (!existing) {
        throw new ApiError('Category group not found', 404);
      }

      const groupCatIds = new Set(
        state.categories.filter((c) => c.groupId === id).map((c) => c.id),
      );
      if (hasTransactionsOrSplitsReferencingCategories(state, groupCatIds)) {
        throw new ApiError(
          'Cannot delete category group because one or more of its categories are referenced by transactions or Category Splits. Archive them or reassign those transactions first.',
          409,
        );
      }

      cascadeRemoveCategories(state, groupCatIds);
      state.categoryGroups = state.categoryGroups.filter((g) => g.id !== id);
      ctx.store.save();
      return { deleted: true as const, id };
    },
  },
  {
    method: 'POST',
    pattern: /^\/categories$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createCategorySchema, req.body);
      const state = ctx.store.getState();
      const group = state.categoryGroups.find((g) => g.id === input.groupId);
      if (!group) {
        throw new ApiError('Category group not found', 404);
      }

      const rolloverStartMonth =
        resolveRolloverStartMonth(
          input.rolloverEnabled,
          input.rolloverStartMonth,
          ctx.store.currentMonth(),
        ) ?? null;

      const created: DemoCategoryRecord = {
        id: ctx.store.nextId('cat'),
        groupId: input.groupId,
        name: input.name,
        icon: input.icon ?? null,
        color: input.color ?? null,
        defaultMonthlyLimitCents: input.defaultMonthlyLimitCents,
        rolloverEnabled: input.rolloverEnabled,
        rolloverStartMonth,
        isArchived: false,
        sortOrder: input.sortOrder ?? 0,
      };
      state.categories.push(created);
      ctx.store.save();

      return { ...created };
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/categories\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const input = ctx.parseBody(updateCategorySchema, req.body);
      const state = ctx.store.getState();
      const existing = state.categories.find((c) => c.id === id);
      if (!existing) {
        throw new ApiError('Category not found', 404);
      }

      if (
        input.groupId !== undefined &&
        !state.categoryGroups.some((g) => g.id === input.groupId)
      ) {
        throw new ApiError('Category group not found', 404);
      }

      const effectiveRolloverEnabled = input.rolloverEnabled ?? existing.rolloverEnabled;
      const resolvedStartMonth = resolveRolloverStartMonth(
        effectiveRolloverEnabled,
        input.rolloverStartMonth,
        ctx.store.currentMonth(),
        existing.rolloverStartMonth,
      );

      if (input.groupId !== undefined) existing.groupId = input.groupId;
      if (input.name !== undefined) existing.name = input.name;
      if (input.icon !== undefined) existing.icon = input.icon;
      if (input.color !== undefined) existing.color = input.color;
      if (input.defaultMonthlyLimitCents !== undefined) {
        existing.defaultMonthlyLimitCents = input.defaultMonthlyLimitCents;
      }
      if (input.rolloverEnabled !== undefined) existing.rolloverEnabled = input.rolloverEnabled;
      if (resolvedStartMonth !== undefined) existing.rolloverStartMonth = resolvedStartMonth;
      if (input.isArchived !== undefined) existing.isArchived = input.isArchived;
      if (input.sortOrder !== undefined) existing.sortOrder = input.sortOrder;

      ctx.store.save();
      return { ...existing };
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/categories\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.categories.find((c) => c.id === id);
      if (!existing) {
        throw new ApiError('Category not found', 404);
      }

      if (hasTransactionsOrSplitsReferencingCategories(state, new Set([id]))) {
        throw new ApiError(
          'Cannot delete category because it is referenced by transactions or Category Splits. Archive it or reassign those transactions first.',
          409,
        );
      }

      cascadeRemoveCategories(state, new Set([id]));
      ctx.store.save();
      return { deleted: true as const, id };
    },
  },
];
