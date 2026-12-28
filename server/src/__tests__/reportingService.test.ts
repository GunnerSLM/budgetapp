import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { accounts, members, recurringItems } from '../db/schema.js';
import {
  computeMonthlyBudget,
  createCategory,
  createCategoryGroup,
  updateCategory,
} from '../services/budgetService.js';
import { createTransaction } from '../services/ledgerService.js';
import { createMemberWorkspace, type MemberWorkspace } from '../services/memberWorkspace.js';
import {
  ReportingError,
  reportingErrorStatus,
  computeOverview,
  computeTrends,
} from '../services/reportingService.js';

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

function createAccount(ws: MemberWorkspace, name: string, openingBalanceCents = 500000) {
  return ws.insert(accounts, {
    id: `acc-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    type: 'checking',
    openingBalanceCents,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
}

function expectReportingError(fn: () => unknown, code: ReportingError['code']): ReportingError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ReportingError);
    expect((err as ReportingError).code).toBe(code);
    return err as ReportingError;
  }
  throw new Error(`Expected ReportingError(${code}), but no error was thrown`);
}

describe('Reporting & Cashflow module (MemberWorkspace seam)', () => {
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

  it('validates month parameters with ReportingError', () => {
    expect(reportingErrorStatus(new ReportingError('VALIDATION', 'bad'))).toBe(400);

    expectReportingError(() => computeOverview(wsA, '2026-13'), 'VALIDATION');
    expectReportingError(() => computeOverview(wsA, 'not-a-month'), 'VALIDATION');
    expectReportingError(() => computeOverview(wsA, ''), 'VALIDATION');
    expectReportingError(() => computeTrends(wsA, 6, '2026-00'), 'VALIDATION');
    expectReportingError(() => computeTrends(wsA, 3, '2026-06'), 'VALIDATION');
    expectReportingError(() => computeTrends(wsA, '9', '2026-06'), 'VALIDATION');
    expectReportingError(() => computeTrends(wsA, '', '2026-06'), 'VALIDATION');

    expect(computeTrends(wsA, '6', '2026-06').months).toBe(6);
    expect(computeTrends(wsA, '12', '2026-06').months).toBe(12);
    expect(computeTrends(wsA, undefined, '2026-06').months).toBe(6);
  });

  it('computes overview attention-ranking (including zero-limit overspend priority, tie-breaks, top-6 cap), net cashflow, recent transactions, upcoming recurring, and Member isolation', () => {
    const checkingA = createAccount(wsA, 'Checking A');
    const checkingB = createAccount(wsB, 'Checking B');

    const incGroup = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    const expGroup = createCategoryGroup(wsA, { name: 'Expenses', kind: 'expense', sortOrder: 1 });
    const salary = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 500000,
      rolloverEnabled: false,
      sortOrder: 0,
    });

    // 8 expense categories to test ranking, zero-limit overspend (ratio = 2), tie-breaks, and top-6 cap
    const extremeOverspend = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Extreme Overspend', // spent 250 / limit 100 => ratio 2.5
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const zeroLimitHigh = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Zero Limit High', // spent 80 / limit 0 => ratio 2.0 (tie-break higher spent)
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 1,
    });
    const zeroLimitLow = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Zero Limit Low', // spent 20 / limit 0 => ratio 2.0 (tie-break lower spent)
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 2,
    });
    const moderateOverspend = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Moderate Overspend', // spent 150 / limit 100 => ratio 1.5
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 3,
    });
    const fullSpent = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Full Spent', // spent 100 / limit 100 => ratio 1.0
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 4,
    });
    const halfSpent = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Half Spent', // spent 50 / limit 100 => ratio 0.5
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 5,
    });
    const lowSpent = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Low Spent', // spent 10 / limit 100 => ratio 0.1 (should be cut off by top 6)
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 6,
    });
    // Inactive category (limit 0, spent 0) should be excluded entirely
    createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Unused Zero',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 7,
    });

    // Member B data must not leak into Member A's overview
    const expGroupB = createCategoryGroup(wsB, { name: 'B Exp', kind: 'expense', sortOrder: 0 });
    const catB = createCategory(wsB, {
      groupId: expGroupB.id,
      name: 'Member B Expense',
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    createTransaction(wsB, {
      kind: 'standard',
      accountId: checkingB.id,
      date: '2026-06-10',
      payee: 'B Store',
      amountCents: -99900,
      categoryId: catB.id,
    });

    // Member A transactions in 2026-06
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-01',
      payee: 'Employer',
      amountCents: 400000,
      categoryId: salary.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-02',
      payee: 'Extreme',
      amountCents: -25000,
      categoryId: extremeOverspend.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-03',
      payee: 'Zero High',
      amountCents: -8000,
      categoryId: zeroLimitHigh.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-04',
      payee: 'Zero Low',
      amountCents: -2000,
      categoryId: zeroLimitLow.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-05',
      payee: 'Moderate',
      amountCents: -15000,
      categoryId: moderateOverspend.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-06',
      payee: 'Full',
      amountCents: -10000,
      categoryId: fullSpent.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-07',
      payee: 'Half',
      amountCents: -5000,
      categoryId: halfSpent.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-08',
      payee: 'Low',
      amountCents: -1000,
      categoryId: lowSpent.id,
    });
    // Uncategorized expense (9th transaction in 2026-06 -> recentTransactions capped at 8)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checkingA.id,
      date: '2026-06-09',
      payee: 'Mystery Shop',
      amountCents: -4000,
      categoryId: null,
    });

    // Upcoming recurring item in 2026-06
    wsA.insert(recurringItems, {
      id: 'rec-rent',
      name: 'Rent',
      payeePattern: 'Landlord',
      accountId: checkingA.id,
      categoryId: fullSpent.id,
      amountCents: -150000,
      cadence: 'monthly',
      nextDueDate: '2026-06-25',
      isActive: true,
    });

    const overview = computeOverview(wsA, '2026-06');

    expect(overview.month).toBe('2026-06');
    // Total spent = 250 + 80 + 20 + 150 + 100 + 50 + 10 + 40 = 700.00 (70000)
    expect(overview.summary.incomeCents).toBe(400000);
    expect(overview.summary.spentCents).toBe(70000);
    expect(overview.summary.netCashflowCents).toBe(330000);
    // Budgeted = 5 categories * 100.00 = 500.00 (50000)
    expect(overview.summary.budgetedCents).toBe(50000);
    expect(overview.summary.effectiveBudgetCents).toBe(50000);
    expect(overview.summary.remainingBudgetCents).toBe(-20000);
    expect(overview.summary.uncategorizedCount).toBe(1);

    // Top 6 attention-ranked expense categories
    expect(overview.budgetSnapshot.map((c) => c.name)).toEqual([
      'Extreme Overspend',
      'Zero Limit High',
      'Zero Limit Low',
      'Moderate Overspend',
      'Full Spent',
      'Half Spent',
    ]);

    expect(overview.recentTransactions).toHaveLength(8);
    expect(overview.recentTransactions[0].payee).toBe('Mystery Shop');
    expect(overview.upcomingRecurring).toHaveLength(1);
    expect(overview.upcomingRecurring[0].name).toBe('Rent');
  });

  it('reconciles Budget, Overview, and Trends across archived categories, splits, refunds, uncategorized items, and transfers', () => {
    const checking = createAccount(wsA, 'Checking');
    const savings = createAccount(wsA, 'Savings');

    const incGroup = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    const expGroup = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 1 });

    const salary = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const archivedBonus = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Old Bonus',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 1,
    });
    const groceries = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 40000,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const archivedTravel = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Old Travel',
      defaultMonthlyLimitCents: 20000,
      rolloverEnabled: false,
      sortOrder: 1,
    });

    // Income: salary 3000 + archived bonus 500 + uncategorized income 100 = 3600
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-01',
      payee: 'Employer',
      amountCents: 300000,
      categoryId: salary.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-05',
      payee: 'Bonus',
      amountCents: 50000,
      categoryId: archivedBonus.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-06',
      payee: 'Rebate',
      amountCents: 10000,
      categoryId: null,
    });

    // Expenses:
    // - Split: 120 groceries + 80 archived travel = 200
    // - Refund: +20 groceries => net groceries = 100
    // - Uncategorized expense: 50
    // Total spent = 100 + 80 + 50 = 230 (23000)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-10',
      payee: 'Mixed Store',
      amountCents: -20000,
      splits: [
        { categoryId: groceries.id, amountCents: -12000 },
        { categoryId: archivedTravel.id, amountCents: -8000 },
      ],
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-12',
      payee: 'Grocery Refund',
      amountCents: 2000,
      categoryId: groceries.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-15',
      payee: 'Unknown Expense',
      amountCents: -5000,
      categoryId: null,
    });

    // Transfer must be excluded from all three views
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: checking.id,
      toAccountId: savings.id,
      date: '2026-05-20',
      amountCents: 75000,
    });

    // Archive categories after recording historical activity
    updateCategory(wsA, archivedBonus.id, { isArchived: true });
    updateCategory(wsA, archivedTravel.id, { isArchived: true });

    const budget = computeMonthlyBudget(wsA, '2026-05');
    const overview = computeOverview(wsA, '2026-05');
    const trends = computeTrends(wsA, 6, '2026-05');
    const mayPoint = trends.monthlyCashflow.find((p) => p.month === '2026-05')!;

    // Exact reconciliation across Budget, Overview, and Trends
    expect(budget.summary.totalIncomeCents).toBe(360000);
    expect(budget.summary.totalSpentCents).toBe(23000);
    expect(budget.summary.uncategorizedIncomeCents).toBe(10000);
    expect(budget.summary.uncategorizedExpenseCents).toBe(5000);
    // Archived travel's default limit is NOT included in active budgeted total
    expect(budget.summary.totalBudgetedCents).toBe(40000);

    expect(overview.summary.incomeCents).toBe(budget.summary.totalIncomeCents);
    expect(overview.summary.spentCents).toBe(budget.summary.totalSpentCents);
    expect(overview.summary.netCashflowCents).toBe(337000);

    expect(mayPoint.incomeCents).toBe(budget.summary.totalIncomeCents);
    expect(mayPoint.spentCents).toBe(budget.summary.totalSpentCents);
    expect(mayPoint.netCents).toBe(overview.summary.netCashflowCents);

    // Trends category breakdown includes archived category and uncategorized
    expect(trends.categoryBreakdown.map((item) => item.categoryName)).toEqual([
      'Groceries',
      'Old Travel',
      'Uncategorized',
    ]);
    expect(trends.categoryBreakdown.map((item) => item.totalSpentCents)).toEqual([
      10000,
      8000,
      5000,
    ]);
  });

  it('computes 6-month and 12-month trends windows, averages, savings rate, and null savings rate when income is zero', () => {
    const checking = createAccount(wsA, 'Checking');
    const incGroup = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    const expGroup = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 1 });
    const salary = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const dining = createCategory(wsA, {
      groupId: expGroup.id,
      name: 'Dining',
      defaultMonthlyLimitCents: 30000,
      rolloverEnabled: false,
      sortOrder: 0,
    });

    // Empty window -> null savingsRatePct
    const emptyTrends = computeTrends(wsA, 12, '2026-06');
    expect(emptyTrends.months).toBe(12);
    expect(emptyTrends.startMonth).toBe('2025-07');
    expect(emptyTrends.endMonth).toBe('2026-06');
    expect(emptyTrends.monthlyCashflow).toHaveLength(12);
    expect(emptyTrends.summary.savingsRatePct).toBeNull();
    expect(emptyTrends.categoryBreakdown).toEqual([]);

    // Activity across two months in a 6-month window (2026-01..2026-06)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-01-15',
      payee: 'Employer',
      amountCents: 300000,
      categoryId: salary.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-01-20',
      payee: 'Cafe',
      amountCents: -60000,
      categoryId: dining.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-15',
      payee: 'Employer',
      amountCents: 300000,
      categoryId: salary.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-20',
      payee: 'Bistro',
      amountCents: -90000,
      categoryId: dining.id,
    });

    const trends6 = computeTrends(wsA, 6, '2026-06');
    expect(trends6.startMonth).toBe('2026-01');
    expect(trends6.endMonth).toBe('2026-06');
    expect(trends6.monthlyCashflow).toHaveLength(6);
    expect(trends6.summary.totalIncomeCents).toBe(600000);
    expect(trends6.summary.totalSpentCents).toBe(150000);
    expect(trends6.summary.netSavingsCents).toBe(450000);
    expect(trends6.summary.avgMonthlyIncomeCents).toBe(100000);
    expect(trends6.summary.avgMonthlySpentCents).toBe(25000);
    expect(trends6.summary.savingsRatePct).toBe(75);
    expect(trends6.categoryBreakdown).toHaveLength(1);
    expect(trends6.categoryBreakdown[0].sharePct).toBe(100);
    expect(trends6.categoryBreakdown[0].avgMonthlySpentCents).toBe(25000);
  });
});
