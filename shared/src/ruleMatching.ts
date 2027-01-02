import { validateSafeRegex, type CategorizationRuleDetail } from './schemas.js';

export type MatchableRule = Pick<
  CategorizationRuleDetail,
  'id' | 'matchField' | 'matchType' | 'pattern' | 'assignCategoryId' | 'renamePayee' | 'priority'
>;

interface RuleMatchCandidate {
  payee: string;
  notes: string | null;
}

interface RuleMatchResult {
  payee: string;
  categoryId: string | null;
  matchedRuleId: string | null;
}

/** Code point order, which is also SQLite's default (binary UTF-8) text order. */
function compareCodePoints(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length) {
    const left = a.codePointAt(i)!;
    const right = b.codePointAt(i)!;
    if (left !== right) return left - right;
    i += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

/** Orders rules by priority, then by pattern code point. */
export function sortRules<T extends Pick<MatchableRule, 'priority' | 'pattern'>>(
  rules: readonly T[],
): T[] {
  return [...rules].sort(
    (a, b) => a.priority - b.priority || compareCodePoints(a.pattern, b.pattern),
  );
}

function compileMatcher(rule: MatchableRule): (candidate: RuleMatchCandidate) => boolean {
  const readField = (candidate: RuleMatchCandidate) =>
    rule.matchField === 'notes' ? (candidate.notes ?? '') : candidate.payee;
  const pattern = rule.pattern.toLowerCase();

  switch (rule.matchType) {
    case 'contains':
      return (candidate) => readField(candidate).toLowerCase().includes(pattern);
    case 'exact':
      return (candidate) => readField(candidate).toLowerCase().trim() === pattern.trim();
    case 'starts_with':
      return (candidate) => readField(candidate).toLowerCase().trim().startsWith(pattern.trim());
    case 'regex': {
      if (!validateSafeRegex(rule.pattern).valid) return () => false;
      const regex = new RegExp(rule.pattern, 'i');
      return (candidate) => regex.test(readField(candidate));
    }
    default:
      return () => false;
  }
}

/**
 * Applies the first matching rule to each candidate. Callers supply active rules in any
 * order. Regex rules are validated and compiled once per batch, and unsafe ones are skipped.
 */
export function matchRuleCandidates(
  activeRules: readonly MatchableRule[],
  candidates: readonly RuleMatchCandidate[],
): RuleMatchResult[] {
  const compiled = sortRules(activeRules).map((rule) => ({ rule, matches: compileMatcher(rule) }));

  return candidates.map((candidate) => {
    const rule = compiled.find(({ matches }) => matches(candidate))?.rule;
    return {
      payee: rule?.renamePayee?.trim() || candidate.payee,
      categoryId: rule?.assignCategoryId || null,
      matchedRuleId: rule?.id ?? null,
    };
  });
}
