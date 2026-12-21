import {
  centsToInputString,
  parseCurrencyToCents,
  todayIsoDate,
  type CategoryGroupWithCategories,
  type CreateTransactionInput,
  type TransactionDetail,
  type UpdateTransactionInput,
} from '@budgetapp/shared';

export type TransactionFormMode = 'expense' | 'income' | 'transfer';

export interface SplitRow {
  categoryId: string;
  amount: string;
  memo: string;
}

export interface TransactionFormState {
  mode: TransactionFormMode;
  date: string;
  accountId: string;
  toAccountId: string;
  payee: string;
  amount: string;
  categoryId: string;
  notes: string;
  isSplit: boolean;
  splits: SplitRow[];
  transferSign: 1 | -1;
}

export type PayloadResult<T> = { ok: true; payload: T } | { ok: false; error: string };

function createEmptySplits(firstCategoryId = ''): SplitRow[] {
  return [
    { categoryId: firstCategoryId, amount: '', memo: '' },
    { categoryId: '', amount: '', memo: '' },
  ];
}

export function createInitialTransactionFormState({
  initialMode = 'expense',
  accounts,
  today = todayIsoDate(),
}: {
  initialMode?: TransactionFormMode;
  accounts: ReadonlyArray<{ id: string }>;
  today?: string;
}): TransactionFormState {
  const accountId = accounts[0]?.id ?? '';
  const toAccountId = accounts.find((a) => a.id !== accountId)?.id ?? '';
  return {
    mode: initialMode,
    date: today,
    accountId,
    toAccountId,
    payee: '',
    amount: '',
    categoryId: '',
    notes: '',
    isSplit: false,
    splits: createEmptySplits(),
    transferSign: -1,
  };
}

export function createEditTransactionFormState(
  transaction: TransactionDetail,
): TransactionFormState {
  const isNegative = transaction.amountCents < 0;
  const hasSplits = transaction.splits.length >= 2;
  return {
    mode: transaction.isTransfer ? 'transfer' : isNegative ? 'expense' : 'income',
    date: transaction.date,
    accountId: transaction.accountId,
    toAccountId: transaction.transferPeerAccountId ?? '',
    payee: transaction.payee,
    amount: centsToInputString(Math.abs(transaction.amountCents)),
    categoryId: transaction.categoryId ?? '',
    notes: transaction.notes ?? '',
    isSplit: hasSplits,
    splits: hasSplits
      ? transaction.splits.map((s) => ({
          categoryId: s.categoryId,
          amount: centsToInputString(Math.abs(s.amountCents)),
          memo: s.memo ?? '',
        }))
      : createEmptySplits(transaction.categoryId ?? ''),
    transferSign: isNegative ? -1 : 1,
  };
}

export function backfillTransactionFormAccounts(
  state: TransactionFormState,
  accounts: ReadonlyArray<{ id: string }>,
): TransactionFormState {
  if (accounts.length === 0) return state;
  const nextAccountId = state.accountId || accounts[0]?.id || '';
  const nextToAccountId =
    state.toAccountId || accounts.find((a) => a.id !== nextAccountId)?.id || '';
  if (nextAccountId === state.accountId && nextToAccountId === state.toAccountId) {
    return state;
  }
  return {
    ...state,
    accountId: nextAccountId,
    toAccountId: nextToAccountId,
  };
}

export function switchTransactionFormMode(
  state: TransactionFormState,
  nextMode: TransactionFormMode,
  accounts: ReadonlyArray<{ id: string }>,
): TransactionFormState {
  if (state.mode === nextMode) return state;
  const nextSplits = state.splits.map((row) => ({ ...row, categoryId: '' }));
  if (nextMode === 'transfer') {
    const nextToAccountId =
      !state.toAccountId || state.toAccountId === state.accountId
        ? accounts.find((a) => a.id !== state.accountId)?.id ?? ''
        : state.toAccountId;
    return {
      ...state,
      mode: nextMode,
      categoryId: '',
      isSplit: false,
      splits: nextSplits,
      toAccountId: nextToAccountId,
    };
  }
  return {
    ...state,
    mode: nextMode,
    categoryId: '',
    splits: nextSplits,
  };
}

export function changeTransferFromAccount(
  state: TransactionFormState,
  nextFromAccountId: string,
  accounts: ReadonlyArray<{ id: string }>,
): TransactionFormState {
  const nextToAccountId =
    nextFromAccountId === state.toAccountId
      ? accounts.find((a) => a.id !== nextFromAccountId)?.id ?? ''
      : state.toAccountId;
  return {
    ...state,
    accountId: nextFromAccountId,
    toAccountId: nextToAccountId,
  };
}

export function filterCategoryGroupsForMode(
  categoryGroups: ReadonlyArray<CategoryGroupWithCategories>,
  mode: TransactionFormMode,
): {
  groupsForMode: CategoryGroupWithCategories[];
  relevantGroups: CategoryGroupWithCategories[];
} {
  const kind = mode === 'income' ? 'income' : 'expense';
  const groupsForMode = categoryGroups.filter((g) => g.kind === kind);
  const relevantGroups = groupsForMode.filter((g) => g.categories.length > 0);
  return { groupsForMode, relevantGroups };
}

export function validateAndBuildSplits(
  splits: SplitRow[],
  totalAbsCents: number,
  sign: 1 | -1,
):
  | { ok: true; splits: { categoryId: string; amountCents: number; memo: string | null }[] }
  | { ok: false; error: string } {
  if (splits.length < 2) {
    return { ok: false, error: 'A split transaction needs at least 2 split lines.' };
  }

  let absSum = 0;
  const built: { categoryId: string; amountCents: number; memo: string | null }[] = [];

  for (let i = 0; i < splits.length; i++) {
    const row = splits[i];
    if (!row.categoryId) {
      return { ok: false, error: `Split line ${i + 1} needs a category.` };
    }
    const parsed = parseCurrencyToCents(row.amount);
    if (parsed === null || parsed <= 0) {
      return {
        ok: false,
        error: `Split line ${i + 1} must be a positive amount greater than zero.`,
      };
    }
    absSum += parsed;
    built.push({
      categoryId: row.categoryId,
      amountCents: parsed * sign,
      memo: row.memo.trim() || null,
    });
  }

  if (absSum !== totalAbsCents) {
    return {
      ok: false,
      error: 'Split amounts must add up to the total transaction amount.',
    };
  }

  return { ok: true, splits: built };
}

export function buildCreateTransactionPayload(
  state: TransactionFormState,
): PayloadResult<CreateTransactionInput> {
  const parsedAbs = parseCurrencyToCents(state.amount);
  if (parsedAbs === null || parsedAbs <= 0) {
    return { ok: false, error: 'Please enter a positive amount.' };
  }

  if (state.mode === 'transfer') {
    if (!state.accountId || !state.toAccountId) {
      return { ok: false, error: 'Select both source and destination accounts.' };
    }
    if (state.accountId === state.toAccountId) {
      return { ok: false, error: 'Source and destination accounts must be different.' };
    }
    return {
      ok: true,
      payload: {
        kind: 'transfer',
        fromAccountId: state.accountId,
        toAccountId: state.toAccountId,
        date: state.date,
        amountCents: parsedAbs,
        payee: state.payee.trim() || undefined,
        notes: state.notes.trim() || null,
      },
    };
  }

  const sign: 1 | -1 = state.mode === 'expense' ? -1 : 1;
  const signedTotal = parsedAbs * sign;

  if (state.isSplit) {
    const splitValidation = validateAndBuildSplits(state.splits, parsedAbs, sign);
    if (!splitValidation.ok) {
      return splitValidation;
    }
    return {
      ok: true,
      payload: {
        kind: 'standard',
        accountId: state.accountId,
        date: state.date,
        payee: state.payee.trim(),
        notes: state.notes.trim() || null,
        amountCents: signedTotal,
        categoryId: null,
        splits: splitValidation.splits,
      },
    };
  }

  return {
    ok: true,
    payload: {
      kind: 'standard',
      accountId: state.accountId,
      date: state.date,
      payee: state.payee.trim(),
      notes: state.notes.trim() || null,
      amountCents: signedTotal,
      categoryId: state.categoryId || null,
    },
  };
}

export function buildUpdateTransactionPayload(
  state: TransactionFormState,
  isTransfer: boolean,
): PayloadResult<UpdateTransactionInput> {
  const parsedAbs = parseCurrencyToCents(state.amount);
  if (parsedAbs === null || parsedAbs <= 0) {
    return { ok: false, error: 'Please enter a positive amount.' };
  }

  if (isTransfer) {
    return {
      ok: true,
      payload: {
        date: state.date,
        payee: state.payee.trim(),
        notes: state.notes.trim() || null,
        amountCents: parsedAbs * state.transferSign,
      },
    };
  }

  const sign: 1 | -1 = state.mode === 'expense' ? -1 : 1;
  const signedAmount = parsedAbs * sign;

  if (state.isSplit) {
    const splitValidation = validateAndBuildSplits(state.splits, parsedAbs, sign);
    if (!splitValidation.ok) {
      return splitValidation;
    }
    return {
      ok: true,
      payload: {
        accountId: state.accountId,
        date: state.date,
        payee: state.payee.trim(),
        notes: state.notes.trim() || null,
        amountCents: signedAmount,
        categoryId: null,
        splits: splitValidation.splits,
      },
    };
  }

  return {
    ok: true,
    payload: {
      accountId: state.accountId,
      date: state.date,
      payee: state.payee.trim(),
      notes: state.notes.trim() || null,
      amountCents: signedAmount,
      categoryId: state.categoryId || null,
      splits: [],
    },
  };
}
