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
import { expectDomainError } from './helpers/expectDomainError.js';
import {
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

  it('validates month parameters with DomainError', () => {
    expectDomainError(() => computeOverview(wsA, '2026-13'), 'VALIDATION');
    expectDomainError(() => computeOverview(wsA, 'not-a-month'), 'VALIDATION');
    expectDomainError(() => computeOverview(wsA, ''), 'VALIDATION');
    expectDomainError(() => computeTrends(wsA, 6, '2026-00'), 'VALIDATION');
    expectDomainError(() => computeTrends(wsA, 3, '2026-06'), 'VALIDATION');
    expectDomainError(() => computeTrends(wsA, '9', '2026-06'), 'VALIDATION');
    expectDomainError(() => computeTrends(wsA, '', '2026-06'), 'VALIDATION');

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

  it('computes cashflowByAccount with 1:1 income/expense/net reconciliation, splits, archived Accounts, exclusions, deterministic sorting, and Member isolation', () => {
    const checking = createAccount(wsA, 'Checking');
    const savings = wsA.insert(accounts, {
      id: 'acc-savings',
      name: 'Savings',
      type: 'savings',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const betaSide = wsA.insert(accounts, {
      id: 'acc-beta',
      name: 'Beta Side',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const alphaSide = wsA.insert(accounts, {
      id: 'acc-alpha',
      name: 'Alpha Side',
      type: 'cash',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const oldChecking = wsA.insert(accounts, {
      id: 'acc-old-checking',
      name: 'Old Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const creditCard = wsA.insert(accounts, {
      id: 'acc-credit-card',
      name: 'Credit Card',
      type: 'credit_card',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    wsA.insert(accounts, {
      id: 'acc-idle',
      name: 'Idle Vault',
      type: 'savings',
      openingBalanceCents: 50000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const incGroup = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    const expGroup = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 1 });
    const salary = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const freelance = createCategory(wsA, {
      groupId: incGroup.id,
      name: 'Freelance',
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

    // 1. Account Split across Checking ($3,000) and Savings ($1,000) in 2026-05
    createTransaction(wsA, {
      kind: 'account_split',
      date: '2026-05-01',
      payee: 'Employer Payroll',
      amountCents: 400000,
      categoryId: salary.id,
      allocations: [
        { accountId: checking.id, amountCents: 300000 },
        { accountId: savings.id, amountCents: 100000 },
      ],
    });

    // 2. Category Split on Checking in 2026-06: $200 income split + $50 expense-category reimbursement = $250 inflow
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-05',
      payee: 'Client Payment & Reimbursement',
      amountCents: 25000,
      splits: [
        { categoryId: freelance.id, amountCents: 20000 },
        { categoryId: groceries.id, amountCents: 5000 },
      ],
    });

    // 3. Uncategorized positive inflow on Savings in 2026-06 ($500)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: savings.id,
      date: '2026-06-10',
      payee: 'Interest Rebate',
      amountCents: 50000,
      categoryId: null,
    });

    // 4. Tied activity Accounts ($400 each in 2026-06) to verify deterministic tie-break (Alpha before Beta)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: betaSide.id,
      date: '2026-06-12',
      payee: 'Beta Gig',
      amountCents: 40000,
      categoryId: freelance.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: alphaSide.id,
      date: '2026-06-12',
      payee: 'Alpha Gig',
      amountCents: 40000,
      categoryId: freelance.id,
    });

    // 5. Historical income on Old Checking in 2026-02 ($250) and 2025-09 ($180, visible only in 12-month window),
    //    then archive Old Checking
    createTransaction(wsA, {
      kind: 'standard',
      accountId: oldChecking.id,
      date: '2025-09-01',
      payee: 'Earlier Employer',
      amountCents: 18000,
      categoryId: salary.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: oldChecking.id,
      date: '2026-02-01',
      payee: 'Old Employer',
      amountCents: 25000,
      categoryId: salary.id,
    });
    wsA.updateById(accounts, oldChecking.id, { isArchived: true });

    // 6. Transfers excluded, while expense + refund on Credit Card tracks net spending ($70)
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: checking.id,
      toAccountId: savings.id,
      date: '2026-06-15',
      amountCents: 90000,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: creditCard.id,
      date: '2026-06-16',
      payee: 'Market',
      amountCents: -10000,
      categoryId: groceries.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: creditCard.id,
      date: '2026-06-17',
      payee: 'Market Refund',
      amountCents: 3000,
      categoryId: groceries.id,
    });

    // 7. Member B activity must not leak into Member A
    const checkingB = createAccount(wsB, 'Member B Checking');
    const incGroupB = createCategoryGroup(wsB, { name: 'Income B', kind: 'income', sortOrder: 0 });
    const salaryB = createCategory(wsB, {
      groupId: incGroupB.id,
      name: 'Salary B',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    createTransaction(wsB, {
      kind: 'standard',
      accountId: checkingB.id,
      date: '2026-06-01',
      payee: 'B Employer',
      amountCents: 999900,
      categoryId: salaryB.id,
    });

    const trends = computeTrends(wsA, 6, '2026-06');

    // Idle Vault (no activity) and Member B Checking must be excluded; Credit Card appears with net $70 spent
    expect(trends.cashflowByAccount.map((a) => a.accountName)).toEqual([
      'Checking',
      'Savings',
      'Alpha Side',
      'Beta Side',
      'Old Checking',
      'Credit Card',
    ]);

    expect(trends.cashflowByAccount.map((a) => a.totalIncomeCents)).toEqual([
      320000,
      150000,
      40000,
      40000,
      25000,
      0,
    ]);
    expect(trends.cashflowByAccount.map((a) => a.totalSpentCents)).toEqual([
      -5000, // $50 groceries reimbursement on Checking
      0,
      0,
      0,
      0,
      7000, // $100 market - $30 refund on Credit Card
    ]);
    expect(trends.cashflowByAccount.map((a) => a.netSavingsCents)).toEqual([
      325000,
      150000,
      40000,
      40000,
      25000,
      -7000,
    ]);

    // Archived flag, account types, and deterministic colors preserved
    const archivedEntry = trends.cashflowByAccount.find((a) => a.accountId === oldChecking.id)!;
    expect(archivedEntry.isArchived).toBe(true);
    expect(archivedEntry.accountType).toBe('checking');
    expect(trends.cashflowByAccount.map((a) => a.color)).toEqual([
      '#3D7A5A',
      '#C4513B',
      '#C88A2E',
      '#4A7C9B',
      '#8B6D9C',
      '#5C8D73',
    ]);

    // 1:1 reconciliation across every month and totals (income, spent, net)
    const sumField = (
      items: typeof trends.cashflowByAccount,
      key: 'totalIncomeCents' | 'totalSpentCents' | 'netSavingsCents',
    ) => items.reduce((sum, a) => sum + a[key], 0);

    expect(sumField(trends.cashflowByAccount, 'totalIncomeCents')).toBe(
      trends.summary.totalIncomeCents,
    );
    expect(sumField(trends.cashflowByAccount, 'totalSpentCents')).toBe(
      trends.summary.totalSpentCents,
    );
    expect(sumField(trends.cashflowByAccount, 'netSavingsCents')).toBe(
      trends.summary.netSavingsCents,
    );

    for (let i = 0; i < trends.monthlyCashflow.length; i++) {
      const expected = trends.monthlyCashflow[i];
      const incomeSum = trends.cashflowByAccount.reduce(
        (sum, a) => sum + a.monthlySeries[i].incomeCents,
        0,
      );
      const spentSum = trends.cashflowByAccount.reduce(
        (sum, a) => sum + a.monthlySeries[i].spentCents,
        0,
      );
      const netSum = trends.cashflowByAccount.reduce(
        (sum, a) => sum + a.monthlySeries[i].netCents,
        0,
      );
      expect(incomeSum).toBe(expected.incomeCents);
      expect(spentSum).toBe(expected.spentCents);
      expect(netSum).toBe(expected.netCents);
    }

    // 12-month window (2025-07..2026-06) includes the 2025-09 income and reconciles every month 0..11
    const trends12 = computeTrends(wsA, 12, '2026-06');
    expect(trends12.monthlyCashflow).toHaveLength(12);
    expect(sumField(trends12.cashflowByAccount, 'totalIncomeCents')).toBe(
      trends12.summary.totalIncomeCents,
    );
    expect(sumField(trends12.cashflowByAccount, 'totalSpentCents')).toBe(
      trends12.summary.totalSpentCents,
    );
    expect(sumField(trends12.cashflowByAccount, 'netSavingsCents')).toBe(
      trends12.summary.netSavingsCents,
    );

    for (let m = 0; m < 12; m++) {
      const expected = trends12.monthlyCashflow[m];
      const incomeSum = trends12.cashflowByAccount.reduce((sum, a) => {
        expect(a.monthlySeries).toHaveLength(12);
        expect(a.monthlySeries[m].month).toBe(expected.month);
        return sum + a.monthlySeries[m].incomeCents;
      }, 0);
      const spentSum = trends12.cashflowByAccount.reduce(
        (sum, a) => sum + a.monthlySeries[m].spentCents,
        0,
      );
      const netSum = trends12.cashflowByAccount.reduce(
        (sum, a) => sum + a.monthlySeries[m].netCents,
        0,
      );
      expect(incomeSum).toBe(expected.incomeCents);
      expect(spentSum).toBe(expected.spentCents);
      expect(netSum).toBe(expected.netCents);
    }
  });

  it('computes overview spendingBreakdown including Category Splits, archived categories, and Uncategorized while excluding transfers and net-refund categories', () => {
    const checking = createAccount(wsA, 'Checking');
    const savings = createAccount(wsA, 'Savings');

    const foodGroup = createCategoryGroup(wsA, { name: 'Food', kind: 'expense', sortOrder: 0 });
    const legacyGroup = createCategoryGroup(wsA, { name: 'Legacy', kind: 'expense', sortOrder: 1 });

    const groceries = createCategory(wsA, {
      groupId: foodGroup.id,
      name: 'Groceries',
      color: '#4E8565',
      defaultMonthlyLimitCents: 40000,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const dining = createCategory(wsA, {
      groupId: foodGroup.id,
      name: 'Dining',
      color: '#C97B4B',
      defaultMonthlyLimitCents: 20000,
      rolloverEnabled: false,
      sortOrder: 1,
    });
    const oldSub = createCategory(wsA, {
      groupId: legacyGroup.id,
      name: 'Old Subscription',
      color: '#8A6B99',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const refunded = createCategory(wsA, {
      groupId: foodGroup.id,
      name: 'Refunded Category',
      color: '#5A7D8C',
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 2,
    });

    // Direct expense + Category Split across Groceries ($120 + $30 = $150) and Dining ($70)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-02',
      payee: 'Market',
      amountCents: -12000,
      categoryId: groceries.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-05',
      payee: 'Wholesale Club',
      amountCents: -10000,
      splits: [
        { categoryId: groceries.id, amountCents: -3000 },
        { categoryId: dining.id, amountCents: -7000 },
      ],
    });
    // Archived category spend ($50)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-08',
      payee: 'Legacy Service',
      amountCents: -5000,
      categoryId: oldSub.id,
    });
    updateCategory(wsA, oldSub.id, { isArchived: true });

    // Uncategorized spend ($30)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-10',
      payee: 'Mystery Charge',
      amountCents: -3000,
      categoryId: null,
    });

    // Net-refund category: -$20 expense + $60 refund = net -$40 spent (omitted from ring)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-11',
      payee: 'Shop Purchase',
      amountCents: -2000,
      categoryId: refunded.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-12',
      payee: 'Shop Refund',
      amountCents: 6000,
      categoryId: refunded.id,
    });

    // Transfer should be excluded from breakdown and totals
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: checking.id,
      toAccountId: savings.id,
      date: '2026-06-14',
      amountCents: 50000,
    });

    const overview = computeOverview(wsA, '2026-06');

    // Net total spent = 15000 + 7000 + 5000 + 3000 - 4000 = 26000
    expect(overview.summary.spentCents).toBe(26000);

    // Positive spending breakdown = 15000 + 7000 + 5000 + 3000 = 30000 (sorted desc)
    expect(overview.spendingBreakdown).toEqual([
      {
        categoryId: groceries.id,
        categoryName: 'Groceries',
        groupName: 'Food',
        color: '#4E8565',
        spentCents: 15000,
        sharePct: 50,
        isArchived: false,
      },
      {
        categoryId: dining.id,
        categoryName: 'Dining',
        groupName: 'Food',
        color: '#C97B4B',
        spentCents: 7000,
        sharePct: 23.3,
        isArchived: false,
      },
      {
        categoryId: oldSub.id,
        categoryName: 'Old Subscription',
        groupName: 'Legacy',
        color: '#8A6B99',
        spentCents: 5000,
        sharePct: 16.7,
        isArchived: true,
      },
      {
        categoryId: null,
        categoryName: 'Uncategorized',
        groupName: 'Uncategorized',
        color: '#C88A2E',
        spentCents: 3000,
        sharePct: 10,
        isArchived: false,
      },
    ]);
  });

  it('reconciles Overview, Effective Budget, Trends, and MemberWorkspace Cashflow identically including rollovers, splits, transfers, uncategorized, and archived entities', () => {
    const checking = createAccount(wsA, 'Checking');
    const archivedCard = createAccount(wsA, 'Archived Card');
    wsA.updateById(accounts, archivedCard.id, { isArchived: true });

    const incGrp = createCategoryGroup(wsA, { name: 'Income', kind: 'income', sortOrder: 0 });
    const expGrp = createCategoryGroup(wsA, { name: 'Living', kind: 'expense', sortOrder: 1 });

    const salary = createCategory(wsA, {
      groupId: incGrp.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 400000,
      rolloverEnabled: false,
      sortOrder: 0,
    });
    const groceries = createCategory(wsA, {
      groupId: expGrp.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: true,
      rolloverStartMonth: '2026-05',
      sortOrder: 0,
    });
    const archivedCat = createCategory(wsA, {
      groupId: expGrp.id,
      name: 'Old Membership',
      defaultMonthlyLimitCents: 10000,
      rolloverEnabled: false,
      sortOrder: 1,
    });
    updateCategory(wsA, archivedCat.id, { isArchived: true });

    // 2026-05: Groceries spent 30000 of 50000 limit => 20000 rollover into 2026-06
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-05-10',
      payee: 'May Market',
      amountCents: -30000,
      categoryId: groceries.id,
    });

    // 2026-06: Salary +450000, Split (-18000 groceries, -7000 archivedCat on archivedCard),
    // Uncategorized expense -4000, Uncategorized income +2000, Transfer 25000 (excluded)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-01',
      payee: 'Employer',
      amountCents: 450000,
      categoryId: salary.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: archivedCard.id,
      date: '2026-06-05',
      payee: 'Warehouse Club',
      amountCents: -25000,
      categoryId: null,
      splits: [
        { categoryId: groceries.id, amountCents: -18000, memo: null },
        { categoryId: archivedCat.id, amountCents: -7000, memo: null },
      ],
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-08',
      payee: 'Cash Expense',
      amountCents: -4000,
      categoryId: null,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-06-09',
      payee: 'Cash Rebate',
      amountCents: 2000,
      categoryId: null,
    });
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: checking.id,
      toAccountId: archivedCard.id,
      date: '2026-06-12',
      payee: 'Transfer',
      amountCents: 25000,
    });

    const cashflow = wsA.loadMonthlyCashflow('2026-06', '2026-06');
    const budget = computeMonthlyBudget(wsA, '2026-06');
    const budgetWithSingleMonthCashflow = computeMonthlyBudget(wsA, '2026-06', { cashflow });
    const overview = computeOverview(wsA, '2026-06');
    const trends = computeTrends(wsA, 6, '2026-06');
    const juneTrends = trends.monthlyCashflow.find((p) => p.month === '2026-06')!;
    const juneCashflow = cashflow.getMonthTotals('2026-06');

    // Expected 2026-06 totals: income = 450000 + 2000 = 452000, spent = 18000 + 7000 + 4000 = 29000, net = 423000
    expect(juneCashflow.incomeCents).toBe(452000);
    expect(juneCashflow.spentCents).toBe(29000);
    expect(juneCashflow.netCents).toBe(423000);

    // Budget, Overview, Trends, and Workspace Cashflow all agree identically
    expect(budget.summary.totalIncomeCents).toBe(juneCashflow.incomeCents);
    expect(budget.summary.totalSpentCents).toBe(juneCashflow.spentCents);
    expect(overview.summary.incomeCents).toBe(juneCashflow.incomeCents);
    expect(overview.summary.spentCents).toBe(juneCashflow.spentCents);
    expect(overview.summary.netCashflowCents).toBe(juneCashflow.netCents);
    expect(juneTrends.incomeCents).toBe(juneCashflow.incomeCents);
    expect(juneTrends.spentCents).toBe(juneCashflow.spentCents);
    expect(juneTrends.netCents).toBe(juneCashflow.netCents);

    // Rollover carryover (+20000) is preserved even when a narrower single-month cashflow is passed
    expect(budget.summary.totalCarryoverCents).toBe(20000);
    expect(budget.summary.totalEffectiveBudgetCents).toBe(70000);
    expect(budgetWithSingleMonthCashflow).toEqual(budget);
    expect(overview.summary.effectiveBudgetCents).toBe(70000);
  });
});
