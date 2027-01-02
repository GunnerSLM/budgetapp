import { describe, expect, it } from 'vitest';
import type {
  CategoryGroupWithCategories,
  PayeeSuggestion,
  TransactionDetail,
} from '@budgetapp/shared';
import {
  applyPayeeSuggestion,
  backfillTransactionFormAccounts,
  buildCreateTransactionPayload,
  buildUpdateTransactionPayload,
  changeTransferFromAccount,
  computeAccountSplitCents,
  createEditTransactionFormState,
  createInitialTransactionFormState,
  filterCategoryGroupsForMode,
  resetTransactionFormForAddAnother,
  switchAccountSplitMode,
  switchTransactionFormMode,
  toggleAccountSplit,
  toggleCategorySplit,
  validateAndBuildAccountSplits,
  validateAndBuildSplits,
} from './transactionForm';

const ACCOUNTS = [
  { id: 'acc-checking', name: 'Checking' },
  { id: 'acc-savings', name: 'Savings' },
];

describe('transactionForm: create payload & sign conventions', () => {
  it('builds a negative-cents standard payload for an expense', () => {
    const state = {
      ...createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      amount: '42.50',
      payee: '  Trader Joes  ',
      categoryId: 'cat-groceries',
      notes: '  weekly groceries  ',
    };

    const result = buildCreateTransactionPayload(state);
    expect(result).toEqual({
      ok: true,
      payload: {
        kind: 'standard',
        accountId: 'acc-checking',
        date: '2026-04-15',
        payee: 'Trader Joes',
        notes: 'weekly groceries',
        amountCents: -4250,
        categoryId: 'cat-groceries',
      },
    });
  });

  it('builds a positive-cents standard payload for income', () => {
    const state = {
      ...createInitialTransactionFormState({
        initialMode: 'income',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      amount: '2500',
      payee: 'Acme Payroll',
      categoryId: 'cat-salary',
      notes: '   ',
    };

    const result = buildCreateTransactionPayload(state);
    expect(result).toEqual({
      ok: true,
      payload: {
        kind: 'standard',
        accountId: 'acc-checking',
        date: '2026-04-15',
        payee: 'Acme Payroll',
        notes: null,
        amountCents: 250000,
        categoryId: 'cat-salary',
      },
    });
  });

  it('builds a positive-cents transfer payload with distinct source and destination accounts', () => {
    const state = {
      ...createInitialTransactionFormState({
        initialMode: 'transfer',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      amount: '500.00',
      payee: '   ',
      notes: '',
    };

    const result = buildCreateTransactionPayload(state);
    expect(result).toEqual({
      ok: true,
      payload: {
        kind: 'transfer',
        fromAccountId: 'acc-checking',
        toAccountId: 'acc-savings',
        date: '2026-04-15',
        amountCents: 50000,
        payee: undefined,
        notes: null,
      },
    });
  });

  it('rejects non-positive or unparseable amounts', () => {
    const base = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });

    expect(buildCreateTransactionPayload({ ...base, amount: '0' })).toEqual({
      ok: false,
      error: 'Please enter a positive amount.',
    });
    expect(buildCreateTransactionPayload({ ...base, amount: '-10.00' })).toEqual({
      ok: false,
      error: 'Please enter a positive amount.',
    });
    expect(buildCreateTransactionPayload({ ...base, amount: 'abc' })).toEqual({
      ok: false,
      error: 'Please enter a positive amount.',
    });
  });

  it('rejects self-transfers and missing transfer accounts', () => {
    const base = createInitialTransactionFormState({
      initialMode: 'transfer',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });

    expect(
      buildCreateTransactionPayload({
        ...base,
        amount: '100',
        accountId: 'acc-checking',
        toAccountId: 'acc-checking',
      }),
    ).toEqual({
      ok: false,
      error: 'Source and destination accounts must be different.',
    });

    expect(
      buildCreateTransactionPayload({
        ...base,
        amount: '100',
        accountId: 'acc-checking',
        toAccountId: '',
      }),
    ).toEqual({
      ok: false,
      error: 'Select both source and destination accounts.',
    });
  });
});

describe('transactionForm: split validation & split payloads', () => {
  it('builds a signed split payload with parent categoryId null for an expense', () => {
    const state = {
      ...createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      amount: '100.00',
      payee: 'Target',
      categoryId: 'cat-ignored',
      isSplit: true,
      splits: [
        { categoryId: 'cat-groceries', amount: '65.25', memo: '  food  ' },
        { categoryId: 'cat-home', amount: '34.75', memo: '' },
      ],
    };

    const result = buildCreateTransactionPayload(state);
    expect(result).toEqual({
      ok: true,
      payload: {
        kind: 'standard',
        accountId: 'acc-checking',
        date: '2026-04-15',
        payee: 'Target',
        notes: null,
        amountCents: -10000,
        categoryId: null,
        splits: [
          { categoryId: 'cat-groceries', amountCents: -6525, memo: 'food' },
          { categoryId: 'cat-home', amountCents: -3475, memo: null },
        ],
      },
    });
  });

  it('applies positive signs to split lines for income', () => {
    const state = {
      ...createInitialTransactionFormState({
        initialMode: 'income',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      amount: '1000.00',
      payee: 'Bonus & Salary',
      isSplit: true,
      splits: [
        { categoryId: 'cat-salary', amount: '800', memo: '' },
        { categoryId: 'cat-bonus', amount: '200', memo: 'Q1' },
      ],
    };

    const result = buildCreateTransactionPayload(state);
    expect(result).toEqual({
      ok: true,
      payload: {
        kind: 'standard',
        accountId: 'acc-checking',
        date: '2026-04-15',
        payee: 'Bonus & Salary',
        notes: null,
        amountCents: 100000,
        categoryId: null,
        splits: [
          { categoryId: 'cat-salary', amountCents: 80000, memo: null },
          { categoryId: 'cat-bonus', amountCents: 20000, memo: 'Q1' },
        ],
      },
    });
  });

  it('rejects fewer than 2 rows, missing categories, non-positive row amounts, and sum mismatches', () => {
    expect(
      validateAndBuildSplits([{ categoryId: 'cat-1', amount: '10', memo: '' }], 1000, -1),
    ).toEqual({
      ok: false,
      error: 'A split transaction needs at least 2 split lines.',
    });

    expect(
      validateAndBuildSplits(
        [
          { categoryId: 'cat-1', amount: '6', memo: '' },
          { categoryId: '', amount: '4', memo: '' },
        ],
        1000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Split line 2 needs a category.',
    });

    expect(
      validateAndBuildSplits(
        [
          { categoryId: 'cat-1', amount: '12', memo: '' },
          { categoryId: 'cat-2', amount: '-2', memo: '' },
        ],
        1000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Split line 2 must be a positive amount greater than zero.',
    });

    expect(
      validateAndBuildSplits(
        [
          { categoryId: 'cat-1', amount: '0', memo: '' },
          { categoryId: 'cat-2', amount: '10', memo: '' },
        ],
        1000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Split line 1 must be a positive amount greater than zero.',
    });

    expect(
      validateAndBuildSplits(
        [
          { categoryId: 'cat-1', amount: '6.00', memo: '' },
          { categoryId: 'cat-2', amount: '3.99', memo: '' },
        ],
        1000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Split amounts must add up to the total transaction amount.',
    });
  });
});

function makeTransaction(overrides: Partial<TransactionDetail> = {}): TransactionDetail {
  return {
    id: 'tx-1',
    accountId: 'acc-checking',
    accountName: 'Checking',
    date: '2026-04-10',
    payee: 'Coffee Shop',
    notes: 'morning latte',
    amountCents: -575,
    categoryId: 'cat-dining',
    categoryName: 'Dining',
    isTransfer: false,
    transferPeerId: null,
    transferPeerAccountId: null,
    transferPeerAccountName: null,
    recurringItemId: null,
    createdAt: '2026-04-10T10:00:00.000Z',
    updatedAt: '2026-04-10T10:00:00.000Z',
    splits: [],
    ...overrides,
  };
}

describe('transactionForm: edit state & update payload', () => {
  it('hydrates a single-category expense and sends splits: [] on update to clear splits', () => {
    const tx = makeTransaction();
    const state = createEditTransactionFormState(tx);

    expect(state.mode).toBe('expense');
    expect(state.amount).toBe('5.75');
    expect(state.isSplit).toBe(false);
    expect(state.splits[0].categoryId).toBe('cat-dining');

    const result = buildUpdateTransactionPayload({ ...state, amount: '6.25' });
    expect(result).toEqual({
      ok: true,
      payload: {
        accountId: 'acc-checking',
        date: '2026-04-10',
        payee: 'Coffee Shop',
        notes: 'morning latte',
        amountCents: -625,
        categoryId: 'cat-dining',
        splits: [],
      },
    });
  });

  it('hydrates a split transaction and updates signed split lines', () => {
    const tx = makeTransaction({
      amountCents: -10000,
      categoryId: null,
      splits: [
        { id: 'sp-1', transactionId: 'tx-1', categoryId: 'cat-a', amountCents: -7000, memo: 'first' },
        { id: 'sp-2', transactionId: 'tx-1', categoryId: 'cat-b', amountCents: -3000, memo: null },
      ],
    });
    const state = createEditTransactionFormState(tx);

    expect(state.isSplit).toBe(true);
    expect(state.splits).toEqual([
      { categoryId: 'cat-a', amount: '70.00', memo: 'first' },
      { categoryId: 'cat-b', amount: '30.00', memo: '' },
    ]);

    const result = buildUpdateTransactionPayload(state);
    expect(result).toEqual({
      ok: true,
      payload: {
        accountId: 'acc-checking',
        date: '2026-04-10',
        payee: 'Coffee Shop',
        notes: 'morning latte',
        amountCents: -10000,
        categoryId: null,
        splits: [
          { categoryId: 'cat-a', amountCents: -7000, memo: 'first' },
          { categoryId: 'cat-b', amountCents: -3000, memo: null },
        ],
      },
    });
  });

  it('preserves original transfer sign (outflow or inflow) when updating a paired transfer', () => {
    const outflowTransfer = makeTransaction({
      isTransfer: true,
      amountCents: -25000,
      categoryId: null,
      transferPeerId: 'tx-2',
      transferPeerAccountId: 'acc-savings',
    });
    const inflowTransfer = makeTransaction({
      id: 'tx-2',
      accountId: 'acc-savings',
      isTransfer: true,
      amountCents: 25000,
      categoryId: null,
      transferPeerId: 'tx-1',
      transferPeerAccountId: 'acc-checking',
    });

    const outState = createEditTransactionFormState(outflowTransfer);
    expect(buildUpdateTransactionPayload({ ...outState, amount: '300.00' })).toEqual({
      ok: true,
      payload: {
        date: '2026-04-10',
        payee: 'Coffee Shop',
        notes: 'morning latte',
        amountCents: -30000,
      },
    });

    const inState = createEditTransactionFormState(inflowTransfer);
    expect(buildUpdateTransactionPayload({ ...inState, amount: '300.00' })).toEqual({
      ok: true,
      payload: {
        date: '2026-04-10',
        payee: 'Coffee Shop',
        notes: 'morning latte',
        amountCents: 30000,
      },
    });
  });
});

describe('transactionForm: mode switches, account transitions & category filtering', () => {
  it('clears categoryId and split row categories when switching between expense and income', () => {
    const initial = {
      ...createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      categoryId: 'cat-groceries',
      isSplit: true,
      splits: [
        { categoryId: 'cat-groceries', amount: '40', memo: 'food' },
        { categoryId: 'cat-home', amount: '60', memo: 'soap' },
      ],
    };

    const switched = switchTransactionFormMode(initial, 'income', ACCOUNTS);
    expect(switched.mode).toBe('income');
    expect(switched.categoryId).toBe('');
    expect(switched.isSplit).toBe(true);
    expect(switched.splits).toEqual([
      { categoryId: '', amount: '40', memo: 'food' },
      { categoryId: '', amount: '60', memo: 'soap' },
    ]);

    // Switching to the same mode is a no-op
    expect(switchTransactionFormMode(switched, 'income', ACCOUNTS)).toBe(switched);
  });

  it('disables splits and ensures a distinct destination account when switching to transfer', () => {
    const initial = {
      ...createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      accountId: 'acc-checking',
      toAccountId: 'acc-checking',
      categoryId: 'cat-groceries',
      isSplit: true,
    };

    const switched = switchTransactionFormMode(initial, 'transfer', ACCOUNTS);
    expect(switched.mode).toBe('transfer');
    expect(switched.isSplit).toBe(false);
    expect(switched.categoryId).toBe('');
    expect(switched.toAccountId).toBe('acc-savings');
  });

  it('auto-selects a different destination account when transfer source matches destination', () => {
    const initial = createInitialTransactionFormState({
      initialMode: 'transfer',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });

    const changed = changeTransferFromAccount(initial, 'acc-savings', ACCOUNTS);
    expect(changed.accountId).toBe('acc-savings');
    expect(changed.toAccountId).toBe('acc-checking');
  });

  it('backfills empty account IDs once accounts load without overwriting member choices', () => {
    const empty = createInitialTransactionFormState({
      initialMode: 'transfer',
      accounts: [],
      today: '2026-04-15',
    });
    expect(empty.accountId).toBe('');
    expect(empty.toAccountId).toBe('');

    const filled = backfillTransactionFormAccounts(empty, ACCOUNTS);
    expect(filled.accountId).toBe('acc-checking');
    expect(filled.toAccountId).toBe('acc-savings');

    // Already-chosen accounts are preserved (same object reference)
    const custom = { ...filled, accountId: 'acc-savings', toAccountId: 'acc-checking' };
    expect(backfillTransactionFormAccounts(custom, ACCOUNTS)).toBe(custom);
  });

  it('filters category groups by transaction mode and separates non-empty groups', () => {
    const groups: CategoryGroupWithCategories[] = [
      {
        id: 'grp-living',
        name: 'Living',
        kind: 'expense',
        sortOrder: 0,
        categories: [
          {
            id: 'cat-rent',
            groupId: 'grp-living',
            name: 'Rent',
            icon: null,
            color: null,
            defaultMonthlyLimitCents: 0,
            rolloverEnabled: false,
            rolloverStartMonth: null,
            isArchived: false,
            sortOrder: 0,
          },
        ],
      },
      {
        id: 'grp-empty-expense',
        name: 'Empty Expense',
        kind: 'expense',
        sortOrder: 1,
        categories: [],
      },
      {
        id: 'grp-income',
        name: 'Income',
        kind: 'income',
        sortOrder: 2,
        categories: [],
      },
    ];

    const expenseFiltered = filterCategoryGroupsForMode(groups, 'expense');
    expect(expenseFiltered.groupsForMode.map((g) => g.id)).toEqual([
      'grp-living',
      'grp-empty-expense',
    ]);
    expect(expenseFiltered.relevantGroups.map((g) => g.id)).toEqual(['grp-living']);

    const incomeFiltered = filterCategoryGroupsForMode(groups, 'income');
    expect(incomeFiltered.groupsForMode.map((g) => g.id)).toEqual(['grp-income']);
    expect(incomeFiltered.relevantGroups).toEqual([]);
  });
});

describe('transactionForm: Account Splits (dollar amounts)', () => {
  const THREE_ACCOUNTS = [
    { id: 'acc-checking', name: 'Checking' },
    { id: 'acc-savings', name: 'Savings' },
    { id: 'acc-cash', name: 'Cash' },
  ];

  it('toggles Account Split on/off with 2 distinct accounts and enforces mutual exclusivity with Category Split', () => {
    const initial = createInitialTransactionFormState({
      initialMode: 'income',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    expect(initial.isAccountSplit).toBe(false);

    // Enable Category Split first, then toggle Account Split on -> disables Category Split
    const withCategorySplit = toggleCategorySplit(initial);
    expect(withCategorySplit.isSplit).toBe(true);
    expect(withCategorySplit.isAccountSplit).toBe(false);

    const withAccountSplit = toggleAccountSplit(withCategorySplit, ACCOUNTS);
    expect(withAccountSplit.isAccountSplit).toBe(true);
    expect(withAccountSplit.isSplit).toBe(false);
    expect(withAccountSplit.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '' },
      { accountId: 'acc-savings', value: '' },
    ]);

    // Toggling Category Split back on disables Account Split
    const backToCategorySplit = toggleCategorySplit(withAccountSplit);
    expect(backToCategorySplit.isSplit).toBe(true);
    expect(backToCategorySplit.isAccountSplit).toBe(false);

    // Cannot enable Account Split with fewer than 2 active accounts
    const singleAccountState = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: [ACCOUNTS[0]],
      today: '2026-04-15',
    });
    expect(toggleAccountSplit(singleAccountState, [ACCOUNTS[0]]).isAccountSplit).toBe(false);
  });

  it('exits Account Split cleanly when switching to transfer, and preserves it between expense and income', () => {
    const initial = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: THREE_ACCOUNTS,
      today: '2026-04-15',
    });
    const splitOn = {
      ...toggleAccountSplit(initial, THREE_ACCOUNTS),
      categoryId: 'cat-groceries',
      accountSplits: [
        { accountId: 'acc-checking', value: '60.00' },
        { accountId: 'acc-cash', value: '40.00' },
      ],
    };

    // Switching expense -> income preserves Account Split and rows, clears category
    const switchedToIncome = switchTransactionFormMode(splitOn, 'income', THREE_ACCOUNTS);
    expect(switchedToIncome.isAccountSplit).toBe(true);
    expect(switchedToIncome.categoryId).toBe('');
    expect(switchedToIncome.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '60.00' },
      { accountId: 'acc-cash', value: '40.00' },
    ]);

    // Switching to transfer exits Account Split
    const switchedToTransfer = switchTransactionFormMode(
      switchedToIncome,
      'transfer',
      THREE_ACCOUNTS,
    );
    expect(switchedToTransfer.isAccountSplit).toBe(false);
    expect(switchedToTransfer.isSplit).toBe(false);
  });

  it('builds positive-cents income and negative-cents expense account_split payloads', () => {
    const incomeBase = toggleAccountSplit(
      createInitialTransactionFormState({
        initialMode: 'income',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      ACCOUNTS,
    );
    const incomeResult = buildCreateTransactionPayload({
      ...incomeBase,
      amount: '3000.00',
      payee: '  Acme Payroll  ',
      notes: '  Direct deposit  ',
      categoryId: 'cat-salary',
      accountSplits: [
        { accountId: 'acc-checking', value: '2100.00' },
        { accountId: 'acc-savings', value: '900.00' },
      ],
    });

    expect(incomeResult).toEqual({
      ok: true,
      payload: {
        kind: 'account_split',
        date: '2026-04-15',
        payee: 'Acme Payroll',
        notes: 'Direct deposit',
        amountCents: 300000,
        categoryId: 'cat-salary',
        allocations: [
          { accountId: 'acc-checking', amountCents: 210000 },
          { accountId: 'acc-savings', amountCents: 90000 },
        ],
      },
    });

    const expenseBase = toggleAccountSplit(
      createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: THREE_ACCOUNTS,
        today: '2026-04-16',
      }),
      THREE_ACCOUNTS,
    );
    const expenseResult = buildCreateTransactionPayload({
      ...expenseBase,
      amount: '150.00',
      payee: 'Costco',
      notes: '',
      categoryId: '',
      accountSplits: [
        { accountId: 'acc-checking', value: '70.00' },
        { accountId: 'acc-savings', value: '50.00' },
        { accountId: 'acc-cash', value: '30.00' },
      ],
    });

    expect(expenseResult).toEqual({
      ok: true,
      payload: {
        kind: 'account_split',
        date: '2026-04-16',
        payee: 'Costco',
        notes: null,
        amountCents: -15000,
        categoryId: null,
        allocations: [
          { accountId: 'acc-checking', amountCents: -7000 },
          { accountId: 'acc-savings', amountCents: -5000 },
          { accountId: 'acc-cash', amountCents: -3000 },
        ],
      },
    });
  });

  it('rejects invalid Account Split rows (fewer than 2, missing/duplicate account, non-positive amount, sum mismatch)', () => {
    expect(
      validateAndBuildAccountSplits([{ accountId: 'acc-checking', value: '100' }], 10000, -1),
    ).toEqual({
      ok: false,
      error: 'An Account Split needs at least 2 account lines.',
    });

    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '50' },
          { accountId: '', value: '50' },
        ],
        10000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split line 2 needs an account.',
    });

    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '50' },
          { accountId: 'acc-checking', value: '50' },
        ],
        10000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Each Account Split line must use a different account.',
    });

    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '100' },
          { accountId: 'acc-savings', value: '0' },
        ],
        10000,
        1,
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split line 2 must be a positive amount greater than zero.',
    });

    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '120' },
          { accountId: 'acc-savings', value: '-20' },
        ],
        10000,
        1,
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split line 2 must be a positive amount greater than zero.',
    });

    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '60' },
          { accountId: 'acc-savings', value: '30' },
        ],
        10000,
        -1,
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split amounts must add up to the total transaction amount.',
    });
  });

  it('backfills empty Account Split accounts once loaded and keeps edit state single-account', () => {
    const empty = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: [],
      today: '2026-04-15',
    });
    const filled = backfillTransactionFormAccounts(empty, ACCOUNTS);
    expect(filled.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '' },
      { accountId: 'acc-savings', value: '' },
    ]);

    const editTx: TransactionDetail = {
      id: 'tx-1',
      accountId: 'acc-checking',
      date: '2026-04-15',
      payee: 'Trader Joes',
      notes: null,
      amountCents: -5000,
      categoryId: 'cat-groceries',
      categoryName: 'Groceries',
      isTransfer: false,
      transferPeerId: null,
      transferPeerAccountId: null,
      transferPeerAccountName: null,
      recurringItemId: null,
      createdAt: '2026-04-15T00:00:00.000Z',
      updatedAt: '2026-04-15T00:00:00.000Z',
      splits: [],
    };
    const editState = createEditTransactionFormState(editTx);
    expect(editState.isAccountSplit).toBe(false);
  });
});

describe('transactionForm: Account Splits (percentage mode)', () => {
  it('defaults accountSplitMode to amount and computes percentage-to-cents with last-line remainder absorption', () => {
    const initial = createInitialTransactionFormState({
      initialMode: 'income',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    expect(initial.accountSplitMode).toBe('amount');

    // $20.01 split 50% / 50% -> $10.00 and $10.01
    expect(
      computeAccountSplitCents(
        [
          { accountId: 'acc-checking', value: '50' },
          { accountId: 'acc-savings', value: '50' },
        ],
        2001,
      ),
    ).toEqual([1000, 1001]);

    // $10.00 split 33.33% / 33.33% / 33.34% -> $3.33, $3.33, $3.34
    expect(
      computeAccountSplitCents(
        [
          { accountId: 'acc-checking', value: '33.33' },
          { accountId: 'acc-savings', value: '33.33' },
          { accountId: 'acc-cash', value: '33.34' },
        ],
        1000,
      ),
    ).toEqual([333, 333, 334]);

    // $10.00 split 66.67% / 33.33% -> $6.67 and $3.33 (rounds prior line to nearest cent)
    expect(
      computeAccountSplitCents(
        [
          { accountId: 'acc-checking', value: '66.67%' },
          { accountId: 'acc-savings', value: '33.33%' },
        ],
        1000,
      ),
    ).toEqual([667, 333]);

    // Partial / incomplete percentages show individual line previews without stealing remainder
    expect(
      computeAccountSplitCents(
        [
          { accountId: 'acc-checking', value: '40' },
          { accountId: 'acc-savings', value: '' },
        ],
        10000,
      ),
    ).toEqual([4000, null]);

    // Zero or invalid total produces nulls
    expect(
      computeAccountSplitCents(
        [
          { accountId: 'acc-checking', value: '50' },
          { accountId: 'acc-savings', value: '50' },
        ],
        0,
      ),
    ).toEqual([null, null]);
  });

  it('builds signed income and expense account_split payloads from percentage mode with exact cents', () => {
    const incomeBase = toggleAccountSplit(
      createInitialTransactionFormState({
        initialMode: 'income',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      ACCOUNTS,
    );
    const incomeResult = buildCreateTransactionPayload({
      ...incomeBase,
      amount: '20.01',
      payee: 'Freelance Client',
      categoryId: 'cat-salary',
      accountSplitMode: 'percent',
      accountSplits: [
        { accountId: 'acc-checking', value: '50' },
        { accountId: 'acc-savings', value: '50' },
      ],
    });
    expect(incomeResult).toEqual({
      ok: true,
      payload: {
        kind: 'account_split',
        date: '2026-04-15',
        payee: 'Freelance Client',
        notes: null,
        amountCents: 2001,
        categoryId: 'cat-salary',
        allocations: [
          { accountId: 'acc-checking', amountCents: 1000 },
          { accountId: 'acc-savings', amountCents: 1001 },
        ],
      },
    });

    const threeAccounts = [
      ...ACCOUNTS,
      { id: 'acc-cash', name: 'Cash' },
    ];
    const expenseBase = toggleAccountSplit(
      createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: threeAccounts,
        today: '2026-04-16',
      }),
      threeAccounts,
    );
    const expenseResult = buildCreateTransactionPayload({
      ...expenseBase,
      amount: '10.00',
      payee: 'Corner Market',
      accountSplitMode: 'percent',
      accountSplits: [
        { accountId: 'acc-checking', value: '33.33' },
        { accountId: 'acc-savings', value: '33.33' },
        { accountId: 'acc-cash', value: '33.34' },
      ],
    });
    expect(expenseResult).toEqual({
      ok: true,
      payload: {
        kind: 'account_split',
        date: '2026-04-16',
        payee: 'Corner Market',
        notes: null,
        amountCents: -1000,
        categoryId: null,
        allocations: [
          { accountId: 'acc-checking', amountCents: -333 },
          { accountId: 'acc-savings', amountCents: -333 },
          { accountId: 'acc-cash', amountCents: -334 },
        ],
      },
    });
  });

  it('validates percentage sums, floating-point tolerance, non-positive percentages, and zero-cent computed lines', () => {
    // Rejects sum != 100%
    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '50' },
          { accountId: 'acc-savings', value: '49.99' },
        ],
        10000,
        -1,
        'percent',
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split percentages must add up to 100%.',
    });

    // Accepts floating-point sum equal to 100% within tolerance
    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '0.1' },
          { accountId: 'acc-savings', value: '0.2' },
          { accountId: 'acc-cash', value: '99.7' },
        ],
        100000,
        1,
        'percent',
      ),
    ).toEqual({
      ok: true,
      allocations: [
        { accountId: 'acc-checking', amountCents: 100 },
        { accountId: 'acc-savings', amountCents: 200 },
        { accountId: 'acc-cash', amountCents: 99700 },
      ],
    });

    // Rejects non-positive percentage
    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '100' },
          { accountId: 'acc-savings', value: '0' },
        ],
        10000,
        -1,
        'percent',
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split line 2 must be a positive percentage greater than zero.',
    });

    // Rejects computed line <= 0 cents (e.g., $0.01 split 50% / 50%)
    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '50' },
          { accountId: 'acc-savings', value: '50' },
        ],
        1,
        -1,
        'percent',
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split line 1 computes to zero cents; adjust percentages or total amount.',
    });

    // Rejects last line computed <= 0 cents (e.g., $0.02 split 99% / 1% -> 2 cents and 0 cents)
    expect(
      validateAndBuildAccountSplits(
        [
          { accountId: 'acc-checking', value: '99' },
          { accountId: 'acc-savings', value: '1' },
        ],
        2,
        1,
        'percent',
      ),
    ).toEqual({
      ok: false,
      error: 'Account Split line 2 computes to zero cents; adjust percentages or total amount.',
    });
  });

  it('converts numeric row values in place when toggling $ <-> % with a valid positive total', () => {
    const base = toggleAccountSplit(
      createInitialTransactionFormState({
        initialMode: 'income',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      ACCOUNTS,
    );

    // $ -> % with exact 70/30 split
    const dollarState = {
      ...base,
      amount: '100.00',
      accountSplits: [
        { accountId: 'acc-checking', value: '70.00' },
        { accountId: 'acc-savings', value: '30.00' },
      ],
    };
    const asPercent = switchAccountSplitMode(dollarState, 'percent');
    expect(asPercent.accountSplitMode).toBe('percent');
    expect(asPercent.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '70' },
      { accountId: 'acc-savings', value: '30' },
    ]);

    // No-op when switching to same mode
    expect(switchAccountSplitMode(asPercent, 'percent')).toBe(asPercent);

    // $ -> % with 3-way uneven split preserves 100% total on last line
    const threeWayDollar = {
      ...base,
      amount: '3.00',
      accountSplits: [
        { accountId: 'acc-checking', value: '1.00' },
        { accountId: 'acc-savings', value: '1.00' },
        { accountId: 'acc-cash', value: '1.00' },
      ],
    };
    const threeWayPercent = switchAccountSplitMode(threeWayDollar, 'percent');
    expect(threeWayPercent.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '33.33' },
      { accountId: 'acc-savings', value: '33.33' },
      { accountId: 'acc-cash', value: '33.34' },
    ]);

    // % -> $ with $20.01 at 50% / 50% assigns remainder cent to last line
    const percentUneven = {
      ...base,
      amount: '20.01',
      accountSplitMode: 'percent' as const,
      accountSplits: [
        { accountId: 'acc-checking', value: '50' },
        { accountId: 'acc-savings', value: '50' },
      ],
    };
    const backToDollar = switchAccountSplitMode(percentUneven, 'amount');
    expect(backToDollar.accountSplitMode).toBe('amount');
    expect(backToDollar.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '10.00' },
      { accountId: 'acc-savings', value: '10.01' },
    ]);

    // Partial rows convert numeric entries and leave blank rows blank
    const partialDollar = {
      ...base,
      amount: '100.00',
      accountSplits: [
        { accountId: 'acc-checking', value: '70.00' },
        { accountId: 'acc-savings', value: '' },
      ],
    };
    const partialPercent = switchAccountSplitMode(partialDollar, 'percent');
    expect(partialPercent.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '70' },
      { accountId: 'acc-savings', value: '' },
    ]);
    const partialBackToDollar = switchAccountSplitMode(partialPercent, 'amount');
    expect(partialBackToDollar.accountSplits).toEqual([
      { accountId: 'acc-checking', value: '70.00' },
      { accountId: 'acc-savings', value: '' },
    ]);
  });

  it('leaves row values intact when toggling $ <-> % with an empty or invalid total, and preserves percent mode across expense/income switches', () => {
    const base = toggleAccountSplit(
      createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      ACCOUNTS,
    );

    const emptyTotal = {
      ...base,
      amount: '',
      accountSplits: [
        { accountId: 'acc-checking', value: '60' },
        { accountId: 'acc-savings', value: '' },
      ],
    };
    const toPercent = switchAccountSplitMode(emptyTotal, 'percent');
    expect(toPercent.accountSplitMode).toBe('percent');
    expect(toPercent.accountSplits).toEqual(emptyTotal.accountSplits);

    const invalidTotal = { ...toPercent, amount: 'abc' };
    const backToAmount = switchAccountSplitMode(invalidTotal, 'amount');
    expect(backToAmount.accountSplitMode).toBe('amount');
    expect(backToAmount.accountSplits).toEqual(emptyTotal.accountSplits);

    // Switching expense -> income preserves accountSplitMode
    const switchedToIncome = switchTransactionFormMode(toPercent, 'income', ACCOUNTS);
    expect(switchedToIncome.accountSplitMode).toBe('percent');
    expect(switchedToIncome.isAccountSplit).toBe(true);
  });
});

describe('transactionForm: payee autocomplete and Save & Add Another', () => {
  const CATEGORY_GROUPS: CategoryGroupWithCategories[] = [
    {
      id: 'grp-exp',
      name: 'Living',
      kind: 'expense',
      sortOrder: 0,
      categories: [
        {
          id: 'cat-groceries',
          groupId: 'grp-exp',
          name: 'Groceries',
          icon: null,
          color: null,
          defaultMonthlyLimitCents: 50000,
          rolloverEnabled: false,
          rolloverStartMonth: null,
          isArchived: false,
          sortOrder: 0,
        },
        {
          id: 'cat-dining',
          groupId: 'grp-exp',
          name: 'Dining',
          icon: null,
          color: null,
          defaultMonthlyLimitCents: 20000,
          rolloverEnabled: false,
          rolloverStartMonth: null,
          isArchived: false,
          sortOrder: 1,
        },
      ],
    },
    {
      id: 'grp-inc',
      name: 'Income',
      kind: 'income',
      sortOrder: 1,
      categories: [
        {
          id: 'cat-salary',
          groupId: 'grp-inc',
          name: 'Salary',
          icon: null,
          color: null,
          defaultMonthlyLimitCents: 0,
          rolloverEnabled: false,
          rolloverStartMonth: null,
          isArchived: false,
          sortOrder: 0,
        },
      ],
    },
  ];

  const TRADER_JOES: PayeeSuggestion = {
    payee: 'Trader Joes',
    categoryId: 'cat-groceries',
    categoryName: 'Groceries',
    lastUsedDate: '2026-04-10',
  };

  it('pre-fills category when empty and untouched and matching current mode', () => {
    const initial = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    const { relevantGroups } = filterCategoryGroupsForMode(CATEGORY_GROUPS, initial.mode);

    const next = applyPayeeSuggestion(initial, TRADER_JOES, relevantGroups, false);
    expect(next.payee).toBe('Trader Joes');
    expect(next.categoryId).toBe('cat-groceries');
  });

  it('never overwrites an already-selected category or a category explicitly touched by the Member', () => {
    const initial = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    const { relevantGroups } = filterCategoryGroupsForMode(CATEGORY_GROUPS, initial.mode);

    // Already selected category
    const withCategory = { ...initial, categoryId: 'cat-dining' };
    const keptSelected = applyPayeeSuggestion(withCategory, TRADER_JOES, relevantGroups, true);
    expect(keptSelected.payee).toBe('Trader Joes');
    expect(keptSelected.categoryId).toBe('cat-dining');

    // Also never overwrites even if categoryTouched flag is false when categoryId is non-empty
    const keptEvenUntouchedFlag = applyPayeeSuggestion(
      withCategory,
      TRADER_JOES,
      relevantGroups,
      false,
    );
    expect(keptEvenUntouchedFlag.categoryId).toBe('cat-dining');

    // Explicitly touched and cleared back to uncategorized ("") -> still not overwritten
    const touchedEmpty = applyPayeeSuggestion(initial, TRADER_JOES, relevantGroups, true);
    expect(touchedEmpty.payee).toBe('Trader Joes');
    expect(touchedEmpty.categoryId).toBe('');
  });

  it('does not pre-fill category when in split mode, transfer mode, or when suggested category does not belong to relevantGroups', () => {
    const expenseState = createInitialTransactionFormState({
      initialMode: 'expense',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    const { relevantGroups: expenseGroups } = filterCategoryGroupsForMode(
      CATEGORY_GROUPS,
      'expense',
    );
    const { relevantGroups: incomeGroups } = filterCategoryGroupsForMode(CATEGORY_GROUPS, 'income');

    // Category Split mode: only sets payee
    const splitState = toggleCategorySplit(expenseState);
    const afterSplit = applyPayeeSuggestion(splitState, TRADER_JOES, expenseGroups, false);
    expect(afterSplit.payee).toBe('Trader Joes');
    expect(afterSplit.categoryId).toBe('');

    // Transfer mode: only sets payee
    const transferState = createInitialTransactionFormState({
      initialMode: 'transfer',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    const afterTransfer = applyPayeeSuggestion(transferState, TRADER_JOES, expenseGroups, false);
    expect(afterTransfer.payee).toBe('Trader Joes');
    expect(afterTransfer.categoryId).toBe('');

    // Wrong mode (expense category suggested while in income mode): does not pre-fill
    const incomeState = createInitialTransactionFormState({
      initialMode: 'income',
      accounts: ACCOUNTS,
      today: '2026-04-15',
    });
    const afterWrongKind = applyPayeeSuggestion(incomeState, TRADER_JOES, incomeGroups, false);
    expect(afterWrongKind.payee).toBe('Trader Joes');
    expect(afterWrongKind.categoryId).toBe('');

    // Archived / unknown categoryId: does not pre-fill
    const archivedSuggestion: PayeeSuggestion = {
      payee: 'Old Vendor',
      categoryId: 'cat-archived',
      categoryName: 'Archived',
      lastUsedDate: '2026-01-01',
    };
    const afterArchived = applyPayeeSuggestion(
      expenseState,
      archivedSuggestion,
      expenseGroups,
      false,
    );
    expect(afterArchived.payee).toBe('Old Vendor');
    expect(afterArchived.categoryId).toBe('');
  });

  it('resets form for Save & Add Another while keeping Date, Account(s), and Mode sticky', () => {
    const filledExpense = {
      ...createInitialTransactionFormState({
        initialMode: 'expense',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      date: '2026-04-12',
      accountId: 'acc-savings',
      amount: '42.50',
      payee: 'Trader Joes',
      categoryId: 'cat-groceries',
      notes: 'Weekly groceries',
      isSplit: true,
      splits: [
        { categoryId: 'cat-groceries', amount: '30.00', memo: 'food' },
        { categoryId: 'cat-dining', amount: '12.50', memo: 'lunch' },
      ],
    };

    const nextExpense = resetTransactionFormForAddAnother(filledExpense);
    expect(nextExpense.mode).toBe('expense');
    expect(nextExpense.date).toBe('2026-04-12');
    expect(nextExpense.accountId).toBe('acc-savings');
    expect(nextExpense.amount).toBe('');
    expect(nextExpense.payee).toBe('');
    expect(nextExpense.categoryId).toBe('');
    expect(nextExpense.notes).toBe('');
    expect(nextExpense.isSplit).toBe(false);
    expect(nextExpense.splits).toEqual([
      { categoryId: '', amount: '', memo: '' },
      { categoryId: '', amount: '', memo: '' },
    ]);
    expect(nextExpense.isAccountSplit).toBe(false);

    // Transfer mode keeps fromAccountId, toAccountId, date, and mode sticky
    const filledTransfer = {
      ...createInitialTransactionFormState({
        initialMode: 'transfer',
        accounts: ACCOUNTS,
        today: '2026-04-15',
      }),
      date: '2026-04-11',
      accountId: 'acc-savings',
      toAccountId: 'acc-checking',
      amount: '250.00',
      payee: 'Monthly transfer',
      notes: 'Payoff',
    };
    const nextTransfer = resetTransactionFormForAddAnother(filledTransfer);
    expect(nextTransfer.mode).toBe('transfer');
    expect(nextTransfer.date).toBe('2026-04-11');
    expect(nextTransfer.accountId).toBe('acc-savings');
    expect(nextTransfer.toAccountId).toBe('acc-checking');
    expect(nextTransfer.amount).toBe('');
    expect(nextTransfer.payee).toBe('');
    expect(nextTransfer.notes).toBe('');
  });
});
