import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  categoryGroups,
  members,
  transactions,
  transactionSplits,
} from '../db/schema.js';
import { createMemberWorkspace, type MemberWorkspace } from '../services/memberWorkspace.js';
import {
  applyRulesToUncategorizedTransactions,
  createRule,
  deleteRule,
  listRules,
  matchImportCandidates,
  RuleError,
  ruleErrorStatus,
  updateRule,
} from '../services/ruleEngine.js';

function insertMember(db: AppDatabase, id: string, role: 'owner' | 'member') {
  db.insert(members)
    .values({
      id,
      externalIdentity: `ext-${id}`,
      email: `${id}@example.com`,
      displayName: id,
      role,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    .run();
}

function seedMemberFixtures(ws: MemberWorkspace, prefix: string) {
  const checking = ws.insert(accounts, {
    id: `${prefix}-checking`,
    name: `${prefix} Checking`,
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const expenseGroup = ws.insert(categoryGroups, {
    id: `${prefix}-grp-exp`,
    name: 'Spending',
    kind: 'expense',
    sortOrder: 0,
  });
  const dining = ws.insert(categories, {
    id: `${prefix}-cat-dining`,
    groupId: expenseGroup.id,
    name: 'Dining',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 30000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 0,
  });
  const shopping = ws.insert(categories, {
    id: `${prefix}-cat-shopping`,
    groupId: expenseGroup.id,
    name: 'Shopping',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 20000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 1,
  });

  return { checking, dining, shopping };
}

function expectRuleError(fn: () => unknown, code: 'VALIDATION' | 'NOT_FOUND') {
  try {
    fn();
    expect.unreachable(`Expected RuleError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(RuleError);
    expect((err as RuleError).code).toBe(code);
    return err as RuleError;
  }
}

describe('Categorization Rules module (ruleEngine)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let wsA: MemberWorkspace;
  let wsB: MemberWorkspace;
  let fixturesA: ReturnType<typeof seedMemberFixtures>;
  let fixturesB: ReturnType<typeof seedMemberFixtures>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
    insertMember(db, 'member-a', 'owner');
    insertMember(db, 'member-b', 'member');
    wsA = createMemberWorkspace(db, 'member-a');
    wsB = createMemberWorkspace(db, 'member-b');
    fixturesA = seedMemberFixtures(wsA, 'a');
    fixturesB = seedMemberFixtures(wsB, 'b');
  });

  afterEach(() => {
    sqlite.close();
  });

  it('maps RuleError codes to HTTP status codes', () => {
    expect(ruleErrorStatus(new RuleError('VALIDATION', 'bad regex'))).toBe(400);
    expect(ruleErrorStatus(new RuleError('NOT_FOUND', 'missing'))).toBe(404);
  });

  describe('Rule CRUD, hydration, ordering & member isolation', () => {
    it('creates, lists with hydrated category names ordered by priority then pattern, updates, and deletes rules', () => {
      const rLate = createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'zebra',
        assignCategoryId: fixturesA.shopping.id,
        renamePayee: 'Zebra Shop',
        priority: 10,
        isActive: true,
      });
      const rTieB = createRule(wsA, {
        matchField: 'payee',
        matchType: 'starts_with',
        pattern: 'beta',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: '  Beta Cafe  ',
        priority: 1,
        isActive: true,
      });
      const rTieA = createRule(wsA, {
        matchField: 'notes',
        matchType: 'exact',
        pattern: 'alpha',
        assignCategoryId: null,
        renamePayee: '   ',
        priority: 1,
        isActive: false,
      });

      // Member B rule must stay isolated
      createRule(wsB, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'member-b-only',
        assignCategoryId: fixturesB.dining.id,
        renamePayee: null,
        priority: 0,
        isActive: true,
      });

      expect(rLate.assignCategoryName).toBe('Shopping');
      expect(rTieB.renamePayee).toBe('Beta Cafe');
      expect(rTieA.assignCategoryName).toBeNull();
      expect(rTieA.renamePayee).toBeNull();

      const listed = listRules(wsA);
      expect(listed.map((r) => r.id)).toEqual([rTieA.id, rTieB.id, rLate.id]);
      expect(listed.map((r) => r.assignCategoryName)).toEqual([null, 'Dining', 'Shopping']);

      const updated = updateRule(wsA, rLate.id, {
        priority: 0,
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Zebra Bistro',
        isActive: false,
      });
      expect(updated.priority).toBe(0);
      expect(updated.assignCategoryId).toBe(fixturesA.dining.id);
      expect(updated.assignCategoryName).toBe('Dining');
      expect(updated.renamePayee).toBe('Zebra Bistro');
      expect(updated.isActive).toBe(false);

      expect(listRules(wsA).map((r) => r.id)).toEqual([rLate.id, rTieA.id, rTieB.id]);

      const deleted = deleteRule(wsA, rTieA.id);
      expect(deleted).toEqual({ deleted: true, id: rTieA.id });
      expect(listRules(wsA).map((r) => r.id)).toEqual([rLate.id, rTieB.id]);
    });

    it('enforces category ownership on create and update, and rejects missing/foreign rules', () => {
      // Non-existent category on create
      expectRuleError(
        () =>
          createRule(wsA, {
            matchField: 'payee',
            matchType: 'contains',
            pattern: 'coffee',
            assignCategoryId: 'no-such-cat',
            renamePayee: null,
            priority: 0,
            isActive: true,
          }),
        'NOT_FOUND',
      );

      // Foreign member category on create
      expectRuleError(
        () =>
          createRule(wsA, {
            matchField: 'payee',
            matchType: 'contains',
            pattern: 'coffee',
            assignCategoryId: fixturesB.dining.id,
            renamePayee: null,
            priority: 0,
            isActive: true,
          }),
        'NOT_FOUND',
      );

      const rule = createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'coffee',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Coffee Shop',
        priority: 0,
        isActive: true,
      });

      // Foreign member cannot update or delete
      expectRuleError(() => updateRule(wsB, rule.id, { priority: 5 }), 'NOT_FOUND');
      expectRuleError(() => deleteRule(wsB, rule.id), 'NOT_FOUND');
      expectRuleError(() => updateRule(wsA, 'missing-id', { priority: 5 }), 'NOT_FOUND');
      expectRuleError(() => deleteRule(wsA, 'missing-id'), 'NOT_FOUND');

      // Foreign or missing category on update
      expectRuleError(
        () => updateRule(wsA, rule.id, { assignCategoryId: fixturesB.dining.id }),
        'NOT_FOUND',
      );
      expectRuleError(
        () => updateRule(wsA, rule.id, { assignCategoryId: 'no-such-cat' }),
        'NOT_FOUND',
      );

      // Empty patch is a no-op returning hydrated rule
      const unchanged = updateRule(wsA, rule.id, {});
      expect(unchanged).toEqual(rule);

      // Clearing assignCategoryId and renamePayee works cleanly
      const cleared = updateRule(wsA, rule.id, { assignCategoryId: null, renamePayee: '   ' });
      expect(cleared.assignCategoryId).toBeNull();
      expect(cleared.assignCategoryName).toBeNull();
      expect(cleared.renamePayee).toBeNull();
    });

    it('enforces safe-regex validation on create and partial update (effective matchType and pattern)', () => {
      // Unsafe ReDoS regex on create
      expectRuleError(
        () =>
          createRule(wsA, {
            matchField: 'payee',
            matchType: 'regex',
            pattern: '(a+)+$',
            assignCategoryId: null,
            renamePayee: null,
            priority: 0,
            isActive: true,
          }),
        'VALIDATION',
      );

      // Malformed regex on create
      expectRuleError(
        () =>
          createRule(wsA, {
            matchField: 'payee',
            matchType: 'regex',
            pattern: '[unclosed',
            assignCategoryId: null,
            renamePayee: null,
            priority: 0,
            isActive: true,
          }),
        'VALIDATION',
      );

      // Contains rule with ReDoS-looking literal string is allowed, but switching matchType to regex must fail
      const containsRule = createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: '(a+)+$',
        assignCategoryId: null,
        renamePayee: null,
        priority: 0,
        isActive: true,
      });
      expectRuleError(
        () => updateRule(wsA, containsRule.id, { matchType: 'regex' }),
        'VALIDATION',
      );

      // Existing regex rule: updating pattern alone to unsafe or invalid regex must fail
      const regexRule = createRule(wsA, {
        matchField: 'payee',
        matchType: 'regex',
        pattern: '^uber\\s+eats',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: null,
        priority: 0,
        isActive: true,
      });
      expectRuleError(
        () => updateRule(wsA, regexRule.id, { pattern: '(a+)+$' }),
        'VALIDATION',
      );
      expectRuleError(
        () => updateRule(wsA, regexRule.id, { pattern: '[unclosed' }),
        'VALIDATION',
      );

      // Updating both matchType -> regex and pattern -> valid succeeds
      const promoted = updateRule(wsA, containsRule.id, {
        matchType: 'regex',
        pattern: '^starbucks\\b',
      });
      expect(promoted.matchType).toBe('regex');
      expect(promoted.pattern).toBe('^starbucks\\b');
    });
  });

  describe('Batch matching for statement imports (matchImportCandidates)', () => {
    it('supports contains, exact, starts_with, regex, notes matching, priority order, inactive filtering, and member isolation', () => {
      const rExact = createRule(wsA, {
        matchField: 'payee',
        matchType: 'exact',
        pattern: 'spotify',
        assignCategoryId: fixturesA.shopping.id,
        renamePayee: 'Spotify',
        priority: 1,
        isActive: true,
      });
      const rStartsWith = createRule(wsA, {
        matchField: 'payee',
        matchType: 'starts_with',
        pattern: 'amzn',
        assignCategoryId: fixturesA.shopping.id,
        renamePayee: 'Amazon',
        priority: 2,
        isActive: true,
      });
      const rNotesRegex = createRule(wsA, {
        matchField: 'notes',
        matchType: 'regex',
        pattern: 'invoice\\s+#\\d+',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: null,
        priority: 3,
        isActive: true,
      });
      // Lower priority (higher number) overlapping rule should lose to rStartsWith
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'amzn',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Should Not Win',
        priority: 10,
        isActive: true,
      });
      // Inactive rule with highest priority (0) must be ignored
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'spotify',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Inactive Override',
        priority: 0,
        isActive: false,
      });
      // Member B rule must not affect Member A
      createRule(wsB, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'unmatched',
        assignCategoryId: fixturesB.dining.id,
        renamePayee: 'Member B Leak',
        priority: 0,
        isActive: true,
      });

      const results = matchImportCandidates(wsA, [
        { payee: '  SPOTIFY ', notes: null },
        { payee: 'AMZN MKTP US*123', notes: null },
        { payee: 'Client Wire', notes: 'Paid Invoice #402' },
        { payee: 'Unmatched Merchant', notes: 'nothing' },
      ]);

      expect(results).toEqual([
        { payee: 'Spotify', categoryId: fixturesA.shopping.id, matchedRuleId: rExact.id },
        { payee: 'Amazon', categoryId: fixturesA.shopping.id, matchedRuleId: rStartsWith.id },
        { payee: 'Client Wire', categoryId: fixturesA.dining.id, matchedRuleId: rNotesRegex.id },
        { payee: 'Unmatched Merchant', categoryId: null, matchedRuleId: null },
      ]);
    });

    it('handles empty candidate lists and workspaces with zero active rules', () => {
      expect(matchImportCandidates(wsA, [])).toEqual([]);
      expect(
        matchImportCandidates(wsA, [
          { payee: 'Coffee', notes: null },
          { payee: 'Bakery', notes: 'morning' },
        ]),
      ).toEqual([
        { payee: 'Coffee', categoryId: null, matchedRuleId: null },
        { payee: 'Bakery', categoryId: null, matchedRuleId: null },
      ]);
    });
  });

  describe('Bulk application (applyRulesToUncategorizedTransactions)', () => {
    function insertTx(
      ws: MemberWorkspace,
      overrides: {
        id: string;
        accountId: string;
        payee: string;
        notes?: string | null;
        categoryId?: string | null;
        isTransfer?: boolean;
      },
    ) {
      const now = '2026-03-01T00:00:00.000Z';
      return ws.insert(transactions, {
        id: overrides.id,
        accountId: overrides.accountId,
        date: '2026-03-10',
        amountCents: -1500,
        payee: overrides.payee,
        categoryId: overrides.categoryId ?? null,
        notes: overrides.notes ?? null,
        isTransfer: overrides.isTransfer ?? false,
        transferPeerId: null,
        importHash: null,
        externalId: null,
        createdAt: now,
        updatedAt: now,
      });
    }

    it('returns updatedCount 0 when there are no active rules', () => {
      insertTx(wsA, {
        id: 'tx-no-rules',
        accountId: fixturesA.checking.id,
        payee: 'Blue Bottle Coffee',
      });
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'coffee',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Coffee',
        priority: 0,
        isActive: false,
      });

      expect(applyRulesToUncategorizedTransactions(wsA)).toEqual({ updatedCount: 0 });
    });

    it('categorizes and renames only eligible uncategorized transactions, skips categorized/transfers/splits/no-ops, and respects member isolation', () => {
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'starbucks',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Starbucks',
        priority: 1,
        isActive: true,
      });
      // Rename-only rule (no category)
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'starts_with',
        pattern: 'sq *',
        assignCategoryId: null,
        renamePayee: 'Square Merchant',
        priority: 2,
        isActive: true,
      });
      // No-op rule (matches but assigns no category and renames to same payee)
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'exact',
        pattern: 'NoOp Payee',
        assignCategoryId: null,
        renamePayee: 'NoOp Payee',
        priority: 3,
        isActive: true,
      });

      // Eligible: uncategorized match with category + rename
      const txEligible = insertTx(wsA, {
        id: 'tx-eligible',
        accountId: fixturesA.checking.id,
        payee: 'STARBUCKS #1234',
      });
      // Eligible: rename-only
      const txRenameOnly = insertTx(wsA, {
        id: 'tx-rename-only',
        accountId: fixturesA.checking.id,
        payee: 'SQ *BAKERY',
      });
      // Ineligible: already categorized
      const txCategorized = insertTx(wsA, {
        id: 'tx-categorized',
        accountId: fixturesA.checking.id,
        payee: 'STARBUCKS #9999',
        categoryId: fixturesA.shopping.id,
      });
      // Ineligible: transfer
      const txTransfer = insertTx(wsA, {
        id: 'tx-transfer',
        accountId: fixturesA.checking.id,
        payee: 'STARBUCKS TRANSFER',
        isTransfer: true,
      });
      // Ineligible: split transaction
      const txSplit = insertTx(wsA, {
        id: 'tx-split',
        accountId: fixturesA.checking.id,
        payee: 'STARBUCKS SPLIT',
      });
      db.insert(transactionSplits)
        .values({
          id: 'split-1',
          transactionId: txSplit.id,
          categoryId: fixturesA.dining.id,
          amountCents: -1500,
          memo: null,
        })
        .run();
      // Ineligible: no-op match
      insertTx(wsA, {
        id: 'tx-noop',
        accountId: fixturesA.checking.id,
        payee: 'NoOp Payee',
      });
      // Other member's uncategorized transaction matching Member A's rule
      const txMemberB = insertTx(wsB, {
        id: 'tx-member-b',
        accountId: fixturesB.checking.id,
        payee: 'STARBUCKS MEMBER B',
      });

      const result = applyRulesToUncategorizedTransactions(wsA);
      expect(result).toEqual({ updatedCount: 2 });

      expect(wsA.findById(transactions, txEligible.id)).toMatchObject({
        payee: 'Starbucks',
        categoryId: fixturesA.dining.id,
      });
      expect(wsA.findById(transactions, txRenameOnly.id)).toMatchObject({
        payee: 'Square Merchant',
        categoryId: null,
      });
      expect(wsA.findById(transactions, txCategorized.id)).toMatchObject({
        payee: 'STARBUCKS #9999',
        categoryId: fixturesA.shopping.id,
      });
      expect(wsA.findById(transactions, txTransfer.id)).toMatchObject({
        payee: 'STARBUCKS TRANSFER',
        categoryId: null,
      });
      expect(wsA.findById(transactions, txSplit.id)).toMatchObject({
        payee: 'STARBUCKS SPLIT',
        categoryId: null,
      });
      expect(wsB.findById(transactions, txMemberB.id)).toMatchObject({
        payee: 'STARBUCKS MEMBER B',
        categoryId: null,
      });
    });
  });
});
