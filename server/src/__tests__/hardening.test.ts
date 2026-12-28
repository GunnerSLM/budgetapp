import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import {
  isoDateSchema,
  parseCurrencyToCents,
  validateSafeRegex,
  yearMonthSchema,
} from '@budgetapp/shared';
import { createDatabase } from '../db/index.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('BudgetApp Hardening — Data Integrity, Parsing & Security', () => {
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
    return { status: res.status, json, headers: res.headers };
  }

  it('parses +, accounting parentheses, multi-currency symbols, and European decimals', () => {
    expect(parseCurrencyToCents('+100.00')).toBe(10000);
    expect(parseCurrencyToCents('(45.99)')).toBe(-4599);
    expect(parseCurrencyToCents('($1,234.56)')).toBe(-123456);
    expect(parseCurrencyToCents('€45,50')).toBe(4550);
    expect(parseCurrencyToCents('-€1.234,56')).toBe(-123456);
    expect(parseCurrencyToCents('£12.34')).toBe(1234);
    expect(parseCurrencyToCents('1,200')).toBe(120000);
    expect(parseCurrencyToCents('')).toBeNull();
    expect(parseCurrencyToCents('abc')).toBeNull();
  });

  it('validates real calendar dates in Zod schemas and CSV import preview', async () => {
    expect(isoDateSchema.safeParse('2026-02-31').success).toBe(false);
    expect(isoDateSchema.safeParse('2024-02-29').success).toBe(true);
    expect(isoDateSchema.safeParse('2026-02-29').success).toBe(false);
    expect(yearMonthSchema.safeParse('2026-13').success).toBe(false);
    expect(yearMonthSchema.safeParse('2026-00').success).toBe(false);
    expect(yearMonthSchema.safeParse('2026-12').success).toBe(true);

    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 0,
        openingBalanceDate: '2026-01-01',
      }),
    });

    const { status, json: preview } = await req('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        fileName: 'dates.csv',
        content: 'Date,Payee,Amount\n31/12/2026,Valid,-10.00\n2026-02-31,Invalid,-10.00',
      }),
    });
    expect(status).toBe(200);
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0].date).toBe('2026-12-31');
    expect(preview.parseErrors).toHaveLength(1);
  });

  it('includes archived categories in historical monthly budget & overview totals', async () => {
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
    const groceries = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');

    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-05',
        payee: 'Market',
        amountCents: -7500,
        categoryId: groceries.id,
      }),
    });

    // Archive Groceries
    await req(`/api/categories/${groceries.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isArchived: true }),
    });

    const { json: budget } = await req('/api/budgets/2026-12');
    const { json: trends } = await req('/api/reports/trends?months=6&endMonth=2026-12');

    expect(budget.summary.totalSpentCents).toBe(7500);
    expect(trends.summary.totalSpentCents).toBe(7500);
  });

  it('converts surviving transfer peers to normal transactions when deleting an account', async () => {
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

    const { json: created } = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'transfer',
        fromAccountId: checking.id,
        toAccountId: savings.id,
        date: '2026-12-03',
        amountCents: 20000,
      }),
    });

    const peerId = created.peerTransaction.id;

    // Delete Checking account
    const { status: delStatus } = await req(`/api/accounts/${checking.id}`, { method: 'DELETE' });
    expect(delStatus).toBe(200);

    // Surviving peer in Savings should no longer be an orphaned transfer
    const { json: surviving } = await req(`/api/transactions/${peerId}`);
    expect(surviving.isTransfer).toBe(false);
    expect(surviving.transferPeerId).toBeNull();
  });

  it('returns 409 Conflict when deleting a category or group referenced by transaction splits', async () => {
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
      (g: { id: string; categories: { id: string; name: string; groupId: string }[] }) =>
        g.categories,
    );
    const groceries = allCats.find((c: { name: string }) => c.name === 'Groceries');
    const dining = allCats.find((c: { name: string }) => c.name === 'Dining Out');

    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-04',
        payee: 'Target',
        amountCents: -10000,
        splits: [
          { categoryId: groceries.id, amountCents: -6000 },
          { categoryId: dining.id, amountCents: -4000 },
        ],
      }),
    });

    const { status: catStatus } = await req(`/api/categories/${groceries.id}`, {
      method: 'DELETE',
    });
    expect(catStatus).toBe(409);

    const { status: grpStatus } = await req(`/api/category-groups/${groceries.groupId}`, {
      method: 'DELETE',
    });
    expect(grpStatus).toBe(409);
  });

  it('enforces account match & date proximity on recurring auto-match and validates regex rules', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-01-01',
      }),
    });
    const { json: card } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Card',
        type: 'credit_card',
        openingBalanceCents: 0,
        openingBalanceDate: '2026-01-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const subs = groups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Subscriptions');

    await req('/api/recurring', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Netflix',
        payeePattern: 'NETFLIX',
        accountId: checking.id,
        categoryId: subs.id,
        amountCents: -1599,
        cadence: 'monthly',
        nextDueDate: '2026-12-10',
      }),
    });

    // Same payee & amount, but different account -> should NOT match
    const { json: wrongAcctPreview } = await req('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: card.id,
        fileName: 'card.csv',
        content: 'Date,Description,Amount\n2026-12-10,NETFLIX.COM,-15.99',
      }),
    });
    expect(wrongAcctPreview.rows[0].matchedRecurringId).toBeNull();

    // Same account & exact amount, but 3 months earlier -> should NOT match
    const { json: oldMonthPreview } = await req('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        fileName: 'old.csv',
        content: 'Date,Description,Amount\n2026-09-10,NETFLIX.COM,-15.99',
      }),
    });
    expect(oldMonthPreview.rows[0].matchedRecurringId).toBeNull();

    // Regex ReDoS & invalid syntax rejection
    expect(validateSafeRegex('(a+)+$').valid).toBe(false);
    expect(validateSafeRegex('[unclosed').valid).toBe(false);
    expect(validateSafeRegex('^starbucks\\s+#\\d+$').valid).toBe(true);

    const { status: badRegexStatus } = await req('/api/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'regex',
        pattern: '(a+)+$',
      }),
    });
    expect(badRegexStatus).toBe(400);
  });

  it('restricts CORS to allowed local origins and escapes LIKE wildcards in transaction search', async () => {
    const allowedRes = await app.request('/api/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

    const blockedRes = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(blockedRes.headers.get('access-control-allow-origin')).toBeNull();

    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-05',
        payee: 'Coffee Shop',
        amountCents: -500,
      }),
    });

    // Literal '%' search should NOT act as a wildcard matching 'Coffee Shop'
    const { json: searchRes } = await req('/api/transactions?search=%25&limit=-1');
    expect(searchRes.transactions).toHaveLength(0);
  });
});
