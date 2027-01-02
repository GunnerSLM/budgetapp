import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { accounts, categories, categoryGroups, members } from '../db/schema.js';
import { expectDomainError } from './helpers/expectDomainError.js';
import {
  bulkMutateTransactions,
  createAccount,
  createTransaction,
  deleteAccount,
  deleteTransaction,
  exportTransactionsCsv,
  getTransaction,
  listPayeeSuggestions,
  listTransactions,
  updateAccount,
  updateTransaction,
  type AccountSplitCreationResult,
  type TransferCreationResult,
} from '../services/ledgerService.js';
import { createMemberWorkspace, type MemberWorkspace } from '../services/memberWorkspace.js';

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

function seedMemberFixtures(ws: MemberWorkspace, prefix: string) {
  const checking = ws.insert(accounts, {
    id: `${prefix}-checking`,
    name: `${prefix} Checking`,
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const savings = ws.insert(accounts, {
    id: `${prefix}-savings`,
    name: `${prefix} Savings`,
    type: 'savings',
    openingBalanceCents: 50000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const expenseGroup = ws.insert(categoryGroups, {
    id: `${prefix}-grp-exp`,
    name: 'Living',
    kind: 'expense',
    sortOrder: 0,
  });
  const groceries = ws.insert(categories, {
    id: `${prefix}-cat-groceries`,
    groupId: expenseGroup.id,
    name: 'Groceries',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 50000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 0,
  });
  const household = ws.insert(categories, {
    id: `${prefix}-cat-household`,
    groupId: expenseGroup.id,
    name: 'Household',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 20000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 1,
  });

  return { checking, savings, groceries, household };
}

describe('Ledger module (MemberWorkspace seam)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let wsA: MemberWorkspace;
  let wsB: MemberWorkspace;
  let a: ReturnType<typeof seedMemberFixtures>;
  let b: ReturnType<typeof seedMemberFixtures>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
    insertMember(db, 'member-a', 'owner');
    insertMember(db, 'member-b', 'member');
    wsA = createMemberWorkspace(db, 'member-a');
    wsB = createMemberWorkspace(db, 'member-b');
    a = seedMemberFixtures(wsA, 'a');
    b = seedMemberFixtures(wsB, 'b');
  });

  afterEach(() => {
    sqlite.close();
  });

  it('lists and hydrates transactions with filters, escaped LIKE search, and pagination', () => {
    const t1 = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-05',
      payee: '100% Organic_Market\\West',
      notes: 'Weekly produce',
      amountCents: -4500,
      categoryId: a.groceries.id,
    });
    const t2 = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-10',
      payee: 'Target',
      notes: 'Split run',
      amountCents: -8000,
      splits: [
        { categoryId: a.groceries.id, amountCents: -5000, memo: 'food' },
        { categoryId: a.household.id, amountCents: -3000, memo: 'soap' },
      ],
    });
    const t3 = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.savings.id,
      date: '2026-03-15',
      payee: 'Mystery Charge',
      notes: null,
      amountCents: -1200,
      categoryId: null,
    });
    const transfer = createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-03-20',
      amountCents: 25000,
    }) as TransferCreationResult;
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-04-02',
      payee: 'April Bakery',
      amountCents: -900,
      categoryId: a.groceries.id,
    });
    // Member B transaction must never appear in Member A queries
    createTransaction(wsB, {
      kind: 'standard',
      accountId: b.checking.id,
      date: '2026-03-12',
      payee: '100% Organic_Market\\West',
      amountCents: -9999,
      categoryId: b.groceries.id,
    });

    // Month filter + total + hydration
    const march = listTransactions(wsA, { month: '2026-03' });
    expect(march.total).toBe(5);
    expect(march.transactions).toHaveLength(5);

    const hydratedTransfer = march.transactions.find((t) => t.id === transfer.transaction.id)!;
    expect(hydratedTransfer.accountName).toBe('a Checking');
    expect(hydratedTransfer.transferPeerAccountId).toBe(a.savings.id);
    expect(hydratedTransfer.transferPeerAccountName).toBe('a Savings');

    const hydratedSplit = march.transactions.find((t) => t.id === ('id' in t2 ? t2.id : ''))!;
    expect(hydratedSplit.categoryId).toBeNull();
    expect(hydratedSplit.splits).toHaveLength(2);
    expect(hydratedSplit.splits.map((s) => s.categoryName).sort()).toEqual([
      'Groceries',
      'Household',
    ]);

    // Date range filter
    const midMarch = listTransactions(wsA, { startDate: '2026-03-08', endDate: '2026-03-16' });
    expect(midMarch.total).toBe(2);

    // Account filter
    const savingsOnly = listTransactions(wsA, { accountId: a.savings.id });
    expect(savingsOnly.total).toBe(2);
    expect(savingsOnly.transactions.every((t) => t.accountId === a.savings.id)).toBe(true);

    // Category filter matches both direct and split transactions
    const householdRes = listTransactions(wsA, { categoryId: a.household.id });
    expect(householdRes.total).toBe(1);
    expect(householdRes.transactions[0].payee).toBe('Target');

    // Uncategorized filter excludes splits and transfers
    const uncat = listTransactions(wsA, { uncategorizedOnly: true });
    expect(uncat.total).toBe(1);
    expect(uncat.transactions[0].id).toBe('id' in t3 ? t3.id : '');
    expect(wsA.countUncategorizedTransactionsForMonth('2026-03')).toBe(1);

    // Transfers-only filter
    const transfers = listTransactions(wsA, { transfersOnly: true });
    expect(transfers.total).toBe(2);
    expect(transfers.transactions.every((t) => t.isTransfer)).toBe(true);

    // Escaped LIKE wildcard search (%, _, \ match literally)
    const wildcardMatch = listTransactions(wsA, { search: '100% organic_market\\w' });
    expect(wildcardMatch.total).toBe(1);
    expect(wildcardMatch.transactions[0].id).toBe('id' in t1 ? t1.id : '');
    expect(listTransactions(wsA, { search: '100X' }).total).toBe(0);

    // Pagination
    const page1 = listTransactions(wsA, { month: '2026-03', limit: 2, offset: 0 });
    const page2 = listTransactions(wsA, { month: '2026-03', limit: 2, offset: 2 });
    expect(page1.total).toBe(5);
    expect(page1.transactions).toHaveLength(2);
    expect(page2.transactions).toHaveLength(2);
    expect(page1.transactions[0].id).not.toBe(page2.transactions[0].id);
  });

  it('enforces creation invariants for standard, split, and transfer transactions and rejects cross-Member FKs', () => {
    // Standard transaction updates account balance
    const std = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-01',
      payee: 'Coffee Shop',
      amountCents: -650,
      categoryId: a.groceries.id,
    });
    expect('id' in std && std.categoryName).toBe('Groceries');
    expect(wsA.getAccountWithBalance(a.checking.id)?.balanceCents).toBe(100000 - 650);

    // Split transaction clears parent categoryId even if supplied
    const split = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-02',
      payee: 'Superstore',
      amountCents: -10000,
      categoryId: a.groceries.id,
      splits: [
        { categoryId: a.groceries.id, amountCents: -7000 },
        { categoryId: a.household.id, amountCents: -3000 },
      ],
    });
    expect('id' in split && split.categoryId).toBeNull();
    expect('id' in split && split.splits).toHaveLength(2);

    // Split validation failures: sum mismatch, single split, zero split, wrong-sign split
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: a.checking.id,
          date: '2026-03-02',
          payee: 'Bad Sum',
          amountCents: -10000,
          splits: [
            { categoryId: a.groceries.id, amountCents: -6000 },
            { categoryId: a.household.id, amountCents: -3000 },
          ],
        }),
      'VALIDATION',
    );
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: a.checking.id,
          date: '2026-03-02',
          payee: 'Single Split',
          amountCents: -5000,
          splits: [{ categoryId: a.groceries.id, amountCents: -5000 }],
        }),
      'VALIDATION',
    );
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: a.checking.id,
          date: '2026-03-02',
          payee: 'Zero Split',
          amountCents: -5000,
          splits: [
            { categoryId: a.groceries.id, amountCents: -5000 },
            { categoryId: a.household.id, amountCents: 0 },
          ],
        }),
      'VALIDATION',
    );
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: a.checking.id,
          date: '2026-03-02',
          payee: 'Wrong Sign Split',
          amountCents: -5000,
          splits: [
            { categoryId: a.groceries.id, amountCents: -6000 },
            { categoryId: a.household.id, amountCents: 1000 },
          ],
        }),
      'VALIDATION',
    );

    // Self-transfer rejected
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'transfer',
          fromAccountId: a.checking.id,
          toAccountId: a.checking.id,
          date: '2026-03-03',
          amountCents: 5000,
        }),
      'VALIDATION',
    );

    // Cross-Member FK rejections
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: b.checking.id,
          date: '2026-03-03',
          payee: 'Foreign Account',
          amountCents: -1000,
        }),
      'NOT_FOUND',
    );
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: a.checking.id,
          date: '2026-03-03',
          payee: 'Foreign Category',
          amountCents: -1000,
          categoryId: b.groceries.id,
        }),
      'NOT_FOUND',
    );
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'standard',
          accountId: a.checking.id,
          date: '2026-03-03',
          payee: 'Foreign Split Category',
          amountCents: -1000,
          splits: [
            { categoryId: a.groceries.id, amountCents: -500 },
            { categoryId: b.household.id, amountCents: -500 },
          ],
        }),
      'NOT_FOUND',
    );
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'transfer',
          fromAccountId: a.checking.id,
          toAccountId: b.savings.id,
          date: '2026-03-03',
          amountCents: 5000,
        }),
      'NOT_FOUND',
    );
  });

  it('synchronizes transfer peers on update, rejects category/splits on transfers, and handles split transitions', () => {
    const transfer = createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-03-10',
      amountCents: 20000,
      notes: 'Initial note',
    }) as TransferCreationResult;

    // Sync amount, date, notes to peer
    const updatedTransfer = updateTransaction(wsA, transfer.transaction.id, {
      amountCents: -30000,
      date: '2026-03-12',
      notes: 'Updated note',
    });
    expect(updatedTransfer.amountCents).toBe(-30000);
    expect(updatedTransfer.date).toBe('2026-03-12');
    expect(updatedTransfer.notes).toBe('Updated note');

    const peer = getTransaction(wsA, transfer.peerTransaction.id);
    expect(peer.amountCents).toBe(30000);
    expect(peer.date).toBe('2026-03-12');
    expect(peer.notes).toBe('Updated note');

    // Reject self-transfer, category, and splits on transfer
    expectDomainError(
      () => updateTransaction(wsA, transfer.transaction.id, { accountId: a.savings.id }),
      'VALIDATION',
    );
    expectDomainError(
      () => updateTransaction(wsA, transfer.transaction.id, { categoryId: a.groceries.id }),
      'VALIDATION',
    );
    expectDomainError(
      () =>
        updateTransaction(wsA, transfer.transaction.id, {
          splits: [
            { categoryId: a.groceries.id, amountCents: -20000 },
            { categoryId: a.household.id, amountCents: -10000 },
          ],
        }),
      'VALIDATION',
    );

    // Standard -> Split -> Standard transitions
    const std = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-15',
      payee: 'Corner Store',
      amountCents: -4000,
      categoryId: a.groceries.id,
    });
    if (!('id' in std)) throw new Error('Expected standard transaction');

    // Standard -> Split clears categoryId
    const asSplit = updateTransaction(wsA, std.id, {
      splits: [
        { categoryId: a.groceries.id, amountCents: -2500 },
        { categoryId: a.household.id, amountCents: -1500 },
      ],
    });
    expect(asSplit.categoryId).toBeNull();
    expect(asSplit.splits).toHaveLength(2);

    // Changing amount without updated splits is rejected
    expectDomainError(() => updateTransaction(wsA, std.id, { amountCents: -5000 }), 'VALIDATION');

    // Editing notes preserves splits and keeps categoryId null
    const editedNotes = updateTransaction(wsA, std.id, { notes: 'Receipt saved' });
    expect(editedNotes.categoryId).toBeNull();
    expect(editedNotes.splits).toHaveLength(2);
    expect(editedNotes.notes).toBe('Receipt saved');

    // Split -> Standard clears splits and assigns category
    const backToStd = updateTransaction(wsA, std.id, {
      splits: [],
      categoryId: a.household.id,
    });
    expect(backToStd.splits).toEqual([]);
    expect(backToStd.categoryId).toBe(a.household.id);

    // Cross-Member update rejected
    expectDomainError(() => updateTransaction(wsB, std.id, { payee: 'Hacked' }), 'NOT_FOUND');
  });

  it('deletes transfer pairs atomically and cleans up surviving transfer peers when deleting an Account', () => {
    const transfer1 = createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-03-01',
      amountCents: 15000,
    }) as TransferCreationResult;

    // Deleting one side deletes its peer
    const delResult = deleteTransaction(wsA, transfer1.transaction.id);
    expect(delResult).toEqual({
      deleted: true,
      id: transfer1.transaction.id,
      deletedPeerId: transfer1.peerTransaction.id,
    });
    expectDomainError(() => getTransaction(wsA, transfer1.transaction.id), 'NOT_FOUND');
    expectDomainError(() => getTransaction(wsA, transfer1.peerTransaction.id), 'NOT_FOUND');

    // Create another transfer, then delete the source Account
    const transfer2 = createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-03-05',
      amountCents: 20000,
    }) as TransferCreationResult;

    // Member B cannot delete Member A's account
    expectDomainError(() => deleteAccount(wsB, a.checking.id), 'NOT_FOUND');

    const accDel = deleteAccount(wsA, a.checking.id);
    expect(accDel).toEqual({ deleted: true, id: a.checking.id });

    // Surviving peer in Savings is converted to a normal non-transfer transaction (no orphan)
    const survivingPeer = getTransaction(wsA, transfer2.peerTransaction.id);
    expect(survivingPeer.isTransfer).toBe(false);
    expect(survivingPeer.transferPeerId).toBeNull();
    expect(survivingPeer.amountCents).toBe(20000);
    expect(wsA.getAccountWithBalance(a.savings.id)?.balanceCents).toBe(50000 + 20000);

    // Zero orphaned half-transfers remain
    const allRemaining = listTransactions(wsA).transactions;
    expect(allRemaining.filter((t) => t.isTransfer && !t.transferPeerId)).toEqual([]);

    // Nonexistent delete throws NOT_FOUND
    expectDomainError(() => deleteTransaction(wsA, crypto.randomUUID()), 'NOT_FOUND');
    expectDomainError(() => deleteAccount(wsA, crypto.randomUUID()), 'NOT_FOUND');
  });

  it('creates an income Account Split as independent transactions in allocation order', () => {
    const result = createTransaction(wsA, {
      kind: 'account_split',
      date: '2026-04-01',
      payee: 'Acme Corp Payroll',
      notes: 'Direct deposit split',
      amountCents: 300000,
      categoryId: null,
      allocations: [
        { accountId: a.checking.id, amountCents: 210000 },
        { accountId: a.savings.id, amountCents: 90000 },
      ],
    }) as AccountSplitCreationResult;

    expect(result.transactions).toHaveLength(2);
    const [checkingTx, savingsTx] = result.transactions;

    expect(checkingTx.accountId).toBe(a.checking.id);
    expect(checkingTx.accountName).toBe('a Checking');
    expect(checkingTx.amountCents).toBe(210000);
    expect(checkingTx.date).toBe('2026-04-01');
    expect(checkingTx.payee).toBe('Acme Corp Payroll');
    expect(checkingTx.notes).toBe('Direct deposit split');
    expect(checkingTx.categoryId).toBeNull();
    expect(checkingTx.isTransfer).toBe(false);
    expect(checkingTx.transferPeerId).toBeNull();
    expect(checkingTx.splits).toEqual([]);

    expect(savingsTx.accountId).toBe(a.savings.id);
    expect(savingsTx.accountName).toBe('a Savings');
    expect(savingsTx.amountCents).toBe(90000);
    expect(savingsTx.date).toBe('2026-04-01');
    expect(savingsTx.payee).toBe('Acme Corp Payroll');
    expect(savingsTx.notes).toBe('Direct deposit split');
    expect(savingsTx.categoryId).toBeNull();
    expect(savingsTx.isTransfer).toBe(false);
    expect(savingsTx.transferPeerId).toBeNull();
    expect(savingsTx.splits).toEqual([]);

    expect(wsA.getAccountWithBalance(a.checking.id)?.balanceCents).toBe(100000 + 210000);
    expect(wsA.getAccountWithBalance(a.savings.id)?.balanceCents).toBe(50000 + 90000);
  });

  it('creates an expense Account Split across 3 accounts with shared category and independent siblings', () => {
    const cash = wsA.insert(accounts, {
      id: 'a-cash',
      name: 'a Cash',
      type: 'cash',
      openingBalanceCents: 10000,
      openingBalanceDate: '2026-01-01',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const result = createTransaction(wsA, {
      kind: 'account_split',
      date: '2026-04-02',
      payee: 'Costco Wholesale',
      notes: 'Paid with checking, savings, and cash',
      amountCents: -15000,
      categoryId: a.groceries.id,
      allocations: [
        { accountId: a.checking.id, amountCents: -7000 },
        { accountId: a.savings.id, amountCents: -5000 },
        { accountId: cash.id, amountCents: -3000 },
      ],
    }) as AccountSplitCreationResult;

    expect(result.transactions).toHaveLength(3);
    expect(result.transactions.map((t) => [t.accountId, t.amountCents, t.categoryId])).toEqual([
      [a.checking.id, -7000, a.groceries.id],
      [a.savings.id, -5000, a.groceries.id],
      [cash.id, -3000, a.groceries.id],
    ]);

    // Sibling independence: editing one transaction leaves siblings untouched
    const [tx1, tx2, tx3] = result.transactions;
    updateTransaction(wsA, tx1.id, { payee: 'Costco (Edited)', amountCents: -6500 });
    expect(getTransaction(wsA, tx2.id).payee).toBe('Costco Wholesale');
    expect(getTransaction(wsA, tx2.id).amountCents).toBe(-5000);
    expect(getTransaction(wsA, tx3.id).payee).toBe('Costco Wholesale');
    expect(getTransaction(wsA, tx3.id).amountCents).toBe(-3000);

    // Deleting one transaction leaves siblings untouched
    const del = deleteTransaction(wsA, tx2.id);
    expect(del).toEqual({ deleted: true, id: tx2.id, deletedPeerId: null });
    expect(getTransaction(wsA, tx1.id).amountCents).toBe(-6500);
    expect(getTransaction(wsA, tx3.id).amountCents).toBe(-3000);
  });

  it('validates Account Split invariants, rejects cross-Member FKs, and writes zero rows on failure', () => {
    const beforeCount = listTransactions(wsA).total;

    // Fewer than 2 allocations
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Single',
          amountCents: -5000,
          allocations: [{ accountId: a.checking.id, amountCents: -5000 }],
        }),
      'VALIDATION',
    );

    // Duplicate accounts
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Duplicate',
          amountCents: -5000,
          allocations: [
            { accountId: a.checking.id, amountCents: -2500 },
            { accountId: a.checking.id, amountCents: -2500 },
          ],
        }),
      'VALIDATION',
    );

    // Zero allocation amount
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Zero',
          amountCents: -5000,
          allocations: [
            { accountId: a.checking.id, amountCents: -5000 },
            { accountId: a.savings.id, amountCents: 0 },
          ],
        }),
      'VALIDATION',
    );

    // Opposite-sign allocation amount
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Opposite',
          amountCents: -5000,
          allocations: [
            { accountId: a.checking.id, amountCents: -7000 },
            { accountId: a.savings.id, amountCents: 2000 },
          ],
        }),
      'VALIDATION',
    );

    // Sum mismatch
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Mismatch',
          amountCents: -5000,
          allocations: [
            { accountId: a.checking.id, amountCents: -2000 },
            { accountId: a.savings.id, amountCents: -2000 },
          ],
        }),
      'VALIDATION',
    );

    // Cross-Member account (first valid, second belongs to Member B)
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Cross Member Account',
          amountCents: -5000,
          allocations: [
            { accountId: a.checking.id, amountCents: -2500 },
            { accountId: b.checking.id, amountCents: -2500 },
          ],
        }),
      'NOT_FOUND',
    );

    // Cross-Member category
    expectDomainError(
      () =>
        createTransaction(wsA, {
          kind: 'account_split',
          date: '2026-04-03',
          payee: 'Cross Member Category',
          amountCents: -5000,
          categoryId: b.groceries.id,
          allocations: [
            { accountId: a.checking.id, amountCents: -2500 },
            { accountId: a.savings.id, amountCents: -2500 },
          ],
        }),
      'NOT_FOUND',
    );

    // Atomicity: zero rows written across all failed attempts
    expect(listTransactions(wsA).total).toBe(beforeCount);
    expect(listTransactions(wsB).total).toBe(0);
  });

  it('creates and updates Accounts with dynamic balances, empty-patch safety, and Member isolation', () => {
    const created = createAccount(wsA, {
      name: 'Travel Card',
      type: 'credit_card',
      openingBalanceCents: -25000,
      openingBalanceDate: '2026-02-01',
    });

    expect(created.id).toBeTruthy();
    expect(created.name).toBe('Travel Card');
    expect(created.type).toBe('credit_card');
    expect(created.openingBalanceCents).toBe(-25000);
    expect(created.openingBalanceDate).toBe('2026-02-01');
    expect(created.isArchived).toBe(false);
    expect(created.balanceCents).toBe(-25000);
    expect(created.transactionCount).toBe(0);
    expect(created.lastTransactionDate).toBeNull();

    // Add a transaction so balance reflects openingBalanceCents + SUM(transactions)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: created.id,
      date: '2026-03-04',
      payee: 'Airline',
      amountCents: -15000,
      categoryId: a.groceries.id,
    });

    // Empty patch is a safe no-op returning current hydrated AccountWithBalance
    const unchanged = updateAccount(wsA, created.id, {});
    expect(unchanged.name).toBe('Travel Card');
    expect(unchanged.balanceCents).toBe(-40000);
    expect(unchanged.transactionCount).toBe(1);
    expect(unchanged.lastTransactionDate).toBe('2026-03-04');

    // Update name, type, openingBalanceCents, openingBalanceDate, and archive flag
    const updated = updateAccount(wsA, created.id, {
      name: 'Rewards Card',
      type: 'checking',
      openingBalanceCents: 10000,
      openingBalanceDate: '2026-01-15',
      isArchived: true,
    });
    expect(updated.name).toBe('Rewards Card');
    expect(updated.type).toBe('checking');
    expect(updated.openingBalanceCents).toBe(10000);
    expect(updated.openingBalanceDate).toBe('2026-01-15');
    expect(updated.isArchived).toBe(true);
    expect(updated.balanceCents).toBe(10000 - 15000);

    // Nonexistent and cross-Member Account updates fail with NOT_FOUND
    expectDomainError(() => updateAccount(wsA, crypto.randomUUID(), { name: 'Ghost' }), 'NOT_FOUND');
    expectDomainError(() => updateAccount(wsB, created.id, { name: 'Hijacked' }), 'NOT_FOUND');
    expect(wsA.getAccountWithBalance(created.id)?.name).toBe('Rewards Card');
  });

  it('enforces Member isolation, deduplicates IDs, and avoids double-counting paired Transfer peers on bulkMutateTransactions', () => {
    const aTx = createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-04-01',
      payee: 'Coffee',
      amountCents: -500,
      categoryId: null,
    });
    const bTx = createTransaction(wsB, {
      kind: 'standard',
      accountId: b.checking.id,
      date: '2026-04-01',
      payee: 'Other Member Coffee',
      amountCents: -500,
      categoryId: null,
    });
    const aTransfer = createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-04-02',
      amountCents: 10000,
    }) as TransferCreationResult;

    // Cross-Member transactionIds, categoryId, and accountId are rejected atomically
    expectDomainError(
      () =>
        bulkMutateTransactions(wsA, {
          action: 'categorize',
          transactionIds: [(aTx as { id: string }).id, (bTx as { id: string }).id],
          categoryId: a.groceries.id,
        }),
      'NOT_FOUND',
    );
    expectDomainError(
      () =>
        bulkMutateTransactions(wsA, {
          action: 'categorize',
          transactionIds: [(aTx as { id: string }).id],
          categoryId: b.groceries.id,
        }),
      'NOT_FOUND',
    );
    expectDomainError(
      () =>
        bulkMutateTransactions(wsA, {
          action: 'change_account',
          transactionIds: [(aTx as { id: string }).id],
          accountId: b.checking.id,
        }),
      'NOT_FOUND',
    );
    expect(getTransaction(wsA, (aTx as { id: string }).id).categoryId).toBeNull();
    expect(getTransaction(wsA, (aTx as { id: string }).id).accountId).toBe(a.checking.id);

    // Duplicate IDs are deduplicated cleanly
    const dedupResult = bulkMutateTransactions(wsA, {
      action: 'categorize',
      transactionIds: [(aTx as { id: string }).id, (aTx as { id: string }).id],
      categoryId: a.groceries.id,
    });
    expect(dedupResult).toEqual({
      action: 'categorize',
      updatedCount: 1,
      skippedTransferCount: 0,
      skippedSplitCount: 0,
    });

    // Selecting both sides of a Transfer in bulk delete reports deletedPeerCount: 0 and deletes both
    const bothSidesResult = bulkMutateTransactions(wsA, {
      action: 'delete',
      transactionIds: [aTransfer.transaction.id, aTransfer.peerTransaction.id],
    });
    expect(bothSidesResult).toEqual({
      action: 'delete',
      deletedCount: 2,
      deletedPeerCount: 0,
    });
    expect(listTransactions(wsA).total).toBe(1);
    expect(listTransactions(wsB).total).toBe(1);
  });

  it('computes filtered Cashflow and Transfers summaries across all matching rows regardless of pagination', () => {
    // Income on Checking: +2500.00
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-01',
      payee: 'Acme Payroll',
      amountCents: 250000,
      categoryId: null,
    });
    // Expense on Checking: -45.00 (Groceries)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-05',
      payee: 'Corner Market',
      amountCents: -4500,
      categoryId: a.groceries.id,
    });
    // Category Split on Checking: -100.00 (-60.00 Groceries, -40.00 Household)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-06',
      payee: 'Superstore',
      amountCents: -10000,
      splits: [
        { categoryId: a.groceries.id, amountCents: -6000 },
        { categoryId: a.household.id, amountCents: -4000 },
      ],
    });
    // Expense on Savings: -20.00 (Household)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.savings.id,
      date: '2026-03-07',
      payee: 'Hardware Shop',
      amountCents: -2000,
      categoryId: a.household.id,
    });
    // Transfer Checking -> Savings: $500.00 (2 linked rows: -50000 and +50000)
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-03-08',
      amountCents: 50000,
    });
    // Another month expense (should be excluded by month filter)
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-04-01',
      payee: 'April Coffee',
      amountCents: -900,
      categoryId: a.groceries.id,
    });
    // Member B transaction in March (must never bleed into Member A's summary)
    createTransaction(wsB, {
      kind: 'standard',
      accountId: b.checking.id,
      date: '2026-03-05',
      payee: 'Member B Salary',
      amountCents: 999900,
      categoryId: null,
    });

    // 1. Paginated (limit: 1) March Cashflow across all Accounts excludes Transfers
    const marchPage1 = listTransactions(wsA, { month: '2026-03', limit: 1, offset: 0 });
    expect(marchPage1.transactions).toHaveLength(1);
    expect(marchPage1.total).toBe(6); // 4 non-transfer + 2 transfer legs
    expect(marchPage1.summary).toEqual({
      mode: 'cashflow',
      count: 4,
      inflowCents: 250000,
      outflowCents: 16500, // 4500 + 10000 + 2000
      netCents: 233500,
      transferVolumeCents: 0,
    });

    // 2. Single-Account filter still excludes Transfers from Cashflow
    const checkingOnly = listTransactions(wsA, {
      month: '2026-03',
      accountId: a.checking.id,
      limit: 1,
    });
    expect(checkingOnly.total).toBe(4); // 3 non-transfer + 1 transfer leg
    expect(checkingOnly.summary).toEqual({
      mode: 'cashflow',
      count: 3,
      inflowCents: 250000,
      outflowCents: 14500, // 4500 + 10000
      netCents: 235500,
      transferVolumeCents: 0,
    });

    // 3. Category filter attributes only the matching Category Split portion
    const groceriesOnly = listTransactions(wsA, {
      month: '2026-03',
      categoryId: a.groceries.id,
    });
    expect(groceriesOnly.total).toBe(2);
    expect(groceriesOnly.summary).toEqual({
      mode: 'cashflow',
      count: 2,
      inflowCents: 0,
      outflowCents: 10500, // 4500 direct + 6000 split portion
      netCents: -10500,
      transferVolumeCents: 0,
    });

    // 4. Transfers-only filter (All Accounts) deduplicates paired legs for transfer volume
    const transfersAll = listTransactions(wsA, {
      month: '2026-03',
      transfersOnly: true,
      limit: 1,
    });
    expect(transfersAll.transactions).toHaveLength(1);
    expect(transfersAll.total).toBe(2);
    expect(transfersAll.summary).toEqual({
      mode: 'transfers',
      count: 2,
      inflowCents: 0,
      outflowCents: 0,
      netCents: 0,
      transferVolumeCents: 50000,
    });

    // 5. Transfers-only filter (single Account) counts the matching leg's volume
    const transfersChecking = listTransactions(wsA, {
      month: '2026-03',
      accountId: a.checking.id,
      transfersOnly: true,
    });
    expect(transfersChecking.total).toBe(1);
    expect(transfersChecking.summary).toEqual({
      mode: 'transfers',
      count: 1,
      inflowCents: 0,
      outflowCents: 0,
      netCents: 0,
      transferVolumeCents: 50000,
    });
  });

  it('exports all filtered transactions as CSV and enforces the safe row cap', () => {
    for (let i = 1; i <= 4; i++) {
      createTransaction(wsA, {
        kind: 'standard',
        accountId: a.checking.id,
        date: `2026-03-0${i}`,
        payee: `Item ${i}`,
        amountCents: -1000 * i,
        categoryId: a.groceries.id,
      });
    }

    const full = exportTransactionsCsv(wsA, { month: '2026-03' });
    expect(full.exportedCount).toBe(4);
    expect(full.totalCount).toBe(4);
    expect(full.truncated).toBe(false);
    expect(full.filename).toBe('budgetapp-transactions-2026-03.csv');
    expect(full.csv.split('\r\n')).toHaveLength(5); // header + 4 rows

    const capped = exportTransactionsCsv(wsA, { month: '2026-03' }, 2);
    expect(capped.exportedCount).toBe(2);
    expect(capped.totalCount).toBe(4);
    expect(capped.truncated).toBe(true);
    expect(capped.csv.split('\r\n')).toHaveLength(3); // header + 2 newest rows
    expect(capped.csv).toContain('Item 4');
    expect(capped.csv).toContain('Item 3');
    expect(capped.csv).not.toContain('Item 1');
  });

  it('lists distinct recent payee suggestions with most recent non-split non-transfer category, search escaping, limit clamping, and Member isolation', () => {
    // Older non-split transaction for Target -> Groceries
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-01',
      payee: 'Target',
      amountCents: -3000,
      categoryId: a.groceries.id,
    });
    // Newer Category Split transaction for Target -> must not overwrite the non-split category suggestion
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-10',
      payee: 'target',
      amountCents: -5000,
      splits: [
        { categoryId: a.groceries.id, amountCents: -3000 },
        { categoryId: a.household.id, amountCents: -2000 },
      ],
    });
    // Payee with only a split transaction -> appears with null categoryId
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-08',
      payee: 'Costco Wholesale',
      amountCents: -10000,
      splits: [
        { categoryId: a.groceries.id, amountCents: -7000 },
        { categoryId: a.household.id, amountCents: -3000 },
      ],
    });
    // Payee with LIKE special characters
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-09',
      payee: '100% Organic_Market',
      amountCents: -2500,
      categoryId: a.groceries.id,
    });
    // Payee whose most recent non-split transaction is uncategorized
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-02',
      payee: 'Corner Cafe',
      amountCents: -800,
      categoryId: a.groceries.id,
    });
    createTransaction(wsA, {
      kind: 'standard',
      accountId: a.checking.id,
      date: '2026-03-07',
      payee: 'Corner Cafe',
      amountCents: -900,
      categoryId: null,
    });
    // Transfer should be excluded from payee suggestions
    createTransaction(wsA, {
      kind: 'transfer',
      fromAccountId: a.checking.id,
      toAccountId: a.savings.id,
      date: '2026-03-11',
      amountCents: 20000,
      payee: 'Transfer to Savings',
    });
    // Member B transaction must never leak into Member A suggestions
    createTransaction(wsB, {
      kind: 'standard',
      accountId: b.checking.id,
      date: '2026-03-12',
      payee: 'Member B Secret Shop',
      amountCents: -1500,
      categoryId: b.groceries.id,
    });

    const all = listPayeeSuggestions(wsA);
    expect(all.map((s) => s.payee)).toEqual([
      'target',
      '100% Organic_Market',
      'Costco Wholesale',
      'Corner Cafe',
    ]);
    // Target falls back to its most recent non-split, non-transfer transaction (Groceries)
    expect(all[0]).toEqual({
      payee: 'target',
      categoryId: a.groceries.id,
      categoryName: 'Groceries',
      lastUsedDate: '2026-03-10',
    });
    // Split-only payee has null category
    expect(all[2]).toEqual({
      payee: 'Costco Wholesale',
      categoryId: null,
      categoryName: null,
      lastUsedDate: '2026-03-08',
    });
    // Most recent non-split transaction is uncategorized -> null category
    expect(all[3]).toEqual({
      payee: 'Corner Cafe',
      categoryId: null,
      categoryName: null,
      lastUsedDate: '2026-03-07',
    });

    // Search escapes % and _ wildcards
    const specialSearch = listPayeeSuggestions(wsA, { search: '100% Organic_' });
    expect(specialSearch).toHaveLength(1);
    expect(specialSearch[0].payee).toBe('100% Organic_Market');

    // Limit clamping
    expect(listPayeeSuggestions(wsA, { limit: 2 })).toHaveLength(2);
    expect(listPayeeSuggestions(wsA, { limit: 0 })).toHaveLength(4); // invalid/non-positive falls back to default 10

    // Member B sees only its own payees
    const memberBSuggestions = listPayeeSuggestions(wsB);
    expect(memberBSuggestions.map((s) => s.payee)).toEqual(['Member B Secret Shop']);
  });
});
