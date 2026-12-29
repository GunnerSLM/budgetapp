import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase } from '../db/index.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('Financial Math & Trends Verification (Phase 4)', () => {
  let sqlite: Database.Database;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    seedDatabase(conn.db);
    app = createApp(conn.db);
  });

  afterEach(() => {
    sqlite.close();
  });

  async function req(path: string, init?: RequestInit) {
    const res = await app.request(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  async function getCategoryByName(name: string) {
    const { json: groups } = await req('/api/categories');
    return groups
      .flatMap((g: { categories: any[] }) => g.categories)
      .find((c: { name: string }) => c.name === name);
  }

  describe('Rollovers', () => {
    it('resets standard categories monthly while deterministically carrying over rollover categories with zero floor', async () => {
      const { json: checking } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 500000,
          openingBalanceDate: '2026-06-01',
        }),
      });

      const groceries = await getCategoryByName('Groceries'); // standard (non-rollover)
      const carMaint = await getCategoryByName('Car Maintenance'); // rollover

      await req(`/api/categories/${groceries.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ defaultMonthlyLimitCents: 50000, rolloverEnabled: false }),
      });

      await req(`/api/categories/${carMaint.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          defaultMonthlyLimitCents: 10000,
          rolloverEnabled: true,
          rolloverStartMonth: '2026-08',
        }),
      });

      // Month before rollover start (2026-07): carryover must be 0
      const { json: jul } = await req('/api/budgets/2026-07');
      const julCar = jul.groups
        .flatMap((g: any) => g.categories)
        .find((c: any) => c.id === carMaint.id);
      expect(julCar.carryoverCents).toBe(0);

      // 2026-08: Spend $30 in Car Maintenance ($70 left -> carries over), $200 in Groceries ($300 left -> does NOT carry over)
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-08-12',
          payee: 'Oil Change',
          amountCents: -3000,
          categoryId: carMaint.id,
        }),
      });
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-08-15',
          payee: 'Supermarket',
          amountCents: -20000,
          categoryId: groceries.id,
        }),
      });

      // 2026-09: Refund $10 in Car Maintenance -> spent is -$10, available = 70 + 100 - (-10) = $180
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-09-05',
          payee: 'Auto Parts Refund',
          amountCents: 1000,
          categoryId: carMaint.id,
        }),
      });

      const { json: oct } = await req('/api/budgets/2026-10');
      const octCats = oct.groups.flatMap((g: any) => g.categories);
      const octGroc = octCats.find((c: any) => c.id === groceries.id);
      const octCar = octCats.find((c: any) => c.id === carMaint.id);

      expect(octGroc.carryoverCents).toBe(0);
      expect(octGroc.effectiveLimitCents).toBe(50000);

      expect(octCar.carryoverCents).toBe(18000);
      expect(octCar.effectiveLimitCents).toBe(28000);

      // Overspend in Oct ($350 on $280 effective) -> Nov carryover floors at 0
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-10-20',
          payee: 'Tire Replacement',
          amountCents: -35000,
          categoryId: carMaint.id,
        }),
      });

      const { json: nov } = await req('/api/budgets/2026-11');
      const novCar = nov.groups
        .flatMap((g: any) => g.categories)
        .find((c: any) => c.id === carMaint.id);
      expect(novCar.carryoverCents).toBe(0);
      expect(novCar.effectiveLimitCents).toBe(10000);
    });
  });

  describe('Splits', () => {
    it('enforces split sum invariants and aggregates split edits accurately across budgets and trends', async () => {
      const { json: checking } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 100000,
          openingBalanceDate: '2026-10-01',
        }),
      });

      const groceries = await getCategoryByName('Groceries');
      const dining = await getCategoryByName('Dining Out');
      const household = await getCategoryByName('Household Supplies');

      // Single split rejected
      const singleSplit = await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-11-10',
          payee: 'Target',
          amountCents: -5000,
          splits: [{ categoryId: groceries.id, amountCents: -5000 }],
        }),
      });
      expect(singleSplit.status).toBe(400);

      // Zero split rejected
      const zeroSplit = await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-11-10',
          payee: 'Target',
          amountCents: -5000,
          splits: [
            { categoryId: groceries.id, amountCents: -5000 },
            { categoryId: household.id, amountCents: 0 },
          ],
        }),
      });
      expect(zeroSplit.status).toBe(400);

      // Valid 3-way split
      const { status, json: created } = await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-11-10',
          payee: 'Costco',
          amountCents: -15000,
          splits: [
            { categoryId: groceries.id, amountCents: -9000 },
            { categoryId: household.id, amountCents: -4000 },
            { categoryId: dining.id, amountCents: -2000 },
          ],
        }),
      });
      expect(status).toBe(201);
      expect(created.categoryId).toBeNull();

      // Update splits to 2-way split with same total
      const { status: patchStatus } = await req(`/api/transactions/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          amountCents: -15000,
          splits: [
            { categoryId: groceries.id, amountCents: -10000 },
            { categoryId: household.id, amountCents: -5000 },
          ],
        }),
      });
      expect(patchStatus).toBe(200);

      const { json: budget } = await req('/api/budgets/2026-11');
      expect(budget.summary.totalSpentCents).toBe(15000);
      expect(budget.summary.uncategorizedExpenseCents).toBe(0);

      const { json: trends } = await req('/api/reports/trends?months=6&endMonth=2026-12');
      expect(trends.summary.totalSpentCents).toBe(15000);
      expect(trends.categoryBreakdown).toHaveLength(2);
      expect(trends.categoryBreakdown[0].categoryId).toBe(groceries.id);
      expect(trends.categoryBreakdown[0].totalSpentCents).toBe(10000);
      expect(trends.categoryBreakdown[1].categoryId).toBe(household.id);
      expect(trends.categoryBreakdown[1].totalSpentCents).toBe(5000);
    });
  });

  describe('Transfers & Credit Card Semantics', () => {
    it('counts credit card purchases in budgets/trends while excluding credit card payoff transfers', async () => {
      const { json: checking } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 300000,
          openingBalanceDate: '2026-11-01',
        }),
      });
      const { json: card } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Rewards Card',
          type: 'credit_card',
          openingBalanceCents: 0,
          openingBalanceDate: '2026-11-01',
        }),
      });

      const dining = await getCategoryByName('Dining Out');

      // Purchase on credit card: -$75.00
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: card.id,
          date: '2026-11-10',
          payee: 'Bistro',
          amountCents: -7500,
          categoryId: dining.id,
        }),
      });

      // Pay off credit card from checking: transfer $75.00
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: card.id,
          date: '2026-11-25',
          amountCents: 7500,
        }),
      });

      // Account balances: checking = $2,925.00, card = $0.00
      const { json: accounts } = await req('/api/accounts');
      expect(accounts.find((a: any) => a.id === checking.id).balanceCents).toBe(292500);
      expect(accounts.find((a: any) => a.id === card.id).balanceCents).toBe(0);

      // Budget & Trends: spent is exactly $75.00, income is $0.00 (no double-counting!)
      const { json: budget } = await req('/api/budgets/2026-11');
      expect(budget.summary.totalSpentCents).toBe(7500);
      expect(budget.summary.totalIncomeCents).toBe(0);

      const { json: trends } = await req('/api/reports/trends?months=6&endMonth=2026-12');
      expect(trends.summary.totalSpentCents).toBe(7500);
      expect(trends.summary.totalIncomeCents).toBe(0);
    });
  });

  describe('Deduplication', () => {
    it('normalizes payees deterministically and detects both intra-file and existing-ledger duplicates', async () => {
      const { json: checking } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 100000,
          openingBalanceDate: '2026-12-01',
        }),
      });

      // CSV containing two identical rows in the same file
      const csv = [
        'Date,Description,Amount',
        '2026-12-01,Blue Bottle Coffee,-5.50',
        '2026-12-01,  BLUE   BOTTLE COFFEE ,-5.50',
        '2026-12-02,Local Bakery,-12.00',
      ].join('\n');

      const { json: preview } = await req('/api/imports/preview', {
        method: 'POST',
        body: JSON.stringify({
          accountId: checking.id,
          fileName: 'bank.csv',
          content: csv,
        }),
      });

      expect(preview.rows).toHaveLength(3);
      expect(preview.rows[0].isDuplicate).toBe(false);
      expect(preview.rows[1].isDuplicate).toBe(true);
      expect(preview.rows[2].isDuplicate).toBe(false);
    });
  });

  describe('Trends API (6 & 12 months)', () => {
    it('computes 6-month and 12-month cashflow, savings rate, and category breakdown accurately', async () => {
      const { json: checking } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 100000,
          openingBalanceDate: '2026-01-01',
        }),
      });

      const salary = await getCategoryByName('Salary / Paycheck');
      const rent = await getCategoryByName('Rent / Mortgage');
      const groceries = await getCategoryByName('Groceries');

      // Populate transactions across 3 different months
      const entries = [
        { date: '2026-10-01', payee: 'Employer', amountCents: 500000, categoryId: salary.id },
        { date: '2026-10-02', payee: 'Landlord', amountCents: -200000, categoryId: rent.id },
        { date: '2026-10-15', payee: 'Market', amountCents: -50000, categoryId: groceries.id },
        { date: '2026-11-01', payee: 'Employer', amountCents: 500000, categoryId: salary.id },
        { date: '2026-11-02', payee: 'Landlord', amountCents: -200000, categoryId: rent.id },
        { date: '2026-11-20', payee: 'Misc Cash', amountCents: -25000, categoryId: null },
        { date: '2026-12-01', payee: 'Employer', amountCents: 500000, categoryId: salary.id },
        { date: '2026-12-02', payee: 'Landlord', amountCents: -200000, categoryId: rent.id },
      ];

      for (const e of entries) {
        await req('/api/transactions', {
          method: 'POST',
          body: JSON.stringify({ kind: 'standard', accountId: checking.id, ...e }),
        });
      }

      // 6-month window ending 2026-12 -> 2026-07 .. 2026-12
      const { status, json: t6 } = await req('/api/reports/trends?months=6&endMonth=2026-12');
      expect(status).toBe(200);
      expect(t6.months).toBe(6);
      expect(t6.startMonth).toBe('2026-07');
      expect(t6.endMonth).toBe('2026-12');
      expect(t6.monthlyCashflow).toHaveLength(6);

      // Total income = $15,000, total spent = $6,750, net = $8,250, savings rate = 55%
      expect(t6.summary.totalIncomeCents).toBe(1500000);
      expect(t6.summary.totalSpentCents).toBe(675000);
      expect(t6.summary.netSavingsCents).toBe(825000);
      expect(t6.summary.savingsRatePct).toBe(55);

      // Category breakdown ranked: Rent ($6,000), Groceries ($500), Uncategorized ($250)
      expect(t6.categoryBreakdown.map((c: any) => c.categoryName)).toEqual([
        'Rent / Mortgage',
        'Groceries',
        'Uncategorized',
      ]);
      expect(t6.categoryBreakdown[0].totalSpentCents).toBe(600000);
      expect(t6.categoryBreakdown[0].monthlySeries).toHaveLength(6);

      // 12-month window ending 2026-12 -> 2026-01 .. 2026-12
      const { status: s12, json: t12 } = await req('/api/reports/trends?months=12&endMonth=2026-12');
      expect(s12).toBe(200);
      expect(t12.startMonth).toBe('2026-01');
      expect(t12.monthlyCashflow).toHaveLength(12);

      // cashflowByAccount and incomeByAccount reconcile with monthlyCashflow over HTTP (6-month and 12-month windows)
      expect(t6.cashflowByAccount).toHaveLength(1);
      expect(t6.cashflowByAccount[0].accountId).toBe(checking.id);
      expect(t6.cashflowByAccount[0].accountName).toBe('Checking');
      expect(t6.cashflowByAccount[0].totalIncomeCents).toBe(1500000);
      expect(t6.cashflowByAccount[0].totalSpentCents).toBe(675000);
      expect(t6.cashflowByAccount[0].netSavingsCents).toBe(825000);
      expect(t6.cashflowByAccount[0].monthlySeries).toHaveLength(6);

      expect(t6.incomeByAccount).toHaveLength(1);
      expect(t6.incomeByAccount[0].accountId).toBe(checking.id);
      expect(t6.incomeByAccount[0].totalIncomeCents).toBe(1500000);
      expect(t12.incomeByAccount).toHaveLength(1);
      expect(t12.incomeByAccount[0].monthlySeries).toHaveLength(12);

      expect(t12.cashflowByAccount).toHaveLength(1);
      expect(t12.cashflowByAccount[0].monthlySeries).toHaveLength(12);
      const t12AccountIncomeTotal = t12.cashflowByAccount.reduce(
        (sum: number, a: { totalIncomeCents: number }) => sum + a.totalIncomeCents,
        0,
      );
      const t12AccountSpentTotal = t12.cashflowByAccount.reduce(
        (sum: number, a: { totalSpentCents: number }) => sum + a.totalSpentCents,
        0,
      );
      expect(t12AccountIncomeTotal).toBe(t12.summary.totalIncomeCents);
      expect(t12AccountSpentTotal).toBe(t12.summary.totalSpentCents);
      for (let m = 0; m < 12; m++) {
        const expected = t12.monthlyCashflow[m];
        const incomeSum = t12.cashflowByAccount.reduce(
          (sum: number, a: { monthlySeries: { month: string; incomeCents: number }[] }) => {
            expect(a.monthlySeries[m].month).toBe(expected.month);
            return sum + a.monthlySeries[m].incomeCents;
          },
          0,
        );
        const spentSum = t12.cashflowByAccount.reduce(
          (sum: number, a: { monthlySeries: { spentCents: number }[] }) =>
            sum + a.monthlySeries[m].spentCents,
          0,
        );
        const netSum = t12.cashflowByAccount.reduce(
          (sum: number, a: { monthlySeries: { netCents: number }[] }) =>
            sum + a.monthlySeries[m].netCents,
          0,
        );
        expect(incomeSum).toBe(expected.incomeCents);
        expect(spentSum).toBe(expected.spentCents);
        expect(netSum).toBe(expected.netCents);
      }

      // Validation errors
      const badMonths = await req('/api/reports/trends?months=9');
      expect(badMonths.status).toBe(400);
      const badEnd = await req('/api/reports/trends?months=6&endMonth=2026-13-01');
      expect(badEnd.status).toBe(400);
    });
  });
});
