import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { isNull } from 'drizzle-orm';
import { createDatabase, type AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  categorizationRules,
  categoryGroups,
  importProfiles,
  monthlyBudgets,
  recurringItems,
  settings,
  transactions,
  transactionSplits,
} from '../db/schema.js';
import { createApp } from '../app.js';

function proxyHeaders(user: string, name: string, email: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    'Remote-User': user,
    'Remote-Name': name,
    'Remote-Email': email,
  };
}

describe('Per-Member Workspace Isolation & Legacy Owner Migration (Issue #3)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
    app = createApp(db, {
      authConfig: { trustProxy: true, nodeEnv: 'production' },
    });
  });

  afterEach(() => {
    sqlite.close();
  });

  async function reqAs(
    member: { user: string; name: string; email: string },
    path: string,
    init?: RequestInit,
  ) {
    const res = await app.request(path, {
      ...init,
      headers: {
        ...proxyHeaders(member.user, member.name, member.email),
        ...(init?.headers ?? {}),
      },
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  const alice = { user: 'alice', name: 'Alice Owner', email: 'alice@home.local' };
  const bob = { user: 'bob', name: 'Bob Member', email: 'bob@home.local' };

  it('provisions each subsequent Member with a clean slate and independent per-Member settings', async () => {
    // Provision Owner (Alice) and customize her settings
    const aliceSettingsRes = await reqAs(alice, '/api/settings');
    expect(aliceSettingsRes.status).toBe(200);
    expect(aliceSettingsRes.json.currencyCode).toBe('USD');

    const alicePatch = await reqAs(alice, '/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ currencyCode: 'EUR', locale: 'de-DE', theme: 'dark' }),
    });
    expect(alicePatch.status).toBe(200);
    expect(alicePatch.json.currencyCode).toBe('EUR');
    expect(alicePatch.json.theme).toBe('dark');

    // Provision second Member (Bob)
    const bobMe = await reqAs(bob, '/api/me');
    expect(bobMe.status).toBe(200);
    expect(bobMe.json.role).toBe('member');

    // Bob gets fresh default settings, unaffected by Alice's changes
    const bobSettings = await reqAs(bob, '/api/settings');
    expect(bobSettings.status).toBe(200);
    expect(bobSettings.json.currencyCode).toBe('USD');
    expect(bobSettings.json.locale).toBe('en-US');
    expect(bobSettings.json.theme).toBe('system');

    // Bob gets fresh starter categories with distinct IDs from Alice's
    const aliceCats = await reqAs(alice, '/api/categories');
    const bobCats = await reqAs(bob, '/api/categories');
    expect(aliceCats.json.length).toBeGreaterThan(0);
    expect(bobCats.json.length).toBe(aliceCats.json.length);

    const aliceGroupIds = new Set(aliceCats.json.map((g: { id: string }) => g.id));
    for (const g of bobCats.json as { id: string }[]) {
      expect(aliceGroupIds.has(g.id)).toBe(false);
    }

    // Bob starts with empty accounts, transactions, rules, recurring items, import profiles
    expect((await reqAs(bob, '/api/accounts')).json).toEqual([]);
    expect((await reqAs(bob, '/api/transactions')).json.transactions).toEqual([]);
    expect((await reqAs(bob, '/api/rules')).json).toEqual([]);
    expect((await reqAs(bob, '/api/recurring')).json).toEqual([]);
    expect((await reqAs(bob, '/api/import-profiles')).json).toEqual([]);
  });

  it('enforces strict cross-member isolation and rejects cross-member FK references across all endpoints', async () => {
    // --- Set up Alice's workspace ---
    const { json: aliceChecking } = await reqAs(alice, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Alice Checking',
        type: 'checking',
        openingBalanceCents: 200000,
        openingBalanceDate: '2026-10-01',
      }),
    });
    const { json: aliceSavings } = await reqAs(alice, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Alice Savings',
        type: 'savings',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-10-01',
      }),
    });

    const { json: aliceGroups } = await reqAs(alice, '/api/categories');
    const aliceExpenseGroup = aliceGroups.find((g: { kind: string }) => g.kind === 'expense');
    const aliceGroceries = aliceGroups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');
    const aliceDining = aliceGroups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Dining Out');

    const { json: aliceTx } = await reqAs(alice, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: aliceChecking.id,
        date: '2026-11-10',
        payee: 'Whole Foods Secret',
        amountCents: -12500,
        categoryId: aliceGroceries.id,
      }),
    });

    // Uncategorized tx for Alice to verify Bob's rule apply does not touch it
    const { json: aliceUncatTx } = await reqAs(alice, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: aliceChecking.id,
        date: '2026-11-12',
        payee: 'Coffee Bean',
        amountCents: -650,
        categoryId: null,
      }),
    });

    const { json: aliceRule } = await reqAs(alice, '/api/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'Coffee Bean',
        assignCategoryId: aliceDining.id,
        renamePayee: 'Alice Coffee',
        priority: 1,
        isActive: true,
      }),
    });

    const { json: aliceRecurring } = await reqAs(alice, '/api/recurring', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Alice Internet',
        payeePattern: 'ISP Corp',
        accountId: aliceChecking.id,
        categoryId: aliceGroceries.id,
        amountCents: -8000,
        cadence: 'monthly',
        nextDueDate: '2026-11-20',
        isActive: true,
      }),
    });

    const { json: aliceProfile } = await reqAs(alice, '/api/import-profiles', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Alice Bank CSV',
        accountId: aliceChecking.id,
        dateColumn: 'Date',
        dateFormat: 'YYYY-MM-DD',
        payeeColumn: 'Payee',
        amountColumn: 'Amount',
        invertSign: false,
        skipRows: 0,
      }),
    });

    await reqAs(alice, `/api/budgets/2026-11/categories/${aliceGroceries.id}`, {
      method: 'PUT',
      body: JSON.stringify({ limitCents: 75000, applyToDefault: false }),
    });

    // --- Set up Bob's workspace ---
    const { json: bobChecking } = await reqAs(bob, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bob Checking',
        type: 'checking',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-10-01',
      }),
    });

    const { json: bobGroups } = await reqAs(bob, '/api/categories');
    const bobGroceries = bobGroups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');
    const bobDining = bobGroups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Dining Out');

    const { json: bobTx } = await reqAs(bob, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: bobChecking.id,
        date: '2026-11-11',
        payee: 'Bob Market',
        amountCents: -2000,
        categoryId: bobGroceries.id,
      }),
    });

    // 1. Accounts isolation
    const bobAccounts = await reqAs(bob, '/api/accounts');
    expect(bobAccounts.json.map((a: { id: string }) => a.id)).toEqual([bobChecking.id]);
    expect(
      (
        await reqAs(bob, `/api/accounts/${aliceChecking.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: 'Hijacked' }),
        })
      ).status,
    ).toBe(404);
    expect((await reqAs(bob, `/api/accounts/${aliceChecking.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );

    // 2. Category groups & categories isolation
    expect(
      (
        await reqAs(bob, `/api/category-groups/${aliceExpenseGroup.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: 'Hijacked' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (await reqAs(bob, `/api/category-groups/${aliceExpenseGroup.id}`, { method: 'DELETE' }))
        .status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, '/api/categories', {
          method: 'POST',
          body: JSON.stringify({
            groupId: aliceExpenseGroup.id,
            name: 'Injected',
            defaultMonthlyLimitCents: 1000,
            rolloverEnabled: false,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/categories/${aliceGroceries.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: 'Hijacked' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/categories/${bobGroceries.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ groupId: aliceExpenseGroup.id }),
        })
      ).status,
    ).toBe(404);
    expect(
      (await reqAs(bob, `/api/categories/${aliceGroceries.id}`, { method: 'DELETE' })).status,
    ).toBe(404);

    // 3. Monthly budgets isolation
    const bobBudget = await reqAs(bob, '/api/budgets/2026-11');
    expect(bobBudget.status).toBe(200);
    expect(bobBudget.json.summary.totalSpentCents).toBe(2000);
    expect(
      (
        await reqAs(bob, `/api/budgets/2026-11/categories/${aliceGroceries.id}`, {
          method: 'PUT',
          body: JSON.stringify({ limitCents: 100, applyToDefault: false }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/budgets/2026-11/categories/${aliceGroceries.id}`, {
          method: 'DELETE',
        })
      ).status,
    ).toBe(404);

    // 4. Transactions isolation & cross-member FK rejection
    const bobList = await reqAs(bob, '/api/transactions');
    expect(bobList.json.total).toBe(1);
    expect(bobList.json.transactions[0].id).toBe(bobTx.id);
    expect((await reqAs(bob, `/api/transactions?accountId=${aliceChecking.id}`)).json.total).toBe(0);
    expect((await reqAs(bob, `/api/transactions?categoryId=${aliceGroceries.id}`)).json.total).toBe(
      0,
    );
    expect((await reqAs(bob, '/api/transactions?search=Secret')).json.total).toBe(0);
    expect((await reqAs(bob, `/api/transactions/${aliceTx.id}`)).status).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/transactions/${aliceTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ payee: 'Hijacked' }),
        })
      ).status,
    ).toBe(404);
    expect((await reqAs(bob, `/api/transactions/${aliceTx.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );

    // Cross-member account/category/split/transfer creation rejected
    expect(
      (
        await reqAs(bob, '/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'standard',
            accountId: aliceChecking.id,
            date: '2026-11-15',
            payee: 'Bad',
            amountCents: -100,
            categoryId: bobGroceries.id,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, '/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'standard',
            accountId: bobChecking.id,
            date: '2026-11-15',
            payee: 'Bad Cat',
            amountCents: -100,
            categoryId: aliceGroceries.id,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, '/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'standard',
            accountId: bobChecking.id,
            date: '2026-11-15',
            payee: 'Bad Split',
            amountCents: -1000,
            splits: [
              { categoryId: bobGroceries.id, amountCents: -500 },
              { categoryId: aliceDining.id, amountCents: -500 },
            ],
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, '/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'transfer',
            fromAccountId: bobChecking.id,
            toAccountId: aliceSavings.id,
            date: '2026-11-15',
            amountCents: 1000,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/transactions/${bobTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ accountId: aliceChecking.id }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/transactions/${bobTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ categoryId: aliceGroceries.id }),
        })
      ).status,
    ).toBe(404);

    // 5. Rules isolation (including /apply not touching Alice's uncategorized tx)
    expect((await reqAs(bob, '/api/rules')).json).toEqual([]);
    expect(
      (
        await reqAs(bob, '/api/rules', {
          method: 'POST',
          body: JSON.stringify({
            matchField: 'payee',
            matchType: 'contains',
            pattern: 'Coffee Bean',
            assignCategoryId: aliceDining.id,
            priority: 1,
            isActive: true,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/rules/${aliceRule.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ pattern: 'Hijacked' }),
        })
      ).status,
    ).toBe(404);
    expect((await reqAs(bob, `/api/rules/${aliceRule.id}`, { method: 'DELETE' })).status).toBe(404);

    // Bob creates a rule matching "Coffee Bean" and applies it — must NOT touch Alice's uncategorized tx
    await reqAs(bob, '/api/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'Coffee Bean',
        assignCategoryId: bobDining.id,
        renamePayee: 'Bob Coffee',
        priority: 1,
        isActive: true,
      }),
    });
    const bobApply = await reqAs(bob, '/api/rules/apply', { method: 'POST' });
    expect(bobApply.status).toBe(200);
    expect(bobApply.json.updatedCount).toBe(0);

    const aliceUncatAfter = await reqAs(alice, `/api/transactions/${aliceUncatTx.id}`);
    expect(aliceUncatAfter.json.categoryId).toBeNull();
    expect(aliceUncatAfter.json.payee).toBe('Coffee Bean');

    // 6. Recurring items isolation
    expect((await reqAs(bob, '/api/recurring')).json).toEqual([]);
    expect(
      (
        await reqAs(bob, '/api/recurring', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Bad Rec',
            payeePattern: 'ISP',
            accountId: aliceChecking.id,
            categoryId: bobGroceries.id,
            amountCents: -5000,
            cadence: 'monthly',
            nextDueDate: '2026-11-20',
            isActive: true,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, '/api/recurring', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Bad Rec Cat',
            payeePattern: 'ISP',
            accountId: bobChecking.id,
            categoryId: aliceGroceries.id,
            amountCents: -5000,
            cadence: 'monthly',
            nextDueDate: '2026-11-20',
            isActive: true,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/recurring/${aliceRecurring.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: 'Hijacked' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (await reqAs(bob, `/api/recurring/${aliceRecurring.id}`, { method: 'DELETE' })).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, `/api/recurring/${aliceRecurring.id}/log`, {
          method: 'POST',
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(404);

    // 7. Import profiles & imports isolation
    expect((await reqAs(bob, '/api/import-profiles')).json).toEqual([]);
    expect(
      (
        await reqAs(bob, '/api/import-profiles', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Bad Profile',
            accountId: aliceChecking.id,
            dateColumn: 'Date',
            dateFormat: 'YYYY-MM-DD',
            payeeColumn: 'Payee',
            amountColumn: 'Amount',
            invertSign: false,
            skipRows: 0,
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (await reqAs(bob, `/api/import-profiles/${aliceProfile.id}`, { method: 'DELETE' })).status,
    ).toBe(404);

    const csv = 'Date,Payee,Amount\n2026-11-20,ISP Corp,-80.00\n';
    expect(
      (
        await reqAs(bob, '/api/imports/preview', {
          method: 'POST',
          body: JSON.stringify({ accountId: aliceChecking.id, fileName: 'stmt.csv', content: csv }),
        })
      ).status,
    ).toBe(404);

    // Preview on Bob's account must NOT match Alice's recurring item ("ISP Corp")
    const bobPreview = await reqAs(bob, '/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({ accountId: bobChecking.id, fileName: 'stmt.csv', content: csv }),
    });
    expect(bobPreview.status).toBe(200);
    expect(bobPreview.json.rows[0].matchedRecurringId).toBeNull();

    // Commit with Alice's account, category, or recurring item is rejected
    expect(
      (
        await reqAs(bob, '/api/imports/commit', {
          method: 'POST',
          body: JSON.stringify({
            accountId: aliceChecking.id,
            rows: [{ date: '2026-11-20', payee: 'X', amountCents: -100 }],
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await reqAs(bob, '/api/imports/commit', {
          method: 'POST',
          body: JSON.stringify({
            accountId: bobChecking.id,
            rows: [
              {
                date: '2026-11-20',
                payee: 'X',
                amountCents: -100,
                categoryId: aliceGroceries.id,
              },
            ],
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await reqAs(bob, '/api/imports/commit', {
          method: 'POST',
          body: JSON.stringify({
            accountId: bobChecking.id,
            rows: [
              {
                date: '2026-11-20',
                payee: 'X',
                amountCents: -100,
                recurringItemId: aliceRecurring.id,
              },
            ],
          }),
        })
      ).status,
    ).toBe(400);

    // 8. Overview & Trends isolation
    const aliceOverview = await reqAs(alice, '/api/reports/overview?month=2026-11');
    const bobOverview = await reqAs(bob, '/api/reports/overview?month=2026-11');
    expect(aliceOverview.json.summary.spentCents).toBe(13150);
    expect(aliceOverview.json.upcomingRecurring).toHaveLength(1);
    expect(bobOverview.json.summary.spentCents).toBe(2000);
    expect(bobOverview.json.upcomingRecurring).toHaveLength(0);
    expect(bobOverview.json.recentTransactions.map((t: { id: string }) => t.id)).toEqual([
      bobTx.id,
    ]);

    const aliceTrends = await reqAs(alice, '/api/reports/trends?months=6&endMonth=2026-11');
    const bobTrends = await reqAs(bob, '/api/reports/trends?months=6&endMonth=2026-11');
    expect(aliceTrends.json.summary.totalSpentCents).toBe(13150);
    expect(bobTrends.json.summary.totalSpentCents).toBe(2000);
  });

  it('migrates all pre-existing single-user legacy rows atomically to the first-run Owner', async () => {
    // Seed a simulated pre-multi-member database with member_id = NULL across all 9 tables
    const legacyAccountId = crypto.randomUUID();
    const legacyGroupId = crypto.randomUUID();
    const legacyCatId = crypto.randomUUID();
    const legacyCat2Id = crypto.randomUUID();
    const legacyBudgetId = crypto.randomUUID();
    const legacyRecurringId = crypto.randomUUID();
    const legacyTxId = crypto.randomUUID();
    const legacySplitTxId = crypto.randomUUID();
    const legacyRuleId = crypto.randomUUID();
    const legacyProfileId = crypto.randomUUID();
    const now = '2026-10-01T00:00:00.000Z';

    db.insert(settings)
      .values({ id: 1, memberId: null, currencyCode: 'GBP', locale: 'en-GB', theme: 'dark' })
      .run();
    db.insert(accounts)
      .values({
        id: legacyAccountId,
        memberId: null,
        name: 'Legacy Checking',
        type: 'checking',
        openingBalanceCents: 150000,
        openingBalanceDate: '2026-09-01',
        isArchived: false,
        createdAt: now,
      })
      .run();
    db.insert(categoryGroups)
      .values({ id: legacyGroupId, memberId: null, name: 'Legacy Living', kind: 'expense', sortOrder: 0 })
      .run();
    db.insert(categories)
      .values({
        id: legacyCatId,
        memberId: null,
        groupId: legacyGroupId,
        name: 'Legacy Rent',
        icon: null,
        color: '#333333',
        defaultMonthlyLimitCents: 120000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 0,
      })
      .run();
    db.insert(categories)
      .values({
        id: legacyCat2Id,
        memberId: null,
        groupId: legacyGroupId,
        name: 'Legacy Utilities',
        icon: null,
        color: '#555555',
        defaultMonthlyLimitCents: 15000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 1,
      })
      .run();
    db.insert(monthlyBudgets)
      .values({
        id: legacyBudgetId,
        memberId: null,
        categoryId: legacyCatId,
        month: '2026-11',
        limitCents: 130000,
      })
      .run();
    db.insert(recurringItems)
      .values({
        id: legacyRecurringId,
        memberId: null,
        name: 'Legacy Landlord',
        payeePattern: 'Landlord',
        accountId: legacyAccountId,
        categoryId: legacyCatId,
        amountCents: -120000,
        cadence: 'monthly',
        nextDueDate: '2026-11-01',
        isActive: true,
      })
      .run();
    db.insert(transactions)
      .values({
        id: legacyTxId,
        memberId: null,
        accountId: legacyAccountId,
        date: '2026-11-01',
        payee: 'Landlord',
        notes: 'Nov rent',
        amountCents: -120000,
        categoryId: legacyCatId,
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: legacyRecurringId,
        importHash: null,
        externalId: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(transactions)
      .values({
        id: legacySplitTxId,
        memberId: null,
        accountId: legacyAccountId,
        date: '2026-11-05',
        payee: 'Combo Bill',
        notes: null,
        amountCents: -10000,
        categoryId: null,
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: null,
        importHash: null,
        externalId: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(transactionSplits)
      .values([
        {
          id: crypto.randomUUID(),
          transactionId: legacySplitTxId,
          categoryId: legacyCatId,
          amountCents: -6000,
          memo: null,
        },
        {
          id: crypto.randomUUID(),
          transactionId: legacySplitTxId,
          categoryId: legacyCat2Id,
          amountCents: -4000,
          memo: null,
        },
      ])
      .run();
    db.insert(categorizationRules)
      .values({
        id: legacyRuleId,
        memberId: null,
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'Landlord',
        assignCategoryId: legacyCatId,
        renamePayee: null,
        priority: 1,
        isActive: true,
      })
      .run();
    db.insert(importProfiles)
      .values({
        id: legacyProfileId,
        memberId: null,
        name: 'Legacy CSV',
        accountId: legacyAccountId,
        dateColumn: 'Date',
        dateFormat: 'YYYY-MM-DD',
        payeeColumn: 'Payee',
        amountColumn: 'Amount',
        inflowColumn: null,
        outflowColumn: null,
        invertSign: false,
        skipRows: 0,
      })
      .run();

    // First-run Owner arrives and claims all legacy data atomically
    const ownerMe = await reqAs(alice, '/api/me');
    expect(ownerMe.status).toBe(200);
    expect(ownerMe.json.role).toBe('owner');

    // Verify zero unassigned rows remain across all 9 tables
    expect(db.select().from(settings).where(isNull(settings.memberId)).all()).toHaveLength(0);
    expect(db.select().from(accounts).where(isNull(accounts.memberId)).all()).toHaveLength(0);
    expect(
      db.select().from(categoryGroups).where(isNull(categoryGroups.memberId)).all(),
    ).toHaveLength(0);
    expect(db.select().from(categories).where(isNull(categories.memberId)).all()).toHaveLength(0);
    expect(
      db.select().from(monthlyBudgets).where(isNull(monthlyBudgets.memberId)).all(),
    ).toHaveLength(0);
    expect(
      db.select().from(recurringItems).where(isNull(recurringItems.memberId)).all(),
    ).toHaveLength(0);
    expect(db.select().from(transactions).where(isNull(transactions.memberId)).all()).toHaveLength(
      0,
    );
    expect(
      db.select().from(categorizationRules).where(isNull(categorizationRules.memberId)).all(),
    ).toHaveLength(0);
    expect(
      db.select().from(importProfiles).where(isNull(importProfiles.memberId)).all(),
    ).toHaveLength(0);

    // Owner sees all migrated data intact (without overwriting custom settings or categories)
    const ownerSettings = await reqAs(alice, '/api/settings');
    expect(ownerSettings.json.currencyCode).toBe('GBP');
    expect(ownerSettings.json.locale).toBe('en-GB');
    expect(ownerSettings.json.theme).toBe('dark');

    const ownerAccounts = await reqAs(alice, '/api/accounts');
    expect(ownerAccounts.json).toHaveLength(1);
    expect(ownerAccounts.json[0].id).toBe(legacyAccountId);
    expect(ownerAccounts.json[0].balanceCents).toBe(20000); // 150000 - 120000 - 10000

    const ownerGroups = await reqAs(alice, '/api/categories');
    expect(ownerGroups.json).toHaveLength(1);
    expect(ownerGroups.json[0].name).toBe('Legacy Living');

    const ownerBudget = await reqAs(alice, '/api/budgets/2026-11');
    expect(ownerBudget.json.summary.totalBudgetedCents).toBe(145000); // 130000 override + 15000
    expect(ownerBudget.json.summary.totalSpentCents).toBe(130000); // 120000 + 6000 + 4000

    expect((await reqAs(alice, '/api/rules')).json).toHaveLength(1);
    expect((await reqAs(alice, '/api/recurring')).json).toHaveLength(1);
    expect((await reqAs(alice, '/api/import-profiles')).json).toHaveLength(1);

    // Second Member (Bob) starts with a clean slate and cannot see any legacy data
    const bobSettings = await reqAs(bob, '/api/settings');
    expect(bobSettings.json.currencyCode).toBe('USD');
    expect((await reqAs(bob, '/api/accounts')).json).toEqual([]);
    expect((await reqAs(bob, '/api/transactions')).json.transactions).toEqual([]);
    expect((await reqAs(bob, '/api/rules')).json).toEqual([]);
    expect((await reqAs(bob, '/api/recurring')).json).toEqual([]);
    expect((await reqAs(bob, '/api/import-profiles')).json).toEqual([]);
    expect((await reqAs(bob, '/api/categories')).json.length).toBeGreaterThan(1); // fresh starter groups
  });

  it('cascades deletion cleanly when Owner removes a Member with split transactions', async () => {
    // Provision Owner and Bob
    await reqAs(alice, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Alice Main',
        type: 'checking',
        openingBalanceCents: 10000,
        openingBalanceDate: '2026-10-01',
      }),
    });

    const { json: bobMe } = await reqAs(bob, '/api/me');
    const { json: bobAcc } = await reqAs(bob, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bob Main',
        type: 'checking',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-10-01',
      }),
    });
    const { json: bobGroups } = await reqAs(bob, '/api/categories');
    const bobCats = bobGroups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );

    // Create a split transaction for Bob (exercises ON DELETE RESTRICT on transaction_splits.category_id)
    const splitRes = await reqAs(bob, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: bobAcc.id,
        date: '2026-11-10',
        payee: 'Target',
        amountCents: -5000,
        splits: [
          { categoryId: bobCats[0].id, amountCents: -3000 },
          { categoryId: bobCats[1].id, amountCents: -2000 },
        ],
      }),
    });
    expect(splitRes.status).toBe(201);

    // Owner removes Bob
    const delRes = await reqAs(alice, `/api/owner/members/${bobMe.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    expect(delRes.json.deleted).toBe(true);

    // Alice's workspace is completely intact
    const aliceAccounts = await reqAs(alice, '/api/accounts');
    expect(aliceAccounts.json).toHaveLength(1);
    expect(aliceAccounts.json[0].name).toBe('Alice Main');
  });

  it('rejects cross-Member Account and Category references in Account Split with 404 and zero rows written', async () => {
    const { json: aliceAcc } = await reqAs(alice, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Alice Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-10-01',
      }),
    });
    const { json: aliceGroups } = await reqAs(alice, '/api/categories');
    const aliceGroceries = aliceGroups
      .flatMap((g: { categories: { id: string; name: string }[] }) => g.categories)
      .find((c: { name: string }) => c.name === 'Groceries');

    const { json: bobChecking } = await reqAs(bob, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bob Checking',
        type: 'checking',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-10-01',
      }),
    });
    const { json: bobSavings } = await reqAs(bob, '/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bob Savings',
        type: 'savings',
        openingBalanceCents: 25000,
        openingBalanceDate: '2026-10-01',
      }),
    });

    // Bob tries to include Alice's Account in an Account Split
    const crossAccRes = await reqAs(bob, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-11-15',
        payee: 'Cross Account Split',
        amountCents: 10000,
        allocations: [
          { accountId: bobChecking.id, amountCents: 5000 },
          { accountId: aliceAcc.id, amountCents: 5000 },
        ],
      }),
    });
    expect(crossAccRes.status).toBe(404);

    // Bob tries to assign Alice's Category in an Account Split
    const crossCatRes = await reqAs(bob, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'account_split',
        date: '2026-11-15',
        payee: 'Cross Category Split',
        amountCents: -10000,
        categoryId: aliceGroceries.id,
        allocations: [
          { accountId: bobChecking.id, amountCents: -6000 },
          { accountId: bobSavings.id, amountCents: -4000 },
        ],
      }),
    });
    expect(crossCatRes.status).toBe(404);

    // Zero transactions created for either Member
    expect((await reqAs(bob, '/api/transactions')).json.total).toBe(0);
    expect((await reqAs(alice, '/api/transactions')).json.total).toBe(0);
  });
});
