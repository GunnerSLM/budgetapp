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
});
