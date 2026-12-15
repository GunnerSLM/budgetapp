import { and, asc, eq } from 'drizzle-orm';
import { validateSafeRegex } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categorizationRules, transactions } from '../db/schema.js';
import { uncategorizedTransactionCondition } from './transactionQueries.js';

export type RuleRecord = typeof categorizationRules.$inferSelect;

export interface CompiledRule extends RuleRecord {
  compiledRegex?: RegExp | null;
}

export function compileRules(rules: RuleRecord[]): CompiledRule[] {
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

export function ruleMatches(
  rule: Pick<CompiledRule, 'matchField' | 'matchType' | 'pattern' | 'compiledRegex'>,
  target: { payee: string; notes: string | null },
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

export function applyRulesToCandidate(
  activeRules: CompiledRule[],
  input: { payee: string; notes: string | null },
): {
  payee: string;
  categoryId: string | null;
  matchedRuleId: string | null;
} {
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

export function getActiveRulesOrdered(db: AppDatabase, memberId: string): CompiledRule[] {
  const rows = db
    .select()
    .from(categorizationRules)
    .where(
      and(eq(categorizationRules.memberId, memberId), eq(categorizationRules.isActive, true)),
    )
    .orderBy(asc(categorizationRules.priority), asc(categorizationRules.pattern))
    .all();
  return compileRules(rows);
}

export function applyRulesToUncategorizedTransactions(
  db: AppDatabase,
  memberId: string,
): { updatedCount: number } {
  const activeRules = getActiveRulesOrdered(db, memberId);
  if (activeRules.length === 0) return { updatedCount: 0 };

  const candidates = db
    .select()
    .from(transactions)
    .where(and(eq(transactions.memberId, memberId), uncategorizedTransactionCondition()))
    .all();

  const now = new Date().toISOString();
  let updatedCount = 0;

  db.transaction((tx) => {
    for (const row of candidates) {
      const matched = applyRulesToCandidate(activeRules, {
        payee: row.payee,
        notes: row.notes,
      });

      if (matched.matchedRuleId && (matched.categoryId || matched.payee !== row.payee)) {
        tx.update(transactions)
          .set({
            categoryId: matched.categoryId ?? row.categoryId,
            payee: matched.payee,
            updatedAt: now,
          })
          .where(and(eq(transactions.id, row.id), eq(transactions.memberId, memberId)))
          .run();
        updatedCount++;
      }
    }
  });

  return { updatedCount };
}
