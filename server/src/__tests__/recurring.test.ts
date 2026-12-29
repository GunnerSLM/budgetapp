import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { RecurringCadence } from '@budgetapp/shared';
import { createDatabase, type AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  categoryGroups,
  members,
  recurringItems,
  transactions,
} from '../db/schema.js';
import { createMemberWorkspace, type MemberWorkspace } from '../services/memberWorkspace.js';
import { DomainError, type DomainErrorCode } from '../lib/domainError.js';
import {
  createRecurringItem,
  deleteRecurringItem,
  listRecurringItems,
  listUpcoming,
  logOccurrence,
  matchImportCandidates,
  reconcileImport,
  updateRecurringItem,
} from '../services/recurringService.js';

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
    openingBalanceCents: 200000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const savings = ws.insert(accounts, {
    id: `${prefix}-savings`,
    name: `${prefix} Savings`,
    type: 'savings',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const expenseGroup = ws.insert(categoryGroups, {
    id: `${prefix}-grp-exp`,
    name: 'Bills',
    kind: 'expense',
    sortOrder: 0,
  });
  const utilities = ws.insert(categories, {
    id: `${prefix}-cat-utilities`,
    groupId: expenseGroup.id,
    name: 'Utilities',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 30000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 0,
  });
  const incomeGroup = ws.insert(categoryGroups, {
    id: `${prefix}-grp-inc`,
    name: 'Income',
    kind: 'income',
    sortOrder: 1,
  });
  const salary = ws.insert(categories, {
    id: `${prefix}-cat-salary`,
    groupId: incomeGroup.id,
    name: 'Salary',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 0,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 0,
  });

  return { checking, savings, utilities, salary };
}

function createRecurring(
  ws: MemberWorkspace,
  overrides: {
    id: string;
    name?: string;
    payeePattern?: string;
    accountId: string;
    categoryId: string;
    amountCents?: number;
    cadence?: RecurringCadence;
    nextDueDate?: string;
    isActive?: boolean;
  },
) {
  return ws.insert(recurringItems, {
    id: overrides.id,
    name: overrides.name ?? 'Internet Bill',
    payeePattern: overrides.payeePattern ?? 'comcast',
    accountId: overrides.accountId,
    categoryId: overrides.categoryId,
    amountCents: overrides.amountCents ?? -8000,
    cadence: overrides.cadence ?? 'monthly',
    nextDueDate: overrides.nextDueDate ?? '2026-03-15',
    isActive: overrides.isActive ?? true,
  });
}

function expectRecurringError(fn: () => unknown, code: DomainErrorCode): DomainError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe(code);
    return err as DomainError;
  }
  throw new Error(`Expected DomainError(${code}), but no error was thrown`);
}

describe('Recurring module (MemberWorkspace seam)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let wsA: MemberWorkspace;
  let wsB: MemberWorkspace;
  let a: ReturnType<typeof seedMemberFixtures>;
  let b: ReturnType<typeof seedMemberFixtures>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
    insertMember(db, 'member-a', 'owner');
    insertMember(db, 'member-b', 'member');
    wsA = createMemberWorkspace(db, 'member-a');
    wsB = createMemberWorkspace(db, 'member-b');
    a = seedMemberFixtures(wsA, 'a');
    b = seedMemberFixtures(wsB, 'b');
  });

  afterEach(() => {
    sqlite.close();
  });

  describe('CRUD and FK validation', () => {
    it('lists, creates, updates, and deletes hydrated recurring items with Member isolation and empty-patch safety', () => {
      const createdLate = createRecurringItem(wsA, {
        name: 'Zebra Insurance',
        payeePattern: 'zebra',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -14000,
        cadence: 'monthly',
        nextDueDate: '2026-04-10',
        isActive: true,
      });
      const createdEarly = createRecurringItem(wsA, {
        name: 'Alpha Internet',
        payeePattern: 'alpha isp',
        accountId: a.savings.id,
        categoryId: a.utilities.id,
        amountCents: -7500,
        cadence: 'monthly',
        nextDueDate: '2026-03-10',
        isActive: false,
      });
      const createdSameDay = createRecurringItem(wsA, {
        name: 'Beta Water',
        payeePattern: 'beta water',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -4500,
        cadence: 'monthly',
        nextDueDate: '2026-04-10',
        isActive: true,
      });
      // Member B item must remain isolated
      createRecurringItem(wsB, {
        name: 'Member B Rent',
        payeePattern: 'landlord',
        accountId: b.checking.id,
        categoryId: b.utilities.id,
        amountCents: -200000,
        cadence: 'monthly',
        nextDueDate: '2026-03-01',
        isActive: true,
      });

      expect(createdLate.accountName).toBe(a.checking.name);
      expect(createdLate.categoryName).toBe(a.utilities.name);

      // List returns both active and inactive items ordered by nextDueDate asc, name asc
      const listed = listRecurringItems(wsA);
      expect(listed.map((item) => item.id)).toEqual([
        createdEarly.id,
        createdSameDay.id,
        createdLate.id,
      ]);

      // Empty patch is a safe no-op returning current hydrated item
      const unchanged = updateRecurringItem(wsA, createdEarly.id, {});
      expect(unchanged).toEqual(createdEarly);

      // Update mutates fields and re-hydrates new Account/Category names
      const updated = updateRecurringItem(wsA, createdEarly.id, {
        name: 'Alpha Fiber',
        accountId: a.checking.id,
        categoryId: a.salary.id,
        amountCents: 9000,
        cadence: 'quarterly',
        nextDueDate: '2026-06-01',
        isActive: true,
      });
      expect(updated.name).toBe('Alpha Fiber');
      expect(updated.accountId).toBe(a.checking.id);
      expect(updated.accountName).toBe(a.checking.name);
      expect(updated.categoryId).toBe(a.salary.id);
      expect(updated.categoryName).toBe(a.salary.name);
      expect(updated.amountCents).toBe(9000);
      expect(updated.cadence).toBe('quarterly');
      expect(updated.nextDueDate).toBe('2026-06-01');
      expect(updated.isActive).toBe(true);

      // Delete removes item and returns confirmation
      expect(deleteRecurringItem(wsA, createdSameDay.id)).toEqual({
        deleted: true,
        id: createdSameDay.id,
      });
      expect(listRecurringItems(wsA).map((item) => item.id)).toEqual([
        createdLate.id,
        createdEarly.id,
      ]);
    });

    it('rejects missing and cross-Member Account, Category, and Recurring item IDs with NOT_FOUND', () => {
      const existing = createRecurringItem(wsA, {
        name: 'Internet',
        payeePattern: 'comcast',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -8000,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
        isActive: true,
      });

      // Create with nonexistent or cross-Member Account
      const badAccErr = expectRecurringError(
        () =>
          createRecurringItem(wsA, {
            name: 'Bad Account',
            payeePattern: 'bad',
            accountId: 'nonexistent-account',
            categoryId: a.utilities.id,
            amountCents: -1000,
            cadence: 'monthly',
            nextDueDate: '2026-03-15',
            isActive: true,
          }),
        'NOT_FOUND',
      );
      expect(badAccErr.message).toBe('Account not found');

      expectRecurringError(
        () =>
          createRecurringItem(wsA, {
            name: 'Cross-Member Account',
            payeePattern: 'bad',
            accountId: b.checking.id,
            categoryId: a.utilities.id,
            amountCents: -1000,
            cadence: 'monthly',
            nextDueDate: '2026-03-15',
            isActive: true,
          }),
        'NOT_FOUND',
      );

      // Create with nonexistent or cross-Member Category
      const badCatErr = expectRecurringError(
        () =>
          createRecurringItem(wsA, {
            name: 'Bad Category',
            payeePattern: 'bad',
            accountId: a.checking.id,
            categoryId: 'nonexistent-category',
            amountCents: -1000,
            cadence: 'monthly',
            nextDueDate: '2026-03-15',
            isActive: true,
          }),
        'NOT_FOUND',
      );
      expect(badCatErr.message).toBe('Category not found');

      expectRecurringError(
        () =>
          createRecurringItem(wsA, {
            name: 'Cross-Member Category',
            payeePattern: 'bad',
            accountId: a.checking.id,
            categoryId: b.utilities.id,
            amountCents: -1000,
            cadence: 'monthly',
            nextDueDate: '2026-03-15',
            isActive: true,
          }),
        'NOT_FOUND',
      );

      // Update with missing/cross-Member recurring ID, Account, or Category
      expectRecurringError(() => updateRecurringItem(wsA, 'missing-id', { name: 'X' }), 'NOT_FOUND');
      expectRecurringError(() => updateRecurringItem(wsB, existing.id, { name: 'Hacked' }), 'NOT_FOUND');
      expectRecurringError(
        () => updateRecurringItem(wsA, existing.id, { accountId: b.checking.id }),
        'NOT_FOUND',
      );
      expectRecurringError(
        () => updateRecurringItem(wsA, existing.id, { categoryId: b.utilities.id }),
        'NOT_FOUND',
      );

      // Delete with missing or cross-Member recurring ID
      expectRecurringError(() => deleteRecurringItem(wsA, 'missing-id'), 'NOT_FOUND');
      expectRecurringError(() => deleteRecurringItem(wsB, existing.id), 'NOT_FOUND');

      // Nothing was corrupted by failed calls
      expect(listRecurringItems(wsA)).toEqual([existing]);
    });
  });

  describe('logOccurrence', () => {
    it('atomically inserts a hydrated transaction and advances nextDueDate across all cadences with month-end and leap-year clamping', () => {
      const cases: Array<{
        id: string;
        cadence: RecurringCadence;
        startDue: string;
        expectedNextDue: string;
      }> = [
        { id: 'rec-monthly-nonleap', cadence: 'monthly', startDue: '2026-01-31', expectedNextDue: '2026-02-28' },
        { id: 'rec-monthly-leap', cadence: 'monthly', startDue: '2024-01-31', expectedNextDue: '2024-02-29' },
        { id: 'rec-yearly-leap', cadence: 'yearly', startDue: '2024-02-29', expectedNextDue: '2025-02-28' },
        { id: 'rec-quarterly-clamp', cadence: 'quarterly', startDue: '2026-01-31', expectedNextDue: '2026-04-30' },
        { id: 'rec-weekly', cadence: 'weekly', startDue: '2026-03-01', expectedNextDue: '2026-03-08' },
        { id: 'rec-biweekly', cadence: 'biweekly', startDue: '2026-03-01', expectedNextDue: '2026-03-15' },
      ];

      for (const tc of cases) {
        createRecurring(wsA, {
          id: tc.id,
          name: `Bill ${tc.cadence}`,
          accountId: a.checking.id,
          categoryId: a.utilities.id,
          amountCents: -5000,
          cadence: tc.cadence,
          nextDueDate: tc.startDue,
        });

        const result = logOccurrence(wsA, tc.id);

        expect(result.recurringItem.nextDueDate).toBe(tc.expectedNextDue);
        expect(result.recurringItem.accountName).toBe(a.checking.name);
        expect(result.recurringItem.categoryName).toBe(a.utilities.name);

        expect(result.transaction.date).toBe(tc.startDue);
        expect(result.transaction.amountCents).toBe(-5000);
        expect(result.transaction.payee).toBe(`Bill ${tc.cadence}`);
        expect(result.transaction.notes).toBeNull();
        expect(result.transaction.accountId).toBe(a.checking.id);
        expect(result.transaction.accountName).toBe(a.checking.name);
        expect(result.transaction.categoryId).toBe(a.utilities.id);
        expect(result.transaction.categoryName).toBe(a.utilities.name);
        expect(result.transaction.recurringItemId).toBe(tc.id);
        expect(result.transaction.isTransfer).toBe(false);

        const persistedRec = wsA.findById(recurringItems, tc.id)!;
        expect(persistedRec.nextDueDate).toBe(tc.expectedNextDue);

        const persistedTx = wsA.findById(transactions, result.transaction.id);
        expect(persistedTx).toBeDefined();
      }
    });

    it('supports optional date, amountCents, and notes overrides while advancing from scheduled nextDueDate', () => {
      createRecurring(wsA, {
        id: 'rec-override',
        name: 'Electric Utility',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -12000,
        cadence: 'monthly',
        nextDueDate: '2026-03-10',
      });

      const result = logOccurrence(wsA, 'rec-override', {
        date: '2026-03-12',
        amountCents: -13450,
        notes: 'Winter heating spike',
      });

      expect(result.transaction.date).toBe('2026-03-12');
      expect(result.transaction.amountCents).toBe(-13450);
      expect(result.transaction.notes).toBe('Winter heating spike');
      expect(result.recurringItem.nextDueDate).toBe('2026-04-10');
    });

    it('rejects missing and cross-Member recurring items with NOT_FOUND without mutating the ledger', () => {
      createRecurring(wsB, {
        id: 'rec-member-b',
        name: 'B Rent',
        accountId: b.checking.id,
        categoryId: b.utilities.id,
        amountCents: -150000,
        cadence: 'monthly',
        nextDueDate: '2026-03-01',
      });

      expectRecurringError(() => logOccurrence(wsA, 'nonexistent-id'), 'NOT_FOUND');
      expectRecurringError(() => logOccurrence(wsA, 'rec-member-b'), 'NOT_FOUND');

      expect(wsA.findAll(transactions)).toHaveLength(0);
      expect(wsB.findAll(transactions)).toHaveLength(0);
      expect(wsB.findById(recurringItems, 'rec-member-b')!.nextDueDate).toBe('2026-03-01');
    });
  });

  describe('matchImportCandidates (dry-run preview matching)', () => {
    it('enforces account, direction, case-insensitive payee, cadence window boundaries, 15% amount tolerance, active flag, and Member isolation with zero DB writes', () => {
      createRecurring(wsA, {
        id: 'rec-monthly',
        name: 'Internet',
        payeePattern: 'Comcast',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -10000,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
        isActive: true,
      });
      createRecurring(wsA, {
        id: 'rec-weekly',
        name: 'Weekly Coffee',
        payeePattern: 'Blue Bottle',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -1000,
        cadence: 'weekly',
        nextDueDate: '2026-03-15',
        isActive: true,
      });
      createRecurring(wsA, {
        id: 'rec-biweekly',
        name: 'Paycheck',
        payeePattern: 'Acme Payroll',
        accountId: a.checking.id,
        categoryId: a.salary.id,
        amountCents: 250000,
        cadence: 'biweekly',
        nextDueDate: '2026-03-15',
        isActive: true,
      });
      createRecurring(wsA, {
        id: 'rec-inactive',
        name: 'Old Gym',
        payeePattern: 'Equinox',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -20000,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
        isActive: false,
      });
      createRecurring(wsB, {
        id: 'rec-other-member',
        name: 'Other Member Internet',
        payeePattern: 'OtherISP',
        accountId: b.checking.id,
        categoryId: b.utilities.id,
        amountCents: -10000,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
        isActive: true,
      });

      const matches = matchImportCandidates(wsA, [
        // 0: Exact boundary for monthly (10 days after, +15% amount, case-insensitive payee)
        { accountId: a.checking.id, date: '2026-03-25', payee: 'COMCAST CABLE #441', amountCents: -11500 },
        // 1: Monthly outside 10-day window (11 days) -> null
        { accountId: a.checking.id, date: '2026-03-26', payee: 'COMCAST CABLE #441', amountCents: -10000 },
        // 2: Monthly outside 15% tolerance (16%) -> null
        { accountId: a.checking.id, date: '2026-03-15', payee: 'COMCAST CABLE #441', amountCents: -11600 },
        // 3: Wrong account -> null
        { accountId: a.savings.id, date: '2026-03-15', payee: 'COMCAST CABLE #441', amountCents: -10000 },
        // 4: Wrong direction (positive inflow vs negative expense) -> null
        { accountId: a.checking.id, date: '2026-03-15', payee: 'COMCAST REFUND', amountCents: 10000 },
        // 5: Weekly within 3-day window -> match
        { accountId: a.checking.id, date: '2026-03-18', payee: 'blue bottle coffee', amountCents: -1000 },
        // 6: Weekly outside 3-day window (4 days) -> null
        { accountId: a.checking.id, date: '2026-03-19', payee: 'blue bottle coffee', amountCents: -1000 },
        // 7: Biweekly income within 6-day window -> match
        { accountId: a.checking.id, date: '2026-03-09', payee: 'ACME PAYROLL DIRECT DEP', amountCents: 250000 },
        // 8: Biweekly outside 6-day window (7 days) -> null
        { accountId: a.checking.id, date: '2026-03-08', payee: 'ACME PAYROLL DIRECT DEP', amountCents: 250000 },
        // 9: Inactive recurring item -> null
        { accountId: a.checking.id, date: '2026-03-15', payee: 'EQUINOX FITNESS', amountCents: -20000 },
        // 10: Other Member's recurring item -> null
        { accountId: a.checking.id, date: '2026-03-15', payee: 'OtherISP Billing', amountCents: -10000 },
      ]);

      expect(matches[0]).toEqual({ id: 'rec-monthly', name: 'Internet', categoryId: a.utilities.id });
      expect(matches[1]).toBeNull();
      expect(matches[2]).toBeNull();
      expect(matches[3]).toBeNull();
      expect(matches[4]).toBeNull();
      expect(matches[5]).toEqual({ id: 'rec-weekly', name: 'Weekly Coffee', categoryId: a.utilities.id });
      expect(matches[6]).toBeNull();
      expect(matches[7]).toEqual({ id: 'rec-biweekly', name: 'Paycheck', categoryId: a.salary.id });
      expect(matches[8]).toBeNull();
      expect(matches[9]).toBeNull();
      expect(matches[10]).toBeNull();

      // Dry run: zero DB mutations
      expect(wsA.findById(recurringItems, 'rec-monthly')!.nextDueDate).toBe('2026-03-15');
      expect(wsA.findAll(transactions)).toHaveLength(0);
    });
  });

  describe('reconcileImport', () => {
    it('advances nextDueDate chronologically for reverse-chronological multi-period imports and skips out-of-window rows', () => {
      createRecurring(wsA, {
        id: 'rec-sub',
        name: 'Cloud Storage',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        amountCents: -1000,
        cadence: 'monthly',
        nextDueDate: '2026-01-31',
      });

      // Passed in reverse-chronological order, plus a historical out-of-window row from 2025
      wsA.transaction((tx) => {
        reconcileImport(tx, [
          { date: '2026-03-01', recurringItemId: 'rec-sub' }, // within 10d of 2026-02-28 once Jan advances
          { date: '2026-01-30', recurringItemId: 'rec-sub' }, // within 10d of 2026-01-31 -> advances to 2026-02-28
          { date: '2025-11-30', recurringItemId: 'rec-sub' }, // historical out-of-window -> no advance
          { date: '2026-02-15', recurringItemId: null },
        ]);
      });

      expect(wsA.findById(recurringItems, 'rec-sub')!.nextDueDate).toBe('2026-03-28');
    });

    it('rolls back due-date updates when the surrounding workspace transaction fails and ignores cross-Member IDs', () => {
      createRecurring(wsA, {
        id: 'rec-atomic',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
      });
      createRecurring(wsB, {
        id: 'rec-b-only',
        accountId: b.checking.id,
        categoryId: b.utilities.id,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
      });

      expect(() =>
        wsA.transaction((tx) => {
          reconcileImport(tx, [{ date: '2026-03-15', recurringItemId: 'rec-atomic' }]);
          throw new Error('Simulated import failure');
        }),
      ).toThrow('Simulated import failure');

      expect(wsA.findById(recurringItems, 'rec-atomic')!.nextDueDate).toBe('2026-03-15');

      // Cross-member recurringItemId passed into wsA is ignored
      wsA.transaction((tx) => {
        reconcileImport(tx, [{ date: '2026-03-15', recurringItemId: 'rec-b-only' }]);
      });
      expect(wsB.findById(recurringItems, 'rec-b-only')!.nextDueDate).toBe('2026-03-15');
    });
  });

  describe('listUpcoming', () => {
    it('returns hydrated active items due on or before the end of the selected month, ordered by due date then name, isolated per Member', () => {
      createRecurring(wsA, {
        id: 'rec-overdue',
        name: 'Overdue Water',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        nextDueDate: '2026-02-20',
      });
      createRecurring(wsA, {
        id: 'rec-same-day-b',
        name: 'Zebra Insurance',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        nextDueDate: '2026-03-10',
      });
      createRecurring(wsA, {
        id: 'rec-same-day-a',
        name: 'Alpha Internet',
        accountId: a.savings.id,
        categoryId: a.utilities.id,
        nextDueDate: '2026-03-10',
      });
      createRecurring(wsA, {
        id: 'rec-future',
        name: 'April Tax',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        nextDueDate: '2026-04-01',
      });
      createRecurring(wsA, {
        id: 'rec-paused',
        name: 'Paused Streaming',
        accountId: a.checking.id,
        categoryId: a.utilities.id,
        nextDueDate: '2026-03-05',
        isActive: false,
      });
      createRecurring(wsB, {
        id: 'rec-other-member-upcoming',
        name: 'Member B Bill',
        accountId: b.checking.id,
        categoryId: b.utilities.id,
        nextDueDate: '2026-03-05',
      });

      const upcoming = listUpcoming(wsA, '2026-03');

      expect(upcoming.map((r) => r.id)).toEqual([
        'rec-overdue',
        'rec-same-day-a',
        'rec-same-day-b',
      ]);
      expect(upcoming[0].accountName).toBe(a.checking.name);
      expect(upcoming[0].categoryName).toBe(a.utilities.name);
      expect(upcoming[1].accountName).toBe(a.savings.name);
    });
  });
});
