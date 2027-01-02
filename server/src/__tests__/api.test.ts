import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase } from '../db/index.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('BudgetApp Phase 1 API', () => {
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

  it('seeds default settings and category groups idempotently', async () => {
    const { status, json: settings } = await req('/api/settings');
    expect(status).toBe(200);
    expect(settings.currencyCode).toBe('USD');

    const { status: catStatus, json: groups } = await req('/api/categories');
    expect(catStatus).toBe(200);
    expect(groups.length).toBeGreaterThanOrEqual(5);

    const sinkingFunds = groups.find((g: { name: string }) => g.name === 'Sinking Funds');
    expect(sinkingFunds).toBeDefined();
    expect(sinkingFunds.categories.every((c: { rolloverEnabled: boolean }) => c.rolloverEnabled)).toBe(
      true,
    );
  });

  it('creates accounts and computes balances accurately from opening balance and transactions', async () => {
    const { status, json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Primary Checking',
        type: 'checking',
        openingBalanceCents: 250000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    expect(status).toBe(201);
    expect(checking.balanceCents).toBe(250000);

    const { json: groups } = await req('/api/categories');
    const groceries = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');

    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-02',
        payee: 'Trader Joes',
        amountCents: -8450,
        categoryId: groceries.id,
      }),
    });

    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-02',
        payee: 'Acme Corp Payroll',
        amountCents: 300000,
        categoryId: null,
      }),
    });

    const { json: accounts } = await req('/api/accounts');
    const updated = accounts.find((a: { id: string }) => a.id === checking.id);
    expect(updated.balanceCents).toBe(250000 - 8450 + 300000);
    expect(updated.transactionCount).toBe(2);
    expect(updated.lastTransactionDate).toBe('2026-12-02');
  });

  it('creates, updates, and deletes paired transfers atomically', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    const { json: card } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Sapphire Visa',
        type: 'credit_card',
        openingBalanceCents: -40000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { status, json: created } = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'transfer',
        fromAccountId: checking.id,
        toAccountId: card.id,
        date: '2026-12-02',
        amountCents: 40000,
      }),
    });
    expect(status).toBe(201);
    expect(created.transaction.isTransfer).toBe(true);
    expect(created.transaction.amountCents).toBe(-40000);
    expect(created.peerTransaction.amountCents).toBe(40000);
    expect(created.transaction.transferPeerId).toBe(created.peerTransaction.id);

    // Balances should reflect payoff
    let { json: accounts } = await req('/api/accounts');
    expect(accounts.find((a: { id: string }) => a.id === checking.id).balanceCents).toBe(60000);
    expect(accounts.find((a: { id: string }) => a.id === card.id).balanceCents).toBe(0);

    // Update transfer amount -> peer stays negated
    const { status: patchStatus } = await req(`/api/transactions/${created.transaction.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ amountCents: -25000 }),
    });
    expect(patchStatus).toBe(200);

    ({ json: accounts } = await req('/api/accounts'));
    expect(accounts.find((a: { id: string }) => a.id === checking.id).balanceCents).toBe(75000);
    expect(accounts.find((a: { id: string }) => a.id === card.id).balanceCents).toBe(-15000);

    // Delete one side -> deletes both
    const { status: delStatus } = await req(`/api/transactions/${created.transaction.id}`, {
      method: 'DELETE',
    });
    expect(delStatus).toBe(200);

    const { json: list } = await req('/api/transactions');
    expect(list.total).toBe(0);
  });

  it('validates, stores, filters, and updates split transactions', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const groceries = allCats.find((c: { name: string }) => c.name === 'Groceries');
    const household = allCats.find((c: { name: string }) => c.name === 'Household Supplies');

    // Mismatched split sum should fail
    const bad = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-02',
        payee: 'Target',
        amountCents: -10000,
        splits: [
          { categoryId: groceries.id, amountCents: -6000 },
          { categoryId: household.id, amountCents: -3000 },
        ],
      }),
    });
    expect(bad.status).toBe(400);

    // Valid split succeeds
    const good = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-02',
        payee: 'Target',
        amountCents: -10000,
        splits: [
          { categoryId: groceries.id, amountCents: -6500, memo: 'Produce' },
          { categoryId: household.id, amountCents: -3500, memo: 'Paper towels' },
        ],
      }),
    });
    expect(good.status).toBe(201);
    expect(good.json.categoryId).toBeNull();
    expect(good.json.splits).toHaveLength(2);

    // Filtering by split category finds the transaction
    const filtered = await req(`/api/transactions?categoryId=${household.id}`);
    expect(filtered.json.total).toBe(1);
    expect(filtered.json.transactions[0].payee).toBe('Target');

    // Uncategorized filter does NOT treat split transactions as uncategorized
    const uncat = await req('/api/transactions?uncategorizedOnly=true');
    expect(uncat.json.total).toBe(0);
  });

  it('creates income and expense Account Splits atomically, updates balances/budgets/overview, and keeps siblings independent', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    const { json: savings } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Savings',
        type: 'savings',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    const { json: cash } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Cash',
        type: 'cash',
        openingBalanceCents: 20000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const groceries = allCats.find((c: { name: string }) => c.name === 'Groceries');
    const incomeCat = groups.find(
      (g: { kind: string; categories: { id: string }[] }) => g.kind === 'income',
    ).categories[0];

    // Validation errors return 400 and write zero rows
    for (const badBody of [
      // Fewer than 2 lines
      {
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Invalid Single',
        amountCents: 10000,
        allocations: [{ accountId: checking.id, amountCents: 10000 }],
      },
      // Duplicate account
      {
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Invalid Dup',
        amountCents: 10000,
        allocations: [
          { accountId: checking.id, amountCents: 5000 },
          { accountId: checking.id, amountCents: 5000 },
        ],
      },
      // Zero line amount
      {
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Invalid Zero',
        amountCents: 10000,
        allocations: [
          { accountId: checking.id, amountCents: 10000 },
          { accountId: savings.id, amountCents: 0 },
        ],
      },
      // Opposite-sign line amount
      {
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Invalid Sign',
        amountCents: 10000,
        allocations: [
          { accountId: checking.id, amountCents: 12000 },
          { accountId: savings.id, amountCents: -2000 },
        ],
      },
      // Sum mismatch
      {
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Invalid Sum',
        amountCents: 10000,
        allocations: [
          { accountId: checking.id, amountCents: 6000 },
          { accountId: savings.id, amountCents: 3000 },
        ],
      },
    ]) {
      const res = await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify(badBody),
      });
      expect(res.status).toBe(400);
    }

    // Missing account returns 404 and writes zero rows (atomicity)
    const missingAccRes = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Missing Account',
        amountCents: 10000,
        allocations: [
          { accountId: checking.id, amountCents: 5000 },
          { accountId: 'nonexistent-account', amountCents: 5000 },
        ],
      }),
    });
    expect(missingAccRes.status).toBe(404);

    // Missing category returns 404 and writes zero rows
    const missingCatRes = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Missing Cat',
        amountCents: -10000,
        categoryId: 'nonexistent-category',
        allocations: [
          { accountId: checking.id, amountCents: -5000 },
          { accountId: savings.id, amountCents: -5000 },
        ],
      }),
    });
    expect(missingCatRes.status).toBe(404);

    expect((await req('/api/transactions')).json.total).toBe(0);

    // Income Account Split across Checking + Savings
    const incomeRes = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-12-05',
        payee: 'Acme Payroll',
        notes: 'Split direct deposit',
        amountCents: 300000,
        categoryId: incomeCat.id,
        allocations: [
          { accountId: checking.id, amountCents: 220000 },
          { accountId: savings.id, amountCents: 80000 },
        ],
      }),
    });
    expect(incomeRes.status).toBe(201);
    expect(incomeRes.json.transactions).toHaveLength(2);
    expect(incomeRes.json.transactions.every((t: { isTransfer: boolean }) => !t.isTransfer)).toBe(
      true,
    );

    // Expense Account Split across Checking + Cash
    const expenseRes = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-12-06',
        payee: 'Farmers Market',
        notes: 'Paid partly in cash',
        amountCents: -12000,
        categoryId: groceries.id,
        allocations: [
          { accountId: checking.id, amountCents: -8000 },
          { accountId: cash.id, amountCents: -4000 },
        ],
      }),
    });
    expect(expenseRes.status).toBe(201);
    expect(expenseRes.json.transactions).toHaveLength(2);

    // Dynamic Account balances reflect all created transactions
    const { json: accountsList } = await req('/api/accounts');
    const byId = new Map(
      accountsList.map((a: { id: string; balanceCents: number }) => [a.id, a.balanceCents]),
    );
    expect(byId.get(checking.id)).toBe(100000 + 220000 - 8000);
    expect(byId.get(savings.id)).toBe(50000 + 80000);
    expect(byId.get(cash.id)).toBe(20000 - 4000);

    // Transaction list contains all 4 independent rows (zero transfers)
    const txList = await req('/api/transactions?month=2026-12');
    expect(txList.json.total).toBe(4);
    expect((await req('/api/transactions?transfersOnly=true')).json.total).toBe(0);

    // Budget totals reflect both expense rows in Groceries
    const budget = await req('/api/budgets/2026-12');
    const groceriesBudget = budget.json.groups
      .flatMap((g: { categories: { id: string; spentCents: number }[] }) => g.categories)
      .find((c: { id: string }) => c.id === groceries.id);
    expect(groceriesBudget.spentCents).toBe(12000);

    // Overview totals reflect full income and expense
    const overview = await req('/api/reports/overview?month=2026-12');
    expect(overview.json.summary.incomeCents).toBe(300000);
    expect(overview.json.summary.spentCents).toBe(12000);

    // Editing or deleting one sibling leaves the other untouched
    const [expCheckingTx, expCashTx] = expenseRes.json.transactions;
    const patchRes = await req(`/api/transactions/${expCheckingTx.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ payee: 'Farmers Market (Card)', amountCents: -7500 }),
    });
    expect(patchRes.status).toBe(200);
    const cashSiblingAfterPatch = await req(`/api/transactions/${expCashTx.id}`);
    expect(cashSiblingAfterPatch.json.payee).toBe('Farmers Market');
    expect(cashSiblingAfterPatch.json.amountCents).toBe(-4000);

    const delRes = await req(`/api/transactions/${expCheckingTx.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    expect(delRes.json.deletedPeerId).toBeNull();
    const cashSiblingAfterDelete = await req(`/api/transactions/${expCashTx.id}`);
    expect(cashSiblingAfterDelete.status).toBe(200);
    expect(cashSiblingAfterDelete.json.amountCents).toBe(-4000);
  });

  it('creates 3-Account and uncategorized Account Splits via POST /api/transactions', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    const { json: savings } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Savings',
        type: 'savings',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    const { json: cash } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Cash',
        type: 'cash',
        openingBalanceCents: 20000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const incomeCat = groups.find(
      (g: { kind: string; categories: { id: string }[] }) => g.kind === 'income',
    ).categories[0];

    // 3-Account categorized Income Account Split
    const threeWayIncome = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-12-07',
        payee: 'Year-End Bonus',
        notes: '3-way split',
        amountCents: 100000,
        categoryId: incomeCat.id,
        allocations: [
          { accountId: checking.id, amountCents: 50000 },
          { accountId: savings.id, amountCents: 35000 },
          { accountId: cash.id, amountCents: 15000 },
        ],
      }),
    });
    expect(threeWayIncome.status).toBe(201);
    expect(threeWayIncome.json.transactions).toHaveLength(3);
    expect(
      threeWayIncome.json.transactions.map((t: { accountId: string; amountCents: number; categoryId: string | null }) => ({
        accountId: t.accountId,
        amountCents: t.amountCents,
        categoryId: t.categoryId,
      })),
    ).toEqual([
      { accountId: checking.id, amountCents: 50000, categoryId: incomeCat.id },
      { accountId: savings.id, amountCents: 35000, categoryId: incomeCat.id },
      { accountId: cash.id, amountCents: 15000, categoryId: incomeCat.id },
    ]);

    // Uncategorized (categoryId: null) 3-Account Expense Account Split
    const uncatExpense = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-12-08',
        payee: 'Hardware Store',
        amountCents: -9000,
        categoryId: null,
        allocations: [
          { accountId: checking.id, amountCents: -4000 },
          { accountId: savings.id, amountCents: -3000 },
          { accountId: cash.id, amountCents: -2000 },
        ],
      }),
    });
    expect(uncatExpense.status).toBe(201);
    expect(uncatExpense.json.transactions).toHaveLength(3);
    expect(
      uncatExpense.json.transactions.every(
        (t: { categoryId: string | null; isTransfer: boolean }) =>
          t.categoryId === null && !t.isTransfer,
      ),
    ).toBe(true);

    // Dynamic Account balances reflect both 3-Account splits
    const { json: accountsList } = await req('/api/accounts');
    const byId = new Map(
      accountsList.map((a: { id: string; balanceCents: number }) => [a.id, a.balanceCents]),
    );
    expect(byId.get(checking.id)).toBe(100000 + 50000 - 4000);
    expect(byId.get(savings.id)).toBe(50000 + 35000 - 3000);
    expect(byId.get(cash.id)).toBe(20000 + 15000 - 2000);

    // Uncategorized filter includes all 3 uncategorized rows and excludes the categorized rows
    const uncatList = await req('/api/transactions?uncategorizedOnly=true');
    expect(uncatList.json.total).toBe(3);
  });

  it('filters GET /api/transactions by startDate and endDate combined with categoryId or uncategorizedOnly', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-01-01',
      }),
    });
    const { json: groups } = await req('/api/categories');
    const groceries = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');

    for (const tx of [
      { date: '2026-02-28', payee: 'Before Range', amountCents: -1000, categoryId: groceries.id },
      { date: '2026-03-01', payee: 'Start Boundary', amountCents: -2000, categoryId: groceries.id },
      { date: '2026-05-31', payee: 'End Boundary', amountCents: -3000, categoryId: groceries.id },
      { date: '2026-06-01', payee: 'After Range', amountCents: -4000, categoryId: groceries.id },
      { date: '2026-04-15', payee: 'Uncat Inside', amountCents: -1500, categoryId: null },
    ]) {
      const res = await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({ kind: 'standard', accountId: checking.id, ...tx }),
      });
      expect(res.status).toBe(201);
    }

    const byCat = await req(
      `/api/transactions?startDate=2026-03-01&endDate=2026-05-31&categoryId=${groceries.id}`,
    );
    expect(byCat.status).toBe(200);
    expect(byCat.json.total).toBe(2);
    expect(byCat.json.transactions.map((t: { payee: string }) => t.payee)).toEqual([
      'End Boundary',
      'Start Boundary',
    ]);

    const byUncat = await req(
      '/api/transactions?startDate=2026-03-01&endDate=2026-05-31&uncategorizedOnly=true',
    );
    expect(byUncat.status).toBe(200);
    expect(byUncat.json.total).toBe(1);
    expect(byUncat.json.transactions[0].payee).toBe('Uncat Inside');
  });

  it('supports atomic bulk categorize, change account, and delete on /api/transactions/bulk', async () => {
    const checking = (
      await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 100000,
          openingBalanceDate: '2026-01-01',
        }),
      })
    ).json;
    const savings = (
      await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Savings',
          type: 'savings',
          openingBalanceCents: 50000,
          openingBalanceDate: '2026-01-01',
        }),
      })
    ).json;

    const catsRes = await req('/api/categories');
    const expenseGroup = catsRes.json.find((g: { kind: string }) => g.kind === 'expense');
    const incomeGroup = catsRes.json.find((g: { kind: string }) => g.kind === 'income');
    const groceries = expenseGroup.categories[0];
    const dining = expenseGroup.categories[1];
    const salary = incomeGroup.categories[0];

    const exp1 = (
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-05-01',
          payee: 'Market A',
          amountCents: -2500,
          categoryId: null,
        }),
      })
    ).json;

    const exp2 = (
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-05-02',
          payee: 'Market B',
          amountCents: -3500,
          categoryId: null,
        }),
      })
    ).json;

    const inc1 = (
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-05-03',
          payee: 'Bonus',
          amountCents: 10000,
          categoryId: null,
        }),
      })
    ).json;

    const splitTx = (
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-05-04',
          payee: 'Superstore',
          amountCents: -6000,
          splits: [
            { categoryId: groceries.id, amountCents: -4000 },
            { categoryId: dining.id, amountCents: -2000 },
          ],
        }),
      })
    ).json;

    const transfer = (
      await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: savings.id,
          date: '2026-05-05',
          amountCents: 15000,
        }),
      })
    ).json;

    // 1. Bulk categorize rejects mixed expense + income signs with 400 and performs no partial writes
    const mixedRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [exp1.id, inc1.id],
        categoryId: groceries.id,
      }),
    });
    expect(mixedRes.status).toBe(400);
    expect((await req(`/api/transactions/${exp1.id}`)).json.categoryId).toBeNull();
    expect((await req(`/api/transactions/${inc1.id}`)).json.categoryId).toBeNull();

    // 1b. Bulk categorize rejects category kind mismatch (income category on expenses, expense category on income) with 400 and zero partial writes
    const wrongIncomeCatRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [exp1.id, exp2.id],
        categoryId: salary.id,
      }),
    });
    expect(wrongIncomeCatRes.status).toBe(400);
    expect((await req(`/api/transactions/${exp1.id}`)).json.categoryId).toBeNull();
    expect((await req(`/api/transactions/${exp2.id}`)).json.categoryId).toBeNull();

    const wrongExpenseCatRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [inc1.id],
        categoryId: groceries.id,
      }),
    });
    expect(wrongExpenseCatRes.status).toBe(400);
    expect((await req(`/api/transactions/${inc1.id}`)).json.categoryId).toBeNull();

    // 2. Bulk categorize rejects nonexistent categoryId with 404 and performs no partial writes
    const badCatRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [exp1.id, exp2.id],
        categoryId: 'nonexistent-category',
      }),
    });
    expect(badCatRes.status).toBe(404);
    expect((await req(`/api/transactions/${exp1.id}`)).json.categoryId).toBeNull();

    // 3. Bulk categorize updates eligible expenses, skips Transfer and Category Split
    const catRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [exp1.id, exp2.id, splitTx.id, transfer.transaction.id],
        categoryId: groceries.id,
      }),
    });
    expect(catRes.status).toBe(200);
    expect(catRes.json).toEqual({
      action: 'categorize',
      updatedCount: 2,
      skippedTransferCount: 1,
      skippedSplitCount: 1,
    });
    expect((await req(`/api/transactions/${exp1.id}`)).json.categoryId).toBe(groceries.id);
    expect((await req(`/api/transactions/${exp2.id}`)).json.categoryId).toBe(groceries.id);
    expect((await req(`/api/transactions/${splitTx.id}`)).json.categoryId).toBeNull();
    expect((await req(`/api/transactions/${splitTx.id}`)).json.splits).toHaveLength(2);
    expect((await req(`/api/transactions/${transfer.transaction.id}`)).json.categoryId).toBeNull();

    // 4. Bulk categorize also works for income rows and clearing category (null)
    const incCatRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [inc1.id],
        categoryId: salary.id,
      }),
    });
    expect(incCatRes.status).toBe(200);
    expect((await req(`/api/transactions/${inc1.id}`)).json.categoryId).toBe(salary.id);

    const clearCatRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'categorize',
        transactionIds: [exp1.id, inc1.id],
        categoryId: null,
      }),
    });
    expect(clearCatRes.status).toBe(200);
    expect(clearCatRes.json.updatedCount).toBe(2);
    expect((await req(`/api/transactions/${exp1.id}`)).json.categoryId).toBeNull();
    expect((await req(`/api/transactions/${inc1.id}`)).json.categoryId).toBeNull();

    // 5. Bulk change account rejects invalid accountId with 404 and performs no partial writes
    const badAccRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'change_account',
        transactionIds: [exp1.id, splitTx.id],
        accountId: 'nonexistent-account',
      }),
    });
    expect(badAccRes.status).toBe(404);
    expect((await req(`/api/transactions/${exp1.id}`)).json.accountId).toBe(checking.id);

    // 6. Bulk change account moves standard + split rows, skips Transfer
    const moveRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'change_account',
        transactionIds: [exp1.id, splitTx.id, transfer.transaction.id],
        accountId: savings.id,
      }),
    });
    expect(moveRes.status).toBe(200);
    expect(moveRes.json).toEqual({
      action: 'change_account',
      updatedCount: 2,
      skippedTransferCount: 1,
    });
    expect((await req(`/api/transactions/${exp1.id}`)).json.accountId).toBe(savings.id);
    expect((await req(`/api/transactions/${splitTx.id}`)).json.accountId).toBe(savings.id);
    expect((await req(`/api/transactions/${transfer.transaction.id}`)).json.accountId).toBe(
      checking.id,
    );

    // 7. Bulk delete rejects if any transactionId is missing (404) without partial delete
    const badDelRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'delete',
        transactionIds: [exp1.id, 'missing-tx-id'],
      }),
    });
    expect(badDelRes.status).toBe(404);
    expect((await req(`/api/transactions/${exp1.id}`)).status).toBe(200);

    // 8. Bulk delete removes selected rows + unselected paired Transfer peer atomically
    const delRes = await req('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({
        action: 'delete',
        transactionIds: [exp1.id, splitTx.id, transfer.transaction.id],
      }),
    });
    expect(delRes.status).toBe(200);
    expect(delRes.json).toEqual({
      action: 'delete',
      deletedCount: 4,
      deletedPeerCount: 1,
    });
    expect((await req(`/api/transactions/${exp1.id}`)).status).toBe(404);
    expect((await req(`/api/transactions/${splitTx.id}`)).status).toBe(404);
    expect((await req(`/api/transactions/${transfer.transaction.id}`)).status).toBe(404);
    expect((await req(`/api/transactions/${transfer.peerTransaction.id}`)).status).toBe(404);
  });

  it('returns filtered summary on GET /api/transactions and exports full filtered CSV on GET /api/transactions/export', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-01-01',
      }),
    });
    const { json: savings } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Savings',
        type: 'savings',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-01-01',
      }),
    });
    const { json: groups } = await req('/api/categories');
    const groceries = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');

    // Create 3 non-transfer transactions in 2026-06 + 1 transfer + 1 transaction in 2026-05
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-06-01',
        payee: 'Payroll',
        amountCents: 200000,
        categoryId: null,
      }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-06-05',
        payee: 'Corner Market',
        amountCents: -4500,
        categoryId: groceries.id,
      }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-06-10',
        payee: 'Fresh Foods',
        amountCents: -5500,
        categoryId: groceries.id,
      }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'transfer',
        fromAccountId: checking.id,
        toAccountId: savings.id,
        date: '2026-06-12',
        amountCents: 50000,
      }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-05-20',
        payee: 'May Groceries',
        amountCents: -3000,
        categoryId: groceries.id,
      }),
    });

    // Paginated GET /api/transactions returns full-filter Cashflow summary (excluding Transfer)
    const paged = await req('/api/transactions?month=2026-06&limit=1&offset=0');
    expect(paged.status).toBe(200);
    expect(paged.json.transactions).toHaveLength(1);
    expect(paged.json.total).toBe(5);
    expect(paged.json.summary).toEqual({
      mode: 'cashflow',
      count: 3,
      inflowCents: 200000,
      outflowCents: 10000,
      netCents: 190000,
      transferVolumeCents: 0,
    });

    // Transfers-only GET /api/transactions switches to neutral transfer summary
    const transfers = await req('/api/transactions?month=2026-06&transfersOnly=true');
    expect(transfers.status).toBe(200);
    expect(transfers.json.summary).toEqual({
      mode: 'transfers',
      count: 2,
      inflowCents: 0,
      outflowCents: 0,
      netCents: 0,
      transferVolumeCents: 50000,
    });

    // GET /api/transactions/export returns all matching rows for active filters (not paginated)
    const exportRes = await app.request(
      `/api/transactions/export?month=2026-06&categoryId=${groceries.id}`,
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('content-type')).toContain('text/csv');
    expect(exportRes.headers.get('content-disposition')).toContain(
      'filename="budgetapp-transactions-2026-06.csv"',
    );
    expect(exportRes.headers.get('x-export-count')).toBe('2');
    expect(exportRes.headers.get('x-export-total')).toBe('2');
    expect(exportRes.headers.get('x-export-truncated')).toBe('false');

    const csv = await exportRes.text();
    const lines = csv.split('\r\n');
    expect(lines).toEqual([
      'Date,Account,Payee,Category,Amount,Type,Notes',
      '2026-06-10,Checking,Fresh Foods,Groceries,-55.00,Expense,',
      '2026-06-05,Checking,Corner Market,Groceries,-45.00,Expense,',
    ]);
  });

  it('returns recent distinct payee suggestions from GET /api/transactions/payees scoped to Member', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-01-01',
      }),
    });
    const { json: groups } = await req('/api/categories');
    const groceries = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');

    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-03-05',
        payee: 'Trader Joes',
        amountCents: -6200,
        categoryId: groceries.id,
      }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-03-06',
        payee: 'Blue Bottle Coffee',
        amountCents: -650,
        categoryId: null,
      }),
    });

    const { status, json } = await req('/api/transactions/payees?search=trader&limit=5');
    expect(status).toBe(200);
    expect(json).toEqual([
      {
        payee: 'Trader Joes',
        categoryId: groceries.id,
        categoryName: 'Groceries',
        lastUsedDate: '2026-03-05',
      },
    ]);
  });
});
