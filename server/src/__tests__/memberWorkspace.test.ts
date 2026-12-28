import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { accounts, categories, categoryGroups, members, transactions } from '../db/schema.js';
import {
  createMemberWorkspace,
  WorkspaceOwnershipError,
} from '../services/memberWorkspace.js';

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

describe('MemberWorkspace seam', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
    insertMember(db, 'member-a', 'owner');
    insertMember(db, 'member-b', 'member');
  });

  afterEach(() => {
    sqlite.close();
  });

  it('isolates scoped CRUD reads, writes, counts, and ownership checks per Member', () => {
    const wsA = createMemberWorkspace(db, 'member-a');
    const wsB = createMemberWorkspace(db, 'member-b');

    const accA = wsA.insert(accounts, {
      id: crypto.randomUUID(),
      name: 'A Checking',
      type: 'checking',
      openingBalanceCents: 10000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const accB = wsB.insert(accounts, {
      id: crypto.randomUUID(),
      name: 'B Checking',
      type: 'checking',
      openingBalanceCents: 20000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    expect(wsA.findAll(accounts).map((a) => a.id)).toEqual([accA.id]);
    expect(wsB.findAll(accounts).map((a) => a.id)).toEqual([accB.id]);
    expect(wsA.count(accounts)).toBe(1);
    expect(wsA.findById(accounts, accA.id)?.name).toBe('A Checking');
    expect(wsA.findById(accounts, accB.id)).toBeUndefined();
    expect(wsA.findFirst(accounts, eq(accounts.id, accB.id))).toBeUndefined();

    // Ownership checks reject foreign IDs
    expect(wsA.allExist(accounts, [accA.id, accA.id])).toBe(true);
    expect(wsA.allExist(accounts, [accA.id, accB.id])).toBe(false);
    expect(wsA.allExist(accounts, [])).toBe(true);

    // Cross-Member update and delete are no-ops
    expect(wsA.updateById(accounts, accB.id, { name: 'Hacked' })).toBeUndefined();
    wsA.updateWhere(accounts, eq(accounts.id, accB.id), { name: 'Hacked' });
    wsA.deleteById(accounts, accB.id);
    wsA.deleteWhere(accounts, eq(accounts.id, accB.id));
    expect(wsB.findById(accounts, accB.id)?.name).toBe('B Checking');

    // Same-Member update and delete succeed
    expect(wsA.updateById(accounts, accA.id, { name: 'A Primary' })?.name).toBe('A Primary');
    wsA.deleteById(accounts, accA.id);
    expect(wsA.count(accounts)).toBe(0);
    expect(wsB.count(accounts)).toBe(1);
  });

  it('isolates settings, name maps, account balances, splits, and monthly aggregates per Member', () => {
    const wsA = createMemberWorkspace(db, 'member-a');
    const wsB = createMemberWorkspace(db, 'member-b');

    // Settings
    const settingsA = wsA.getOrCreateSettings();
    const settingsB = wsB.getOrCreateSettings();
    expect(settingsA.currencyCode).toBe('USD');
    wsA.updateSettings({ currencyCode: 'EUR' });
    expect(wsA.getOrCreateSettings().currencyCode).toBe('EUR');
    expect(wsB.getOrCreateSettings().currencyCode).toBe('USD');
    expect(settingsB.id).not.toBe(settingsA.id);

    // Accounts + Categories for both Members
    const accA = wsA.insert(accounts, {
      id: 'acc-a',
      name: 'A Checking',
      type: 'checking',
      openingBalanceCents: 100000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const accB = wsB.insert(accounts, {
      id: 'acc-b',
      name: 'B Checking',
      type: 'checking',
      openingBalanceCents: 50000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const grpA = wsA.insert(categoryGroups, { id: 'grp-a', name: 'Living', kind: 'expense', sortOrder: 0 });
    const grpB = wsB.insert(categoryGroups, { id: 'grp-b', name: 'Living', kind: 'expense', sortOrder: 0 });
    const catA1 = wsA.insert(categories, {
      id: 'cat-a1',
      groupId: grpA.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });
    const catA2 = wsA.insert(categories, {
      id: 'cat-a2',
      groupId: grpA.id,
      name: 'Household',
      defaultMonthlyLimitCents: 20000,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 1,
    });
    const catB1 = wsB.insert(categories, {
      id: 'cat-b1',
      groupId: grpB.id,
      name: 'B Groceries',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });

    // Hydration lookup maps
    expect(wsA.getAccountNameMap().get(accA.id)).toBe('A Checking');
    expect(wsA.getAccountNameMap().has(accB.id)).toBe(false);
    expect(wsA.getCategoryNameMap().get(catA1.id)).toBe('Groceries');
    expect(wsA.getCategoryNameMap().has(catB1.id)).toBe(false);

    // Transactions: A has a split expense (-10000 = -6000 + -4000) and an uncategorized expense (-2500)
    // B has a direct expense (-30000)
    const now = '2026-03-10T00:00:00.000Z';
    const txA1 = wsA.insert(transactions, {
      id: 'tx-a1',
      accountId: accA.id,
      date: '2026-03-10',
      payee: 'Superstore',
      notes: null,
      amountCents: -10000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.replaceSplitsForTransaction(txA1.id, [
      { categoryId: catA1.id, amountCents: -6000, memo: 'Food' },
      { categoryId: catA2.id, amountCents: -4000, memo: 'Soap' },
    ]);
    wsA.insert(transactions, {
      id: 'tx-a2',
      accountId: accA.id,
      date: '2026-03-12',
      payee: 'Corner Shop',
      notes: null,
      amountCents: -2500,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    const txB1 = wsB.insert(transactions, {
      id: 'tx-b1',
      accountId: accB.id,
      date: '2026-03-10',
      payee: 'B Market',
      notes: null,
      amountCents: -30000,
      categoryId: catB1.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // Account balances isolated
    expect(wsA.getAccountWithBalance(accA.id)?.balanceCents).toBe(87500);
    expect(wsA.getAccountWithBalance(accB.id)).toBeNull();
    expect(wsB.listAccountsWithBalances(false).map((a) => ({ id: a.id, bal: a.balanceCents }))).toEqual([
      { id: accB.id, bal: 20000 },
    ]);

    // Split queries isolated
    expect(wsA.listSplitsForTransactions([txA1.id, txB1.id])).toHaveLength(2);
    expect(wsB.listSplitsForTransactions([txA1.id])).toHaveLength(0);
    expect(wsA.hasSplitReferencingCategories([catA1.id])).toBe(true);
    expect(wsB.hasSplitReferencingCategories([catA1.id])).toBe(false);

    // Cross-Member replaceSplitsForTransaction does not touch Member A's splits
    wsB.replaceSplitsForTransaction(txA1.id, []);
    expect(wsA.listSplitsForTransactions([txA1.id])).toHaveLength(2);

    // Monthly financial aggregates isolated
    const netA = wsA.loadCategoryMonthNetAmounts('2026-03', '2026-03');
    expect(netA.get(`${catA1.id}|2026-03`)).toBe(-6000);
    expect(netA.get(`${catA2.id}|2026-03`)).toBe(-4000);
    expect(netA.has(`${catB1.id}|2026-03`)).toBe(false);

    const uncatA = wsA.loadUncategorizedTotalsByMonth('2026-03', '2026-03');
    expect(uncatA).toEqual([{ month: '2026-03', expenseCents: 2500, incomeCents: 0 }]);
    expect(wsB.loadUncategorizedTotalsByMonth('2026-03', '2026-03')).toEqual([]);
  });

  it('keeps transactions atomic and scoped to the Member', () => {
    const wsA = createMemberWorkspace(db, 'member-a');

    expect(() => {
      wsA.transaction((txWs) => {
        txWs.insert(accounts, {
          id: 'tx-rollback-acc',
          name: 'Temp Account',
          type: 'cash',
          openingBalanceCents: 0,
          openingBalanceDate: '2026-01-01',
          isArchived: false,
          createdAt: '2026-01-01T00:00:00.000Z',
        });
        throw new Error('boom');
      });
    }).toThrow('boom');

    expect(wsA.findById(accounts, 'tx-rollback-acc')).toBeUndefined();
  });

  it('rejects cross-Member foreign key references on writes at the workspace seam', () => {
    const wsA = createMemberWorkspace(db, 'member-a');
    const wsB = createMemberWorkspace(db, 'member-b');

    const accA = wsA.insert(accounts, {
      id: 'fk-acc-a',
      name: 'A Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const accB = wsB.insert(accounts, {
      id: 'fk-acc-b',
      name: 'B Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const grpB = wsB.insert(categoryGroups, {
      id: 'fk-grp-b',
      name: 'B Living',
      kind: 'expense',
      sortOrder: 0,
    });
    const catB = wsB.insert(categories, {
      id: 'fk-cat-b',
      groupId: grpB.id,
      name: 'B Groceries',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });

    // Insert referencing another Member's groupId
    expect(() =>
      wsA.insert(categories, {
        id: 'bad-cat',
        groupId: grpB.id,
        name: 'Hijacked',
        defaultMonthlyLimitCents: 0,
        rolloverEnabled: false,
        isArchived: false,
        sortOrder: 0,
      }),
    ).toThrow(WorkspaceOwnershipError);

    // Insert referencing another Member's accountId
    const now = '2026-03-10T00:00:00.000Z';
    expect(() =>
      wsA.insert(transactions, {
        id: 'bad-tx',
        accountId: accB.id,
        date: '2026-03-10',
        payee: 'Store',
        notes: null,
        amountCents: -1000,
        categoryId: null,
        isTransfer: false,
        transferPeerId: null,
        createdAt: now,
        updatedAt: now,
      }),
    ).toThrow(WorkspaceOwnershipError);

    // Valid transaction for A, then attempt cross-Member update & split
    const txA = wsA.insert(transactions, {
      id: 'good-tx-a',
      accountId: accA.id,
      date: '2026-03-10',
      payee: 'Store',
      notes: null,
      amountCents: -1000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    expect(() => wsA.updateById(transactions, txA.id, { categoryId: catB.id })).toThrow(
      WorkspaceOwnershipError,
    );
    expect(() =>
      wsA.updateWhere(transactions, eq(transactions.id, txA.id), { accountId: accB.id }),
    ).toThrow(WorkspaceOwnershipError);
    expect(() =>
      wsA.replaceSplitsForTransaction(txA.id, [{ categoryId: catB.id, amountCents: -1000 }]),
    ).toThrow(WorkspaceOwnershipError);
  });

  it('counts, lists, and totals uncategorized transactions while excluding transfers, splits, and other Members', () => {
    const wsA = createMemberWorkspace(db, 'member-a');
    const wsB = createMemberWorkspace(db, 'member-b');
    const now = '2026-04-10T00:00:00.000Z';

    const accA = wsA.insert(accounts, {
      id: 'u-acc-a',
      name: 'A Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: now,
    });
    const accB = wsB.insert(accounts, {
      id: 'u-acc-b',
      name: 'B Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: now,
    });
    const grpA = wsA.insert(categoryGroups, {
      id: 'u-grp-a',
      name: 'Living',
      kind: 'expense',
      sortOrder: 0,
    });
    const catA1 = wsA.insert(categories, {
      id: 'u-cat-a1',
      groupId: grpA.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });
    const catA2 = wsA.insert(categories, {
      id: 'u-cat-a2',
      groupId: grpA.id,
      name: 'Household',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 1,
    });

    // 1. Uncategorized expense in 2026-04 (included)
    wsA.insert(transactions, {
      id: 'u-tx-exp',
      accountId: accA.id,
      date: '2026-04-05',
      payee: 'Corner Shop',
      notes: null,
      amountCents: -2500,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // 2. Uncategorized income in 2026-04 (included)
    wsA.insert(transactions, {
      id: 'u-tx-inc',
      accountId: accA.id,
      date: '2026-04-08',
      payee: 'Rebate',
      notes: null,
      amountCents: 1200,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // 3. Uncategorized expense in another month 2026-05 (included in list, excluded from 2026-04 count)
    wsA.insert(transactions, {
      id: 'u-tx-may',
      accountId: accA.id,
      date: '2026-05-02',
      payee: 'May Market',
      notes: null,
      amountCents: -900,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // 4. Categorized transaction in 2026-04 (excluded)
    wsA.insert(transactions, {
      id: 'u-tx-cat',
      accountId: accA.id,
      date: '2026-04-06',
      payee: 'Grocery Store',
      notes: null,
      amountCents: -4000,
      categoryId: catA1.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // 5. Transfer transaction in 2026-04 with null categoryId (excluded)
    wsA.insert(transactions, {
      id: 'u-tx-transfer',
      accountId: accA.id,
      date: '2026-04-07',
      payee: 'Transfer',
      notes: null,
      amountCents: -10000,
      categoryId: null,
      isTransfer: true,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // 6. Split transaction in 2026-04 with null parent categoryId (excluded)
    const splitTx = wsA.insert(transactions, {
      id: 'u-tx-split',
      accountId: accA.id,
      date: '2026-04-09',
      payee: 'Superstore',
      notes: null,
      amountCents: -5000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.replaceSplitsForTransaction(splitTx.id, [
      { categoryId: catA1.id, amountCents: -3000, memo: null },
      { categoryId: catA2.id, amountCents: -2000, memo: null },
    ]);

    // 7. Member B's uncategorized transaction in 2026-04 (isolated from Member A)
    wsB.insert(transactions, {
      id: 'u-tx-b',
      accountId: accB.id,
      date: '2026-04-05',
      payee: 'B Uncategorized',
      notes: null,
      amountCents: -7000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    expect(wsA.countUncategorizedTransactionsForMonth('2026-04')).toBe(2);
    expect(wsA.countUncategorizedTransactionsForMonth('2026-05')).toBe(1);
    expect(wsA.countUncategorizedTransactionsForMonth('2026-06')).toBe(0);
    expect(wsB.countUncategorizedTransactionsForMonth('2026-04')).toBe(1);

    expect(wsA.listUncategorizedTransactions().map((t) => t.id).sort()).toEqual([
      'u-tx-exp',
      'u-tx-inc',
      'u-tx-may',
    ]);
    expect(wsB.listUncategorizedTransactions().map((t) => t.id)).toEqual(['u-tx-b']);

    expect(wsA.loadUncategorizedTotalsByMonth('2026-04', '2026-05')).toEqual([
      { month: '2026-04', expenseCents: 2500, incomeCents: 1200 },
      { month: '2026-05', expenseCents: 900, incomeCents: 0 },
    ]);
  });
});
