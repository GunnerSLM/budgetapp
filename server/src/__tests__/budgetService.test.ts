import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { currentYearMonth } from '@budgetapp/shared';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { accounts, members } from '../db/schema.js';
import {
  BudgetError,
  budgetErrorStatus,
  clearMonthlyBudgetOverride,
  computeMonthlyBudget,
  createCategory,
  createCategoryGroup,
  deleteCategory,
  deleteCategoryGroup,
  listCategoryGroups,
  setMonthlyBudgetOverride,
  updateCategory,
  updateCategoryGroup,
} from '../services/budgetService.js';
import { createTransaction, deleteTransaction } from '../services/ledgerService.js';
import { createMemberWorkspace, type MemberWorkspace } from '../services/memberWorkspace.js';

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

function expectBudgetError(fn: () => unknown, code: BudgetError['code']): BudgetError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BudgetError);
    expect((err as BudgetError).code).toBe(code);
    return err as BudgetError;
  }
  throw new Error(`Expected BudgetError(${code}), but no error was thrown`);
}

describe('Budget & Categories module (MemberWorkspace seam)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let wsA: MemberWorkspace;
  let wsB: MemberWorkspace;

  beforeEach(() => {
    const created = createDatabase(':memory:');
    sqlite = created.sqlite;
    db = created.db;

    insertMember(db, 'member-a', 'owner');
    insertMember(db, 'member-b', 'member');

    wsA = createMemberWorkspace(db, 'member-a');
    wsB = createMemberWorkspace(db, 'member-b');
  });

  afterEach(() => {
    sqlite.close();
  });

  it('manages category group lifecycle with ordering, empty-patch no-op, and Member isolation', () => {
    expect(budgetErrorStatus(new BudgetError('VALIDATION', 'bad'))).toBe(400);
    expect(budgetErrorStatus(new BudgetError('NOT_FOUND', 'missing'))).toBe(404);
    expect(budgetErrorStatus(new BudgetError('CONFLICT', 'conflict'))).toBe(409);

    const gZebra = createCategoryGroup(wsA, { name: 'Zebra', kind: 'expense', sortOrder: 1 });
    const gAlpha = createCategoryGroup(wsA, { name: 'Alpha', kind: 'expense', sortOrder: 1 });
    const gIncome = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    createCategoryGroup(wsB, { name: 'Other Member Group', kind: 'expense', sortOrder: 0 });

    expect(gZebra.categories).toEqual([]);

    const listedA = listCategoryGroups(wsA);
    expect(listedA.map((g) => g.name)).toEqual(['Income', 'Alpha', 'Zebra']);
    expect(listedA.every((g) => g.categories.length === 0)).toBe(true);

    // Empty patch is a no-op returning existing group
    const unchanged = updateCategoryGroup(wsA, gAlpha.id, {});
    expect(unchanged.name).toBe('Alpha');

    // Update name and sortOrder
    const updated = updateCategoryGroup(wsA, gZebra.id, { name: 'Bills', sortOrder: 0 });
    expect(updated.name).toBe('Bills');
    expect(updated.sortOrder).toBe(0);

    // Missing or cross-member group -> NOT_FOUND
    expectBudgetError(() => updateCategoryGroup(wsA, 'non-existent', { name: 'X' }), 'NOT_FOUND');
    expectBudgetError(() => updateCategoryGroup(wsB, gAlpha.id, { name: 'Hijack' }), 'NOT_FOUND');
    expectBudgetError(() => deleteCategoryGroup(wsA, 'non-existent'), 'NOT_FOUND');
    expectBudgetError(() => deleteCategoryGroup(wsB, gAlpha.id), 'NOT_FOUND');

    // Delete group
    const deleted = deleteCategoryGroup(wsA, gAlpha.id);
    expect(deleted).toEqual({ deleted: true, id: gAlpha.id });
    expect(listCategoryGroups(wsA).map((g) => g.name)).toEqual(['Bills', 'Income']);
  });

  it('manages category lifecycle, archive filtering, FK ownership, and rollover start-month defaulting', () => {
    const grpA1 = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 0 });
    const grpA2 = createCategoryGroup(wsA, { name: 'Fun', kind: 'expense', sortOrder: 1 });
    const grpB = createCategoryGroup(wsB, { name: 'B Living', kind: 'expense', sortOrder: 0 });

    // Creating in missing or cross-member group -> NOT_FOUND
    expectBudgetError(
      () =>
        createCategory(wsA, {
          groupId: 'missing-group',
          name: 'Bad',
          defaultMonthlyLimitCents: 1000,
          rolloverEnabled: false,
        }),
      'NOT_FOUND',
    );
    expectBudgetError(
      () =>
        createCategory(wsA, {
          groupId: grpB.id,
          name: 'Cross Member',
          defaultMonthlyLimitCents: 1000,
          rolloverEnabled: false,
        }),
      'NOT_FOUND',
    );

    const expectedMonth = currentYearMonth();

    // Rollover enabled without start month defaults to currentYearMonth()
    const autoRollover = createCategory(wsA, {
      groupId: grpA1.id,
      name: 'Travel',
      defaultMonthlyLimitCents: 20000,
      rolloverEnabled: true,
      sortOrder: 2,
    });
    expect(autoRollover.rolloverStartMonth).toBe(expectedMonth);

    // Explicit rolloverStartMonth is preserved
    const explicitRollover = createCategory(wsA, {
      groupId: grpA1.id,
      name: 'Car Fund',
      defaultMonthlyLimitCents: 15000,
      rolloverEnabled: true,
      rolloverStartMonth: '2025-06',
      sortOrder: 1,
    });
    expect(explicitRollover.rolloverStartMonth).toBe('2025-06');

    // Rollover disabled leaves start month null
    const standard = createCategory(wsA, {
      groupId: grpA1.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    expect(standard.rolloverStartMonth).toBeNull();

    // Empty patch is a no-op returning existing category
    const unchanged = updateCategory(wsA, standard.id, {});
    expect(unchanged.name).toBe('Groceries');

    // Enabling rollover on update without start month defaults to currentYearMonth()
    const enabledRollover = updateCategory(wsA, standard.id, { rolloverEnabled: true });
    expect(enabledRollover.rolloverEnabled).toBe(true);
    expect(enabledRollover.rolloverStartMonth).toBe(expectedMonth);

    // Updating another field when rollover already has a start month preserves existing start month
    const renamed = updateCategory(wsA, explicitRollover.id, { name: 'Auto Fund' });
    expect(renamed.rolloverStartMonth).toBe('2025-06');

    // Moving category to valid group succeeds; moving to cross-member/missing group -> NOT_FOUND
    const moved = updateCategory(wsA, autoRollover.id, { groupId: grpA2.id });
    expect(moved.groupId).toBe(grpA2.id);

    expectBudgetError(() => updateCategory(wsA, standard.id, { groupId: grpB.id }), 'NOT_FOUND');
    expectBudgetError(() => updateCategory(wsA, standard.id, { groupId: 'no-such' }), 'NOT_FOUND');
    expectBudgetError(() => updateCategory(wsB, standard.id, { name: 'Hijack' }), 'NOT_FOUND');
    expectBudgetError(() => updateCategory(wsA, 'no-such', { name: 'Missing' }), 'NOT_FOUND');

    // Archiving hides from default listCategoryGroups, shown with includeArchived: true
    updateCategory(wsA, explicitRollover.id, { isArchived: true });

    const activeTree = listCategoryGroups(wsA);
    expect(activeTree[0].categories.map((c) => c.name)).toEqual(['Groceries']);
    expect(activeTree[1].categories.map((c) => c.name)).toEqual(['Travel']);

    const fullTree = listCategoryGroups(wsA, { includeArchived: true });
    expect(fullTree[0].categories.map((c) => c.name)).toEqual(['Groceries', 'Auto Fund']);
  });

  it('blocks deleting categories or category groups referenced by split transactions with CONFLICT', () => {
    const checking = wsA.insert(accounts, {
      id: 'a-checking',
      name: 'Checking',
      type: 'checking',
      openingBalanceCents: 100000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const grp = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 0 });
    const groceries = createCategory(wsA, {
      groupId: grp.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: false,
    });
    const household = createCategory(wsA, {
      groupId: grp.id,
      name: 'Household',
      defaultMonthlyLimitCents: 20000,
      rolloverEnabled: false,
    });

    const splitTx = createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-03-10',
      payee: 'Target',
      amountCents: -10000,
      splits: [
        { categoryId: groceries.id, amountCents: -6000 },
        { categoryId: household.id, amountCents: -4000 },
      ],
    });
    const splitId = 'id' in splitTx ? splitTx.id : splitTx.transaction.id;

    // Deleting referenced category or its group -> CONFLICT suggesting archiving
    const catErr = expectBudgetError(() => deleteCategory(wsA, groceries.id), 'CONFLICT');
    expect(catErr.message).toMatch(/Archive/i);

    const grpErr = expectBudgetError(() => deleteCategoryGroup(wsA, grp.id), 'CONFLICT');
    expect(grpErr.message).toMatch(/Archive/i);

    // Cross-member / missing category delete -> NOT_FOUND
    expectBudgetError(() => deleteCategory(wsB, groceries.id), 'NOT_FOUND');
    expectBudgetError(() => deleteCategory(wsA, 'missing-cat'), 'NOT_FOUND');

    // Once split transaction is removed, deletion succeeds
    deleteTransaction(wsA, splitId);
    expect(deleteCategory(wsA, groceries.id)).toEqual({ deleted: true, id: groceries.id });
    expect(deleteCategoryGroup(wsA, grp.id)).toEqual({ deleted: true, id: grp.id });
    expect(listCategoryGroups(wsA)).toEqual([]);
  });

  it('upserts, applies-to-default, and clears monthly budget overrides with month & ownership validation', () => {
    const grp = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 0 });
    const groceries = createCategory(wsA, {
      groupId: grp.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: false,
    });

    // Invalid month format -> VALIDATION
    expectBudgetError(() => computeMonthlyBudget(wsA, '2026-13'), 'VALIDATION');
    expectBudgetError(
      () =>
        setMonthlyBudgetOverride(wsA, 'bad-month', groceries.id, {
          limitCents: 60000,
          applyToDefault: false,
        }),
      'VALIDATION',
    );
    expectBudgetError(() => clearMonthlyBudgetOverride(wsA, '2026-00', groceries.id), 'VALIDATION');

    // Missing or cross-member category -> NOT_FOUND
    expectBudgetError(
      () =>
        setMonthlyBudgetOverride(wsB, '2026-03', groceries.id, {
          limitCents: 60000,
          applyToDefault: false,
        }),
      'NOT_FOUND',
    );
    expectBudgetError(
      () => clearMonthlyBudgetOverride(wsB, '2026-03', groceries.id),
      'NOT_FOUND',
    );
    expectBudgetError(
      () =>
        setMonthlyBudgetOverride(wsA, '2026-03', 'missing-cat', {
          limitCents: 60000,
          applyToDefault: false,
        }),
      'NOT_FOUND',
    );

    // Insert month-specific override (applyToDefault: false)
    const afterInsert = setMonthlyBudgetOverride(wsA, '2026-03', groceries.id, {
      limitCents: 65000,
      applyToDefault: false,
    });
    const catInsert = afterInsert.groups[0].categories[0];
    expect(catInsert.limitCents).toBe(65000);
    expect(catInsert.defaultMonthlyLimitCents).toBe(50000);
    expect(catInsert.isMonthOverride).toBe(true);

    // Update existing month-specific override
    const afterUpdate = setMonthlyBudgetOverride(wsA, '2026-03', groceries.id, {
      limitCents: 70000,
      applyToDefault: false,
    });
    expect(afterUpdate.groups[0].categories[0].limitCents).toBe(70000);
    expect(afterUpdate.groups[0].categories[0].isMonthOverride).toBe(true);

    // Next month still uses default
    const nextMonth = computeMonthlyBudget(wsA, '2026-04');
    expect(nextMonth.groups[0].categories[0].limitCents).toBe(50000);
    expect(nextMonth.groups[0].categories[0].isMonthOverride).toBe(false);

    // applyToDefault: true atomically updates default AND removes the month override
    const afterApplyDefault = setMonthlyBudgetOverride(wsA, '2026-03', groceries.id, {
      limitCents: 55000,
      applyToDefault: true,
    });
    const catDefault = afterApplyDefault.groups[0].categories[0];
    expect(catDefault.limitCents).toBe(55000);
    expect(catDefault.defaultMonthlyLimitCents).toBe(55000);
    expect(catDefault.isMonthOverride).toBe(false);
    expect(computeMonthlyBudget(wsA, '2026-04').groups[0].categories[0].limitCents).toBe(55000);

    // Add override again then clear it
    setMonthlyBudgetOverride(wsA, '2026-03', groceries.id, {
      limitCents: 80000,
      applyToDefault: false,
    });
    const afterClear = clearMonthlyBudgetOverride(wsA, '2026-03', groceries.id);
    expect(afterClear.groups[0].categories[0].limitCents).toBe(55000);
    expect(afterClear.groups[0].categories[0].isMonthOverride).toBe(false);
  });

  it('computes monthly budgets with rollovers, splits, refunds, transfers excluded, archived totals, and Member isolation', () => {
    const checkingA = wsA.insert(accounts, {
      id: 'a-checking',
      name: 'Checking',
      type: 'checking',
      openingBalanceCents: 500000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const savingsA = wsA.insert(accounts, {
      id: 'a-savings',
      name: 'Savings',
      type: 'savings',
      openingBalanceCents: 100000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const checkingB = wsB.insert(accounts, {
      id: 'b-checking',
      name: 'B Checking',
      type: 'checking',
      openingBalanceCents: 500000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const incGroup = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    const expGroup = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 1 });
    const grpB = createCategoryGroup(wsB, { name: 'B Living', kind: 'expense', sortOrder: 0 });

    const salary = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 500000,
      rolloverEnabled: false,
    });
    const groceries = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 40000,
      rolloverEnabled: false,
    });
    const travel = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Travel',
      defaultMonthlyLimitCents: 20000,
      rolloverEnabled: true,
      rolloverStartMonth: '2026-01',
    });
    const oldCat = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Legacy',
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
    });
    const catB = createCategory(wsB, {
      groupId: grpB.id,
      name: 'B Groceries',
      defaultMonthlyLimitCents: 99900,
      rolloverEnabled: false,
    });

    // Jan 2026: overspend Travel (25000 > 20000) -> carryover into Feb must floor at 0
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-01-15',
      payee: 'Airline',
      amountCents: -25000,
      categoryId: travel.id,
    });

    // Feb 2026: spend 5000 on Travel (limit 20000) -> carryover into Mar is 15000
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-02-10',
      payee: 'Train',
      amountCents: -5000,
      categoryId: travel.id,
    });

    // Mar 2026 transactions:
    // - Salary income: +520000
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-03-01',
      payee: 'Employer',
      amountCents: 520000,
      categoryId: salary.id,
    });
    // - Split transaction: -10000 Groceries + -5000 Travel
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-03-05',
      payee: 'Multi-store',
      amountCents: -15000,
      splits: [
        { categoryId: groceries.id, amountCents: -10000 },
        { categoryId: travel.id, amountCents: -5000 },
      ],
    });
    // - Refund on Groceries: +2000 (net Groceries spent = 8000)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-03-06',
      payee: 'Grocery Refund',
      amountCents: 2000,
      categoryId: groceries.id,
    });
    // - Transfer between checking and savings (excluded from budget & income)
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: checkingA.id,
      toAccountId: savingsA.id,
      date: '2026-03-07',
      payee: 'To Savings',
      amountCents: 50000,
    });
    // - Spend on Legacy then archive it (should still count in totalSpentCents)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-03-08',
      payee: 'Legacy Vendor',
      amountCents: -3000,
      categoryId: oldCat.id,
    });
    updateCategory(wsA, oldCat.id, { isArchived: true });
    // - Uncategorized expense: -1500
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-03-09',
      payee: 'Corner Shop',
      amountCents: -1500,
      categoryId: null,
    });
    // - Member B spend (must not affect Member A)
    createTransaction(wsB, {
      kind: 'standard',
      accountId: checkingB.id,
      date: '2026-03-09',
      payee: 'B Store',
      amountCents: -90000,
      categoryId: catB.id,
    });

    const mar = computeMonthlyBudget(wsA, '2026-03');
    expect(mar.month).toBe('2026-03');

    const livingGroup = mar.groups.find((g) => g.id === expGroup.id)!;
    // Archived category omitted from active rows
    expect(livingGroup.categories.map((c) => c.name).sort()).toEqual(['Groceries', 'Travel']);

    const marGroceries = livingGroup.categories.find((c) => c.id === groceries.id)!;
    expect(marGroceries.spentCents).toBe(8000);
    expect(marGroceries.remainingCents).toBe(32000);

    const marTravel = livingGroup.categories.find((c) => c.id === travel.id)!;
    expect(marTravel.carryoverCents).toBe(15000);
    expect(marTravel.effectiveLimitCents).toBe(35000);
    expect(marTravel.spentCents).toBe(5000);
    expect(marTravel.remainingCents).toBe(30000);

    // Summary totals include archived (3000) + uncategorized (1500) + active (8000 + 5000) = 17500
    expect(mar.summary.totalIncomeCents).toBe(520000);
    expect(mar.summary.totalBudgetedCents).toBe(60000);
    expect(mar.summary.totalCarryoverCents).toBe(15000);
    expect(mar.summary.totalEffectiveBudgetCents).toBe(75000);
    expect(mar.summary.totalSpentCents).toBe(17500);
    expect(mar.summary.uncategorizedExpenseCents).toBe(1500);
    expect(mar.summary.totalRemainingCents).toBe(75000 - 17500);
  });
});
