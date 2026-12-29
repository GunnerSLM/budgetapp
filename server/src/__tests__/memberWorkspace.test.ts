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

    // Monthly Cashflow aggregates isolated
    const cashflowA = wsA.loadMonthlyCashflow('2026-03', '2026-03');
    expect(cashflowA.getCategorySpentCents(catA1.id, '2026-03')).toBe(6000);
    expect(cashflowA.getCategorySpentCents(catA2.id, '2026-03')).toBe(4000);
    expect(cashflowA.getCategorySpentCents(catB1.id, '2026-03')).toBe(0);
    expect(cashflowA.getMonthTotals('2026-03')).toEqual({
      month: '2026-03',
      incomeCents: 0,
      spentCents: 12500,
      netCents: -12500,
      uncategorizedIncomeCents: 0,
      uncategorizedExpenseCents: 2500,
    });

    const cashflowB = wsB.loadMonthlyCashflow('2026-03', '2026-03');
    expect(cashflowB.getCategorySpentCents(catB1.id, '2026-03')).toBe(30000);
    expect(cashflowB.getMonthTotals('2026-03')).toEqual({
      month: '2026-03',
      incomeCents: 0,
      spentCents: 30000,
      netCents: -30000,
      uncategorizedIncomeCents: 0,
      uncategorizedExpenseCents: 0,
    });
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

    const cashflowA = wsA.loadMonthlyCashflow('2026-04', '2026-05');
    expect(cashflowA.getMonthTotals('2026-04')).toMatchObject({
      uncategorizedExpenseCents: 2500,
      uncategorizedIncomeCents: 1200,
    });
    expect(cashflowA.getMonthTotals('2026-05')).toMatchObject({
      uncategorizedExpenseCents: 900,
      uncategorizedIncomeCents: 0,
    });
  });

  it('loads normalized monthly Cashflow across income, expenses, refunds, splits, transfers, uncategorized, and archived entities with Member isolation', () => {
    const wsA = createMemberWorkspace(db, 'member-a');
    const wsB = createMemberWorkspace(db, 'member-b');
    const now = '2026-06-01T00:00:00.000Z';

    const activeAcc = wsA.insert(accounts, {
      id: 'cf-acc-active',
      name: 'Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: now,
    });
    const archivedAcc = wsA.insert(accounts, {
      id: 'cf-acc-archived',
      name: 'Old Card',
      type: 'credit_card',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: true,
      createdAt: now,
    });
    const accB = wsB.insert(accounts, {
      id: 'cf-acc-b',
      name: 'B Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: now,
    });

    const incGrp = wsA.insert(categoryGroups, {
      id: 'cf-grp-inc',
      name: 'Income',
      kind: 'income',
      sortOrder: 0,
    });
    const expGrp = wsA.insert(categoryGroups, {
      id: 'cf-grp-exp',
      name: 'Living',
      kind: 'expense',
      sortOrder: 1,
    });
    const salaryCat = wsA.insert(categories, {
      id: 'cf-cat-salary',
      groupId: incGrp.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });
    const groceriesCat = wsA.insert(categories, {
      id: 'cf-cat-groceries',
      groupId: expGrp.id,
      name: 'Groceries',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });
    const archivedCat = wsA.insert(categories, {
      id: 'cf-cat-archived',
      groupId: expGrp.id,
      name: 'Legacy Travel',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: true,
      sortOrder: 1,
    });
    const refundCat = wsA.insert(categories, {
      id: 'cf-cat-refund',
      groupId: expGrp.id,
      name: 'Returns',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 2,
    });

    // 2026-05: Salary +500000, Groceries -40000 + refund +5000 (net spent 35000),
    // Archived category on archived account -15000,
    // Category Split -20000 (-12000 Groceries, -8000 Returns),
    // Refund in Returns +10000 (net spent in Returns = 8000 - 10000 = -2000),
    // Uncategorized expense -3000 & uncategorized income +4000,
    // Transfer pair -50000 / +50000 (excluded),
    // Member B transaction -99900 (isolated).
    wsA.insert(transactions, {
      id: 'cf-tx-sal',
      accountId: activeAcc.id,
      date: '2026-05-01',
      payee: 'Employer',
      notes: null,
      amountCents: 500000,
      categoryId: salaryCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-groc',
      accountId: activeAcc.id,
      date: '2026-05-05',
      payee: 'Market',
      notes: null,
      amountCents: -40000,
      categoryId: groceriesCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-groc-ref',
      accountId: activeAcc.id,
      date: '2026-05-06',
      payee: 'Market Refund',
      notes: null,
      amountCents: 5000,
      categoryId: groceriesCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-arch',
      accountId: archivedAcc.id,
      date: '2026-05-08',
      payee: 'Old Airline',
      notes: null,
      amountCents: -15000,
      categoryId: archivedCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    const splitTx = wsA.insert(transactions, {
      id: 'cf-tx-split',
      accountId: activeAcc.id,
      date: '2026-05-10',
      payee: 'Superstore',
      notes: null,
      amountCents: -20000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.replaceSplitsForTransaction(splitTx.id, [
      { categoryId: groceriesCat.id, amountCents: -12000, memo: null },
      { categoryId: refundCat.id, amountCents: -8000, memo: null },
    ]);
    wsA.insert(transactions, {
      id: 'cf-tx-net-ref',
      accountId: activeAcc.id,
      date: '2026-05-12',
      payee: 'Store Credit',
      notes: null,
      amountCents: 10000,
      categoryId: refundCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-uncat-exp',
      accountId: activeAcc.id,
      date: '2026-05-14',
      payee: 'Mystery Shop',
      notes: null,
      amountCents: -3000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-uncat-inc',
      accountId: activeAcc.id,
      date: '2026-05-15',
      payee: 'Rebate',
      notes: null,
      amountCents: 4000,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-xfer-out',
      accountId: activeAcc.id,
      date: '2026-05-16',
      payee: 'Transfer',
      notes: null,
      amountCents: -50000,
      categoryId: null,
      isTransfer: true,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'cf-tx-xfer-in',
      accountId: archivedAcc.id,
      date: '2026-05-16',
      payee: 'Transfer',
      notes: null,
      amountCents: 50000,
      categoryId: null,
      isTransfer: true,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsB.insert(transactions, {
      id: 'cf-tx-b',
      accountId: accB.id,
      date: '2026-05-05',
      payee: 'B Expense',
      notes: null,
      amountCents: -99900,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    const cashflow = wsA.loadMonthlyCashflow('2026-05', '2026-06');

    expect(cashflow.startMonth).toBe('2026-05');
    expect(cashflow.endMonth).toBe('2026-06');

    // Groceries: 40000 - 5000 + 12000 = 47000
    expect(cashflow.getCategorySpentCents(groceriesCat.id, '2026-05')).toBe(47000);
    // Archived category: 15000
    expect(cashflow.getCategorySpentCents(archivedCat.id, '2026-05')).toBe(15000);
    // Net-negative refund category: 8000 - 10000 = -2000
    expect(cashflow.getCategorySpentCents(refundCat.id, '2026-05')).toBe(-2000);
    // Salary income: 500000
    expect(cashflow.getCategoryIncomeCents(salaryCat.id, '2026-05')).toBe(500000);

    // Total income: 500000 + 4000 = 504000
    // Total spent: 47000 + 15000 - 2000 + 3000 = 63000
    expect(cashflow.getMonthTotals('2026-05')).toEqual({
      month: '2026-05',
      incomeCents: 504000,
      spentCents: 63000,
      netCents: 441000,
      uncategorizedIncomeCents: 4000,
      uncategorizedExpenseCents: 3000,
    });

    // Empty month returns zeroed totals
    expect(cashflow.getMonthTotals('2026-06')).toEqual({
      month: '2026-06',
      incomeCents: 0,
      spentCents: 0,
      netCents: 0,
      uncategorizedIncomeCents: 0,
      uncategorizedExpenseCents: 0,
    });

    // Member B sees only its own uncategorized expense
    expect(wsB.loadMonthlyCashflow('2026-05', '2026-05').getMonthTotals('2026-05')).toEqual({
      month: '2026-05',
      incomeCents: 0,
      spentCents: 99900,
      netCents: -99900,
      uncategorizedIncomeCents: 0,
      uncategorizedExpenseCents: 99900,
    });
  });

  it('lists positive category expense series and per-Account Cashflow series reconciling with monthly totals', () => {
    const wsA = createMemberWorkspace(db, 'member-a');
    const now = '2026-06-01T00:00:00.000Z';

    const checking = wsA.insert(accounts, {
      id: 'ser-acc-checking',
      name: 'Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: now,
    });
    const archivedCard = wsA.insert(accounts, {
      id: 'ser-acc-card',
      name: 'Archived Card',
      type: 'credit_card',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
      isArchived: true,
      createdAt: now,
    });
    const idleAcc = wsA.insert(accounts, {
      id: 'ser-acc-idle',
      name: 'Idle Savings',
      type: 'savings',
      openingBalanceCents: 100000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: now,
    });

    const incGrp = wsA.insert(categoryGroups, {
      id: 'ser-grp-inc',
      name: 'Income',
      kind: 'income',
      sortOrder: 0,
    });
    const expGrp = wsA.insert(categoryGroups, {
      id: 'ser-grp-exp',
      name: 'Living',
      kind: 'expense',
      sortOrder: 1,
    });
    const salaryCat = wsA.insert(categories, {
      id: 'ser-cat-salary',
      groupId: incGrp.id,
      name: 'Salary',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });
    const foodCat = wsA.insert(categories, {
      id: 'ser-cat-food',
      groupId: expGrp.id,
      name: 'Food',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 0,
    });
    const archivedCat = wsA.insert(categories, {
      id: 'ser-cat-arch',
      groupId: expGrp.id,
      name: 'Old Gym',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: true,
      sortOrder: 1,
    });
    const refundCat = wsA.insert(categories, {
      id: 'ser-cat-refund',
      groupId: expGrp.id,
      name: 'Net Refund',
      defaultMonthlyLimitCents: 0,
      rolloverEnabled: false,
      isArchived: false,
      sortOrder: 2,
    });

    // 2026-04: Checking Salary +300000, Food -12000, Net Refund +5000 (net spent -5000);
    // Archived Card: Old Gym -6000; Idle Savings: Transfer +20000 (excluded)
    wsA.insert(transactions, {
      id: 'ser-tx-1',
      accountId: checking.id,
      date: '2026-04-01',
      payee: 'Employer',
      notes: null,
      amountCents: 300000,
      categoryId: salaryCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'ser-tx-2',
      accountId: checking.id,
      date: '2026-04-10',
      payee: 'Bistro',
      notes: null,
      amountCents: -12000,
      categoryId: foodCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'ser-tx-3',
      accountId: checking.id,
      date: '2026-04-12',
      payee: 'Refund',
      notes: null,
      amountCents: 5000,
      categoryId: refundCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'ser-tx-4',
      accountId: archivedCard.id,
      date: '2026-04-15',
      payee: 'Old Gym',
      notes: null,
      amountCents: -6000,
      categoryId: archivedCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'ser-tx-5',
      accountId: idleAcc.id,
      date: '2026-04-20',
      payee: 'Transfer',
      notes: null,
      amountCents: 20000,
      categoryId: null,
      isTransfer: true,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    // 2026-05: Checking Food -8000, Uncategorized income +1500;
    // Archived Card: Uncategorized expense -2500
    wsA.insert(transactions, {
      id: 'ser-tx-6',
      accountId: checking.id,
      date: '2026-05-03',
      payee: 'Cafe',
      notes: null,
      amountCents: -8000,
      categoryId: foodCat.id,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'ser-tx-7',
      accountId: checking.id,
      date: '2026-05-04',
      payee: 'Cashback',
      notes: null,
      amountCents: 1500,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });
    wsA.insert(transactions, {
      id: 'ser-tx-8',
      accountId: archivedCard.id,
      date: '2026-05-06',
      payee: 'Misc',
      notes: null,
      amountCents: -2500,
      categoryId: null,
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    const months = ['2026-04', '2026-05'] as const;
    const cashflow = wsA.loadMonthlyCashflow('2026-04', '2026-05');

    // Positive category expenses include Food and archived Old Gym, exclude Net Refund (total -5000 <= 0)
    const positiveCategories = cashflow.listPositiveCategoryExpenses(months);
    expect(positiveCategories.map((c) => c.categoryId).sort()).toEqual([
      archivedCat.id,
      foodCat.id,
    ]);
    expect(positiveCategories.find((c) => c.categoryId === foodCat.id)).toEqual({
      categoryId: foodCat.id,
      totalSpentCents: 20000,
      monthlySeries: [
        { month: '2026-04', spentCents: 12000 },
        { month: '2026-05', spentCents: 8000 },
      ],
    });
    expect(positiveCategories.find((c) => c.categoryId === archivedCat.id)).toEqual({
      categoryId: archivedCat.id,
      totalSpentCents: 6000,
      monthlySeries: [
        { month: '2026-04', spentCents: 6000 },
        { month: '2026-05', spentCents: 0 },
      ],
    });

    // Per-Account series include Checking and Archived Card, exclude Idle Savings (transfer-only)
    const accountSeries = cashflow.listAccountCashflowSeries(months);
    expect(accountSeries.map((a) => a.accountId).sort()).toEqual([
      archivedCard.id,
      checking.id,
    ]);

    // Per-Account series reconcile identically with overall getMonthTotals(m)
    for (let i = 0; i < months.length; i++) {
      const m = months[i];
      const expected = cashflow.getMonthTotals(m);
      const sumIncome = accountSeries.reduce((acc, a) => acc + a.monthlySeries[i].incomeCents, 0);
      const sumSpent = accountSeries.reduce((acc, a) => acc + a.monthlySeries[i].spentCents, 0);
      const sumNet = accountSeries.reduce((acc, a) => acc + a.monthlySeries[i].netCents, 0);
      expect(sumIncome).toBe(expected.incomeCents);
      expect(sumSpent).toBe(expected.spentCents);
      expect(sumNet).toBe(expected.netCents);
    }
  });
});
