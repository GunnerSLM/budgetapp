import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import {
  matchRuleCandidates,
  validateSafeRegex,
  type CategorizationRuleDetail,
  type CreateRuleInput,
  type UpdateRuleInput,
} from '@budgetapp/shared';
import { categories, categorizationRules, transactions } from '../db/schema.js';
import { DomainError } from '../lib/domainError.js';
import { hasPatchValues } from '../lib/http.js';
import type { MemberWorkspace } from './memberWorkspace.js';

type RuleRecord = typeof categorizationRules.$inferSelect;

export interface DeleteRuleResult {
  deleted: true;
  id: string;
}

function hydrateRules(
  workspace: MemberWorkspace,
  rows: RuleRecord[],
): CategorizationRuleDetail[] {
  const catMap = workspace.getCategoryNameMap();

  return rows.map((r) => ({
    id: r.id,
    matchField: r.matchField,
    matchType: r.matchType,
    pattern: r.pattern,
    assignCategoryId: r.assignCategoryId,
    assignCategoryName: r.assignCategoryId ? (catMap.get(r.assignCategoryId) ?? null) : null,
    renamePayee: r.renamePayee,
    priority: r.priority,
    isActive: r.isActive,
  }));
}

export function listRules(workspace: MemberWorkspace): CategorizationRuleDetail[] {
  const rows = workspace.findAll(categorizationRules, {
    orderBy: [asc(categorizationRules.priority), asc(categorizationRules.pattern)],
  });
  return hydrateRules(workspace, rows);
}

function assertValidAssignedCategory(
  workspace: MemberWorkspace,
  assignCategoryId: string | null | undefined,
): void {
  if (assignCategoryId && !workspace.findById(categories, assignCategoryId)) {
    throw new DomainError('NOT_FOUND', 'Assigned category not found');
  }
}

function assertValidRulePattern(matchType: RuleRecord['matchType'], pattern: string): void {
  if (matchType === 'regex') {
    const check = validateSafeRegex(pattern);
    if (!check.valid) {
      throw new DomainError('VALIDATION', check.reason ?? 'Invalid regex pattern');
    }
  }
}

export function createRule(
  workspace: MemberWorkspace,
  input: CreateRuleInput,
): CategorizationRuleDetail {
  assertValidAssignedCategory(workspace, input.assignCategoryId);
  assertValidRulePattern(input.matchType, input.pattern);

  const inserted = workspace.insert(categorizationRules, {
    id: crypto.randomUUID(),
    matchField: input.matchField,
    matchType: input.matchType,
    pattern: input.pattern,
    assignCategoryId: input.assignCategoryId ?? null,
    renamePayee: input.renamePayee?.trim() || null,
    priority: input.priority,
    isActive: input.isActive,
  });

  return hydrateRules(workspace, [inserted])[0];
}

export function updateRule(
  workspace: MemberWorkspace,
  id: string,
  input: UpdateRuleInput,
): CategorizationRuleDetail {
  const existing = workspace.findById(categorizationRules, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Rule not found');
  }

  if (!hasPatchValues(input)) {
    return hydrateRules(workspace, [existing])[0];
  }

  assertValidAssignedCategory(workspace, input.assignCategoryId);
  assertValidRulePattern(input.matchType ?? existing.matchType, input.pattern ?? existing.pattern);

  const updated = workspace.updateById(categorizationRules, id, {
    ...input,
    renamePayee:
      input.renamePayee !== undefined
        ? input.renamePayee?.trim() || null
        : existing.renamePayee,
  })!;

  return hydrateRules(workspace, [updated])[0];
}

export function deleteRule(workspace: MemberWorkspace, id: string): DeleteRuleResult {
  const existing = workspace.findById(categorizationRules, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Rule not found');
  }

  workspace.deleteById(categorizationRules, id);
  return { deleted: true, id };
}

export function listActiveRules(workspace: MemberWorkspace): RuleRecord[] {
  return workspace.findAll(categorizationRules, {
    where: eq(categorizationRules.isActive, true),
  });
}

export function applyRulesToUncategorizedTransactions(
  workspace: MemberWorkspace,
): { updatedCount: number } {
  const activeRules = listActiveRules(workspace);
  if (activeRules.length === 0) return { updatedCount: 0 };

  const candidates = workspace.listUncategorizedTransactions();
  const matches = matchRuleCandidates(activeRules, candidates);

  const now = new Date().toISOString();
  let updatedCount = 0;

  workspace.transaction((tx) => {
    candidates.forEach((row, idx) => {
      const matched = matches[idx];
      if (matched.matchedRuleId && (matched.categoryId || matched.payee !== row.payee)) {
        tx.updateById(transactions, row.id, {
          categoryId: matched.categoryId ?? row.categoryId,
          payee: matched.payee,
          updatedAt: now,
        });
        updatedCount++;
      }
    });
  });

  return { updatedCount };
}
