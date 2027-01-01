import { describe, expect, it } from 'vitest';
import type {
  CategoryGroupWithCategories,
  CreateTransactionInput,
  TransactionDetail,
  UpdateTransactionInput,
} from '@budgetapp/shared';
import {
  getInlineCategoryGroups,
  getInlineCategoryKind,
  runCreateTransactionAction,
  runDeleteTransactionAction,
  runInlineCategorize,
  runUpdateTransactionAction,
} from './transactionActions';

const sampleCategoryGroups: CategoryGroupWithCategories[] = [
  {
    id: 'grp-living',
    name: 'Living',
    kind: 'expense',
    sortOrder: 0,
    categories: [
      {
        id: 'cat-groceries',
        groupId: 'grp-living',
        name: 'Groceries',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 60000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 0,
      },
      {
        id: 'cat-dining',
        groupId: 'grp-living',
        name: 'Dining Out',
        icon: null,
        color: '#C77B2E',
        defaultMonthlyLimitCents: 20000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 1,
      },
    ],
  },
  {
    id: 'grp-empty-expense',
    name: 'Empty Expense Group',
    kind: 'expense',
    sortOrder: 1,
    categories: [],
  },
  {
    id: 'grp-income',
    name: 'Income',
    kind: 'income',
    sortOrder: 2,
    categories: [
      {
        id: 'cat-salary',
        groupId: 'grp-income',
        name: 'Salary',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 0,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 0,
      },
    ],
  },
];

function makeTx(overrides: Partial<TransactionDetail> = {}): TransactionDetail {
  return {
    id: 'tx-1',
    accountId: 'acc-1',
    accountName: 'Checking',
    date: '2026-04-10',
    payee: 'Trader Joes',
    notes: null,
    amountCents: -4500,
    categoryId: null,
    categoryName: null,
    isTransfer: false,
    transferPeerId: null,
    transferPeerAccountId: null,
    transferPeerAccountName: null,
    recurringItemId: null,
    createdAt: '2026-04-10T12:00:00.000Z',
    updatedAt: '2026-04-10T12:00:00.000Z',
    splits: [],
    ...overrides,
  };
}

describe('inline quick-categorization eligibility and category filtering', () => {
  it('returns only non-empty expense category groups for negative outflow rows', () => {
    const outflow = makeTx({ amountCents: -4500 });

    expect(getInlineCategoryKind(outflow)).toBe('expense');
    expect(getInlineCategoryGroups(sampleCategoryGroups, outflow).map((g) => g.id)).toEqual([
      'grp-living',
    ]);
  });

  it('returns only non-empty income category groups for positive inflow rows', () => {
    const inflow = makeTx({ amountCents: 250000, payee: 'Payroll' });

    expect(getInlineCategoryKind(inflow)).toBe('income');
    expect(getInlineCategoryGroups(sampleCategoryGroups, inflow).map((g) => g.id)).toEqual([
      'grp-income',
    ]);
  });

  it('disallows inline categorization for Transfers', () => {
    const transfer = makeTx({
      isTransfer: true,
      transferPeerId: 'tx-2',
      transferPeerAccountId: 'acc-2',
      transferPeerAccountName: 'Savings',
    });

    expect(getInlineCategoryKind(transfer)).toBeNull();
    expect(getInlineCategoryGroups(sampleCategoryGroups, transfer)).toEqual([]);
  });

  it('disallows inline categorization for Category Splits', () => {
    const splitTx = makeTx({
      amountCents: -6000,
      categoryId: null,
      splits: [
        {
          id: 'sp-1',
          transactionId: 'tx-1',
          categoryId: 'cat-groceries',
          categoryName: 'Groceries',
          amountCents: -4000,
          memo: null,
        },
        {
          id: 'sp-2',
          transactionId: 'tx-1',
          categoryId: 'cat-dining',
          categoryName: 'Dining Out',
          amountCents: -2000,
          memo: null,
        },
      ],
    });

    expect(getInlineCategoryKind(splitTx)).toBeNull();
    expect(getInlineCategoryGroups(sampleCategoryGroups, splitTx)).toEqual([]);
  });
});

describe('runInlineCategorize', () => {
  it('updates categoryId and surfaces a concise success toast for a single-category row', async () => {
    const calls: Array<{ id: string; input: { categoryId?: string | null } }> = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    const ok = await runInlineCategorize(
      {
        transaction: makeTx({ id: 'tx-1', categoryId: null }),
        categoryId: 'cat-groceries',
        categoryName: 'Groceries',
      },
      {
        updateTransaction: async (args) => {
          calls.push(args);
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(ok).toBe(true);
    expect(calls).toEqual([{ id: 'tx-1', input: { categoryId: 'cat-groceries' } }]);
    expect(toasts).toEqual([{ message: 'Categorized as "Groceries"', tone: 'success' }]);
  });

  it('clears category and surfaces a success toast when Uncategorized is chosen', async () => {
    const calls: Array<{ id: string; input: { categoryId?: string | null } }> = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    const ok = await runInlineCategorize(
      {
        transaction: makeTx({ id: 'tx-1', categoryId: 'cat-groceries', categoryName: 'Groceries' }),
        categoryId: null,
        categoryName: null,
      },
      {
        updateTransaction: async (args) => {
          calls.push(args);
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(ok).toBe(true);
    expect(calls).toEqual([{ id: 'tx-1', input: { categoryId: null } }]);
    expect(toasts).toEqual([{ message: 'Cleared category', tone: 'success' }]);
  });

  it('treats selecting the already-assigned category as a no-op without mutating or toasting', async () => {
    let called = false;
    const toasts: Array<{ message: string; tone?: string }> = [];

    const ok = await runInlineCategorize(
      {
        transaction: makeTx({ id: 'tx-1', categoryId: 'cat-groceries', categoryName: 'Groceries' }),
        categoryId: 'cat-groceries',
        categoryName: 'Groceries',
      },
      {
        updateTransaction: async () => {
          called = true;
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(ok).toBe(true);
    expect(called).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('refuses to inline-categorize Transfers or Category Splits without mutating', async () => {
    let called = false;
    const toasts: Array<{ message: string; tone?: string }> = [];

    const transferOk = await runInlineCategorize(
      {
        transaction: makeTx({ isTransfer: true }),
        categoryId: 'cat-groceries',
        categoryName: 'Groceries',
      },
      {
        updateTransaction: async () => {
          called = true;
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    const splitOk = await runInlineCategorize(
      {
        transaction: makeTx({
          splits: [
            {
              id: 'sp-1',
              transactionId: 'tx-1',
              categoryId: 'cat-groceries',
              categoryName: 'Groceries',
              amountCents: -2000,
              memo: null,
            },
            {
              id: 'sp-2',
              transactionId: 'tx-1',
              categoryId: 'cat-dining',
              categoryName: 'Dining Out',
              amountCents: -2500,
              memo: null,
            },
          ],
        }),
        categoryId: 'cat-groceries',
        categoryName: 'Groceries',
      },
      {
        updateTransaction: async () => {
          called = true;
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(transferOk).toBe(false);
    expect(splitOk).toBe(false);
    expect(called).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('surfaces an error toast when the mutation fails', async () => {
    const toasts: Array<{ message: string; tone?: string }> = [];

    const ok = await runInlineCategorize(
      {
        transaction: makeTx({ id: 'tx-1' }),
        categoryId: 'cat-groceries',
        categoryName: 'Groceries',
      },
      {
        updateTransaction: async () => {
          throw new Error('Category not found');
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(ok).toBe(false);
    expect(toasts).toEqual([{ message: 'Category not found', tone: 'error' }]);
  });
});

describe('transaction create, edit, and delete action toasts', () => {
  it('surfaces concise success toasts for standard, transfer, and Account Split creation', async () => {
    const cases: Array<{ payload: CreateTransactionInput; expectedMessage: string }> = [
      {
        payload: {
          kind: 'standard',
          accountId: 'acc-1',
          date: '2026-04-10',
          payee: 'Trader Joes',
          notes: null,
          amountCents: -4500,
          categoryId: 'cat-groceries',
        },
        expectedMessage: 'Transaction saved',
      },
      {
        payload: {
          kind: 'transfer',
          fromAccountId: 'acc-1',
          toAccountId: 'acc-2',
          date: '2026-04-10',
          amountCents: 10000,
          payee: 'Savings transfer',
          notes: null,
        },
        expectedMessage: 'Transfer saved',
      },
      {
        payload: {
          kind: 'account_split',
          date: '2026-04-10',
          payee: 'Payroll',
          notes: null,
          amountCents: 200000,
          categoryId: 'cat-salary',
          allocations: [
            { accountId: 'acc-1', amountCents: 150000 },
            { accountId: 'acc-2', amountCents: 50000 },
          ],
        },
        expectedMessage: 'Account Split saved',
      },
    ];

    for (const { payload, expectedMessage } of cases) {
      const toasts: Array<{ message: string; tone?: string }> = [];
      let closed = false;

      const result = await runCreateTransactionAction(payload, {
        createTransaction: async () => ({}),
        showToast: (message, tone) => toasts.push({ message, tone }),
        onSuccess: () => {
          closed = true;
        },
      });

      expect(result).toEqual({ ok: true });
      expect(closed).toBe(true);
      expect(toasts).toEqual([{ message: expectedMessage, tone: 'success' }]);
    }
  });

  it('returns the error without toasting or closing when creation fails', async () => {
    const toasts: Array<{ message: string; tone?: string }> = [];
    let closed = false;

    const result = await runCreateTransactionAction(
      {
        kind: 'standard',
        accountId: 'acc-1',
        date: '2026-04-10',
        payee: 'Trader Joes',
        notes: null,
        amountCents: -4500,
        categoryId: null,
      },
      {
        createTransaction: async () => {
          throw new Error('Account not found');
        },
        showToast: (message, tone) => toasts.push({ message, tone }),
        onSuccess: () => {
          closed = true;
        },
      },
    );

    expect(result).toEqual({ ok: false, error: 'Account not found' });
    expect(closed).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('surfaces concise success toasts for standard and transfer edits', async () => {
    const toasts: Array<{ message: string; tone?: string }> = [];
    let closeCount = 0;
    const input: UpdateTransactionInput = { payee: 'Updated Payee' };

    const std = await runUpdateTransactionAction(
      { id: 'tx-1', isTransfer: false, payload: input },
      {
        updateTransaction: async () => ({}),
        showToast: (message, tone) => toasts.push({ message, tone }),
        onSuccess: () => {
          closeCount += 1;
        },
      },
    );
    const xfer = await runUpdateTransactionAction(
      { id: 'tx-2', isTransfer: true, payload: input },
      {
        updateTransaction: async () => ({}),
        showToast: (message, tone) => toasts.push({ message, tone }),
        onSuccess: () => {
          closeCount += 1;
        },
      },
    );

    expect(std).toEqual({ ok: true });
    expect(xfer).toEqual({ ok: true });
    expect(closeCount).toBe(2);
    expect(toasts).toEqual([
      { message: 'Transaction updated', tone: 'success' },
      { message: 'Transfer updated', tone: 'success' },
    ]);
  });

  it('surfaces concise success toasts for standard and transfer deletes', async () => {
    const toasts: Array<{ message: string; tone?: string }> = [];
    let closeCount = 0;

    const std = await runDeleteTransactionAction(
      { id: 'tx-1', isTransfer: false },
      {
        deleteTransaction: async () => ({ deleted: true, id: 'tx-1', deletedPeerId: null }),
        showToast: (message, tone) => toasts.push({ message, tone }),
        onSuccess: () => {
          closeCount += 1;
        },
      },
    );
    const xfer = await runDeleteTransactionAction(
      { id: 'tx-2', isTransfer: true },
      {
        deleteTransaction: async () => ({ deleted: true, id: 'tx-2', deletedPeerId: 'tx-3' }),
        showToast: (message, tone) => toasts.push({ message, tone }),
        onSuccess: () => {
          closeCount += 1;
        },
      },
    );

    expect(std).toEqual({ ok: true });
    expect(xfer).toEqual({ ok: true });
    expect(closeCount).toBe(2);
    expect(toasts).toEqual([
      { message: 'Transaction deleted', tone: 'success' },
      { message: 'Transfer deleted', tone: 'success' },
    ]);
  });
});
