import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import {
  validateSafeRegex,
  type CategorizationRuleDetail,
  type CreateRuleInput,
  type UpdateRuleInput,
} from '@budgetapp/shared';
import { categories, categorizationRules, transactions } from '../db/schema.js';
import { hasPatchValues } from '../lib/http.js';
import type { MemberWorkspace } from './memberWorkspace.js';
import { uncategorizedTransactionCondition } from './ledgerService.js';

export type RuleRecord = typeof categorizationRules.$inferSelect;

export type RuleErrorCode = 'VALIDATION' | 'NOT_FOUND';

export class RuleError extends Error {
  constructor(
    public readonly code: RuleErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RuleError';
  }
}

export function ruleErrorStatus(error: RuleError): 400 | 404 {
  switch (error.code) {
    case 'VALIDATION':
      return 400;
    case 'NOT_FOUND':
      return 404;
  }
}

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
    throw new RuleError('NOT_FOUND', 'Assigned category not found');
  }
}

function assertValidRulePattern(matchType: RuleRecord['matchType'], pattern: string): void {
  if (matchType === 'regex') {
    const check = validateSafeRegex(pattern);
    if (!check.valid) {
      throw new RuleError('VALIDATION', check.reason ?? 'Invalid regex pattern');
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
    throw new RuleError('NOT_FOUND', 'Rule not found');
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
    throw new RuleError('NOT_FOUND', 'Rule not found');
  }

  workspace.deleteById(categorizationRules, id);
  return { deleted: true, id };
}

export interface RuleMatchCandidate {
  payee: string;
  notes: string | null;
}

export interface RuleMatchResult {
  payee: string;
  categoryId: string | null;
  matchedRuleId: string | null;
}

interface CompiledRule extends RuleRecord {
  compiledRegex?: RegExp | null;
}

function compileRules(rules: RuleRecord[]): CompiledRule[] {
  return rules.map((rule) => {
    if (rule.matchType !== 'regex') return rule;
    const check = validateSafeRegex(rule.pattern);
    if (!check.valid) {
      return { ...rule, compiledRegex: null };
    }
    try {
      return { ...rule, compiledRegex: new RegExp(rule.pattern, 'i') };
    } catch {
      return { ...rule, compiledRegex: null };
    }
  });
}

function ruleMatches(
  rule: Pick<CompiledRule, 'matchField' | 'matchType' | 'pattern' | 'compiledRegex'>,
  target: RuleMatchCandidate,
): boolean {
  const haystack = rule.matchField === 'notes' ? (target.notes ?? '') : target.payee;
  const hayLower = haystack.toLowerCase();
  const patLower = rule.pattern.toLowerCase();

  switch (rule.matchType) {
    case 'contains':
      return hayLower.includes(patLower);
    case 'exact':
      return hayLower.trim() === patLower.trim();
    case 'starts_with':
      return hayLower.trim().startsWith(patLower.trim());
    case 'regex': {
      if (rule.compiledRegex !== undefined) {
        return rule.compiledRegex ? rule.compiledRegex.test(haystack) : false;
      }
      const check = validateSafeRegex(rule.pattern);
      if (!check.valid) return false;
      try {
        return new RegExp(rule.pattern, 'i').test(haystack);
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

function applyRulesToCandidate(
  activeRules: CompiledRule[],
  input: RuleMatchCandidate,
): RuleMatchResult {
  let payee = input.payee;
  let categoryId: string | null = null;
  let matchedRuleId: string | null = null;

  for (const rule of activeRules) {
    if (!rule.isActive) continue;
    if (ruleMatches(rule, { payee, notes: input.notes })) {
      matchedRuleId = rule.id;
      if (rule.assignCategoryId) {
        categoryId = rule.assignCategoryId;
      }
      if (rule.renamePayee && rule.renamePayee.trim()) {
        payee = rule.renamePayee.trim();
      }
      break;
    }
  }

  return { payee, categoryId, matchedRuleId };
}

function getActiveRulesOrdered(workspace: MemberWorkspace): CompiledRule[] {
  const rows = workspace.findAll(categorizationRules, {
    where: eq(categorizationRules.isActive, true),
    orderBy: [asc(categorizationRules.priority), asc(categorizationRules.pattern)],
  });
  return compileRules(rows);
}

export function matchImportCandidates(
  workspace: MemberWorkspace,
  candidates: readonly RuleMatchCandidate[],
): RuleMatchResult[] {
  if (candidates.length === 0) return [];
  const activeRules = getActiveRulesOrdered(workspace);
  return candidates.map((candidate) => applyRulesToCandidate(activeRules, candidate));
}

export function applyRulesToUncategorizedTransactions(
  workspace: MemberWorkspace,
): { updatedCount: number } {
  const activeRules = getActiveRulesOrdered(workspace);
  if (activeRules.length === 0) return { updatedCount: 0 };

  const candidates = workspace.findAll(transactions, {
    where: uncategorizedTransactionCondition(),
  });

  const now = new Date().toISOString();
  let updatedCount = 0;

  workspace.transaction((tx) => {
    for (const row of candidates) {
      const matched = applyRulesToCandidate(activeRules, {
        payee: row.payee,
        notes: row.notes,
      });

      if (matched.matchedRuleId && (matched.categoryId || matched.payee !== row.payee)) {
        tx.updateById(transactions, row.id, {
          categoryId: matched.categoryId ?? row.categoryId,
          payee: matched.payee,
          updatedAt: now,
        });
        updatedCount++;
      }
    }
  });

  return { updatedCount };
}
