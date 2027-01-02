import { describe, expect, it } from 'vitest';
import {
  advanceDueDate,
  advanceMatchedDueDates,
  matchRuleCandidates,
  sortRules,
  type MatchableRule,
  type RecurringCadence,
} from '@budgetapp/shared';

function rule(overrides: Partial<MatchableRule> & { id: string }): MatchableRule {
  return {
    matchField: 'payee',
    matchType: 'contains',
    pattern: 'coffee',
    assignCategoryId: null,
    renamePayee: null,
    priority: 0,
    ...overrides,
  };
}

describe('Shared categorization rule matching', () => {
  it.each<{ name: string; rule: Partial<MatchableRule>; payee: string; notes?: string; matches: boolean }>([
    { name: 'contains, ignoring case', rule: { pattern: 'Blue Bottle' }, payee: 'SQ *BLUE BOTTLE #4', matches: true },
    { name: 'exact, ignoring case and outer spaces', rule: { matchType: 'exact', pattern: 'spotify' }, payee: '  SPOTIFY ', matches: true },
    { name: 'exact rejects extra text', rule: { matchType: 'exact', pattern: 'spotify' }, payee: 'Spotify USA', matches: false },
    { name: 'starts_with', rule: { matchType: 'starts_with', pattern: 'amzn' }, payee: 'AMZN MKTP', matches: true },
    { name: 'starts_with rejects later text', rule: { matchType: 'starts_with', pattern: 'mktp' }, payee: 'AMZN MKTP', matches: false },
    { name: 'regex, ignoring case', rule: { matchType: 'regex', pattern: '^uber\\s+eats' }, payee: 'UBER  EATS 99', matches: true },
    { name: 'notes field', rule: { matchField: 'notes', matchType: 'regex', pattern: 'invoice\\s+#\\d+' }, payee: 'Wire', notes: 'Paid Invoice #402', matches: true },
    { name: 'notes field ignores the payee', rule: { matchField: 'notes', pattern: 'wire' }, payee: 'Wire', matches: false },
    { name: 'unsafe regex is skipped', rule: { matchType: 'regex', pattern: '(a+)+$' }, payee: 'aaaa', matches: false },
    { name: 'malformed regex is skipped', rule: { matchType: 'regex', pattern: '[unclosed' }, payee: '[unclosed', matches: false },
  ])('$name', ({ rule: overrides, payee, notes, matches }) => {
    const [result] = matchRuleCandidates(
      [rule({ id: 'r', assignCategoryId: 'cat', ...overrides })],
      [{ payee, notes: notes ?? null }],
    );
    expect(result).toEqual({
      payee,
      categoryId: matches ? 'cat' : null,
      matchedRuleId: matches ? 'r' : null,
    });
  });

  it('applies only the first match by priority, then by pattern code point', () => {
    const rules = [
      rule({ id: 'late', pattern: 'shop', priority: 2, renamePayee: 'Late' }),
      rule({ id: 'lower', pattern: 'coffee', priority: 1, renamePayee: 'Lower' }),
      rule({ id: 'upper', pattern: 'SHOP', priority: 1, renamePayee: ' Upper ' }),
    ];
    // "SHOP" sorts before "coffee" by code point, and after it in a locale-aware sort
    expect(matchRuleCandidates(rules, [{ payee: 'Coffee Shop', notes: null }])).toEqual([
      { payee: 'Upper', categoryId: null, matchedRuleId: 'upper' },
    ]);
    // U+1F600 sorts after U+FF21 by code point, and before it by UTF-16 code unit
    expect(
      sortRules([
        rule({ id: 'emoji', pattern: '\u{1F600}' }),
        rule({ id: 'wide', pattern: '\uFF21' }),
        rule({ id: 'longer', pattern: 'ab' }),
        rule({ id: 'prefix', pattern: 'a' }),
      ]).map((r) => r.id),
    ).toEqual(['prefix', 'longer', 'wide', 'emoji']);
  });

  it('leaves candidates unchanged when nothing matches', () => {
    expect(matchRuleCandidates([], [{ payee: 'Bakery', notes: 'morning' }])).toEqual([
      { payee: 'Bakery', categoryId: null, matchedRuleId: null },
    ]);
  });
});

describe('Shared recurring due dates', () => {
  it.each<[RecurringCadence, string, string]>([
    ['weekly', '2026-12-28', '2027-01-04'],
    ['biweekly', '2026-03-01', '2026-03-15'],
    ['monthly', '2026-01-31', '2026-02-28'],
    ['monthly', '2024-01-31', '2024-02-29'],
    ['monthly', '2026-12-05', '2027-01-05'],
    ['quarterly', '2026-01-31', '2026-04-30'],
    ['yearly', '2024-02-29', '2025-02-28'],
  ])('advances a %s item from %s to %s', (cadence, from, to) => {
    expect(advanceDueDate(from, cadence)).toBe(to);
  });

  it('advances linked items in date order and ignores rows outside the due window', () => {
    const items = [
      { id: 'sub', cadence: 'monthly' as const, nextDueDate: '2026-01-31' },
      { id: 'weekly', cadence: 'weekly' as const, nextDueDate: '2026-03-15' },
      { id: 'untouched', cadence: 'monthly' as const, nextDueDate: '2026-03-15' },
    ];
    const advanced = advanceMatchedDueDates(items, [
      { date: '2026-03-01', recurringItemId: 'sub' },
      { date: '2026-01-30', recurringItemId: 'sub' },
      { date: '2025-11-30', recurringItemId: 'sub' },
      { date: '2026-03-19', recurringItemId: 'weekly' },
      { date: '2026-03-15', recurringItemId: 'unknown' },
      { date: '2026-03-15', recurringItemId: null },
    ]);
    expect([...advanced]).toEqual([['sub', '2026-03-28']]);
    expect(items[0].nextDueDate).toBe('2026-01-31');
  });
});
