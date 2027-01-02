import {
  createRuleSchema,
  matchRuleCandidates,
  sortRules,
  updateRuleSchema,
  validateSafeRegex,
  type CategorizationRuleDetail,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoRouteHandler, DemoRuleRecord, DemoState } from '../types';

function hydrateRules(
  state: DemoState,
  rows: readonly DemoRuleRecord[],
): CategorizationRuleDetail[] {
  if (rows.length === 0) return [];
  const categoryNameById = new Map(state.categories.map((c) => [c.id, c.name]));

  return rows.map((r) => ({
    id: r.id,
    matchField: r.matchField,
    matchType: r.matchType,
    pattern: r.pattern,
    assignCategoryId: r.assignCategoryId,
    assignCategoryName: r.assignCategoryId ? (categoryNameById.get(r.assignCategoryId) ?? null) : null,
    renamePayee: r.renamePayee,
    priority: r.priority,
    isActive: r.isActive,
  }));
}

function assertValidAssignedCategory(
  state: DemoState,
  assignCategoryId: string | null | undefined,
): void {
  if (assignCategoryId && !state.categories.some((c) => c.id === assignCategoryId)) {
    throw new ApiError('Assigned category not found', 404);
  }
}

function assertValidRulePattern(matchType: DemoRuleRecord['matchType'], pattern: string): void {
  if (matchType === 'regex') {
    const check = validateSafeRegex(pattern);
    if (!check.valid) {
      throw new ApiError(check.reason ?? 'Invalid regex pattern', 400);
    }
  }
}

export const ruleHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/rules$/,
    handle(ctx) {
      const state = ctx.store.getState();
      return hydrateRules(state, sortRules(state.rules));
    },
  },
  {
    method: 'POST',
    pattern: /^\/rules$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createRuleSchema, req.body);
      const state = ctx.store.getState();
      assertValidAssignedCategory(state, input.assignCategoryId);
      assertValidRulePattern(input.matchType, input.pattern);

      const created: DemoRuleRecord = {
        id: ctx.store.nextId('rule'),
        matchField: input.matchField,
        matchType: input.matchType,
        pattern: input.pattern,
        assignCategoryId: input.assignCategoryId ?? null,
        renamePayee: input.renamePayee?.trim() || null,
        priority: input.priority,
        isActive: input.isActive,
      };
      state.rules.push(created);
      ctx.store.save();

      return hydrateRules(state, [created])[0];
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/rules\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const input = ctx.parseBody(updateRuleSchema, req.body);
      const state = ctx.store.getState();
      const existing = state.rules.find((r) => r.id === id);
      if (!existing) {
        throw new ApiError('Rule not found', 404);
      }

      assertValidAssignedCategory(state, input.assignCategoryId);
      assertValidRulePattern(input.matchType ?? existing.matchType, input.pattern ?? existing.pattern);

      if (input.matchField !== undefined) existing.matchField = input.matchField;
      if (input.matchType !== undefined) existing.matchType = input.matchType;
      if (input.pattern !== undefined) existing.pattern = input.pattern;
      if (input.assignCategoryId !== undefined) existing.assignCategoryId = input.assignCategoryId;
      if (input.renamePayee !== undefined) {
        existing.renamePayee = input.renamePayee?.trim() || null;
      }
      if (input.priority !== undefined) existing.priority = input.priority;
      if (input.isActive !== undefined) existing.isActive = input.isActive;

      ctx.store.save();
      return hydrateRules(state, [existing])[0];
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/rules\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.rules.find((r) => r.id === id);
      if (!existing) {
        throw new ApiError('Rule not found', 404);
      }

      state.rules = state.rules.filter((r) => r.id !== id);
      ctx.store.save();
      return { deleted: true as const, id };
    },
  },
  {
    method: 'POST',
    pattern: /^\/rules\/apply$/,
    handle(ctx) {
      const state = ctx.store.getState();
      const candidates = state.transactions.filter(
        (tx) => !tx.isTransfer && tx.categoryId === null && tx.splits.length === 0,
      );
      if (candidates.length === 0) return { updatedCount: 0 };

      const matches = matchRuleCandidates(
        state.rules.filter((r) => r.isActive),
        candidates,
      );

      const nowIso = ctx.store.nowIso();
      let updatedCount = 0;

      for (let i = 0; i < candidates.length; i++) {
        const row = candidates[i];
        const matched = matches[i];
        if (matched.matchedRuleId && (matched.categoryId || matched.payee !== row.payee)) {
          row.categoryId = matched.categoryId ?? row.categoryId;
          row.payee = matched.payee;
          row.updatedAt = nowIso;
          updatedCount++;
        }
      }

      if (updatedCount > 0) {
        ctx.store.save();
      }
      return { updatedCount };
    },
  },
];
