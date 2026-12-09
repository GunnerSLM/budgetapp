import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase } from '../db/index.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('BudgetApp Phase 2 — Monthly Budgets, Rollovers & Overview', () => {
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

  it('aggregates standard transactions, splits, and refunds while excluding transfers', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 300000,
        openingBalanceDate: '2026-10-01',
      }),
    });
    const { json: savings } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Savings',
        type: 'savings',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-10-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const groceries = allCats.find((c: { name: string }) => c.name === 'Groceries');
    const household = allCats.find((c: { name: string }) => c.name === 'Household Supplies');
    const salary = allCats.find((c: { name: string }) => c.name === 'Salary / Paycheck');

    // Income
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-11-01',
        payee: 'Employer',
        amountCents: 400000,
        categoryId: salary.id,
      }),
    });

    // Standard grocery expense
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-11-05',
        payee: 'Trader Joes',
        amountCents: -12000,
        categoryId: groceries.id,
      }),
    });

    // Split transaction (Groceries + Household)
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-11-10',
        payee: 'Target',
        amountCents: -10000,
        splits: [
          { categoryId: groceries.id, amountCents: -7000 },
          { categoryId: household.id, amountCents: -3000 },
        ],
      }),
    });

    // Refund in groceries (+$20)
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-11-12',
        payee: 'Trader Joes Refund',
        amountCents: 2000,
        categoryId: groceries.id,
      }),
    });

    // Transfer to savings (should NOT count as spending or income)
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'transfer',
        fromAccountId: checking.id,
        toAccountId: savings.id,
        date: '2026-11-15',
        amountCents: 50000,
      }),
    });

    const { status, json: budget } = await req('/api/budgets/2026-11');
    expect(status).toBe(200);
    expect(budget.summary.totalIncomeCents).toBe(400000);
    // Net spent = (120 + 70 - 20) groceries + 30 household = 200.00
    expect(budget.summary.totalSpentCents).toBe(20000);

    const budgetCats = budget.groups.flatMap(
      (g: { categories: { id: string; spentCents: number; limitCents: number }[] }) => g.categories,
    );
    const grocBudget = budgetCats.find((c: { id: string }) => c.id === groceries.id);
    const houseBudget = budgetCats.find((c: { id: string }) => c.id === household.id);

    expect(grocBudget.spentCents).toBe(17000); // 12000 + 7000 - 2000
    expect(houseBudget.spentCents).toBe(3000);
  });

  it('calculates deterministic multi-month rollover carryover and month overrides', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 500000,
        openingBalanceDate: '2026-08-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const travel = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Travel');

    // Set Travel rollover start to 2026-09 with $200/mo default
    await req(`/api/categories/${travel.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        defaultMonthlyLimitCents: 20000,
        rolloverEnabled: true,
        rolloverStartMonth: '2026-09',
      }),
    });

    // Month 1 (2026-09): Spend $50 -> $150 carries over to Oct
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-09-10',
        payee: 'Train Ticket',
        amountCents: -5000,
        categoryId: travel.id,
      }),
    });

    // Month 2 (2026-10): Override limit to $250, spend $100 -> avail = 150 + 250 - 100 = $300 carries to Nov
    await req(`/api/budgets/2026-10/categories/${travel.id}`, {
      method: 'PUT',
      body: JSON.stringify({ limitCents: 25000, applyToDefault: false }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-10-15',
        payee: 'Hotel Deposit',
        amountCents: -10000,
        categoryId: travel.id,
      }),
    });

    // Check Nov (2026-11): carryover should be $300, limit $200 (default), effective $500
    const { json: nov } = await req('/api/budgets/2026-11');
    const novTravel = nov.groups
      .flatMap((g: { categories: any[] }) => g.categories)
      .find((c: { id: string }) => c.id === travel.id);

    expect(novTravel.carryoverCents).toBe(30000);
    expect(novTravel.limitCents).toBe(20000);
    expect(novTravel.isMonthOverride).toBe(false);
    expect(novTravel.effectiveLimitCents).toBe(50000);
    expect(novTravel.remainingCents).toBe(50000);

    // Spend $600 in Nov (overspend by $100) -> Dec carryover floors at $0
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-11-20',
        payee: 'Flight',
        amountCents: -60000,
        categoryId: travel.id,
      }),
    });

    const { json: dec } = await req('/api/budgets/2026-12');
    const decTravel = dec.groups
      .flatMap((g: { categories: any[] }) => g.categories)
      .find((c: { id: string }) => c.id === travel.id);

    expect(decTravel.carryoverCents).toBe(0);
    expect(decTravel.effectiveLimitCents).toBe(20000);
  });

  it('returns monthly overview summary, prioritized budget snapshot, and recent transactions', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 200000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const coffee = allCats.find((c: { name: string }) => c.name === 'Coffee & Treats');

    // Overspend Coffee ($80 on $60 limit)
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-02',
        payee: 'Blue Bottle',
        amountCents: -8000,
        categoryId: coffee.id,
      }),
    });

    const { status, json: overview } = await req('/api/reports/overview?month=2026-12');
    expect(status).toBe(200);
    expect(overview.month).toBe('2026-12');
    expect(overview.summary.spentCents).toBe(8000);
    expect(overview.budgetSnapshot[0].id).toBe(coffee.id); // Over-budget category bubbles to top
    expect(overview.recentTransactions).toHaveLength(1);
    expect(overview.recentTransactions[0].payee).toBe('Blue Bottle');
  });
});
