import {
  centsToInputString,
  parseCurrencyToCents,
  todayIsoDate,
  type CategoryGroupWithCategories,
  type CreateTransactionInput,
  type PayeeSuggestion,
  type TransactionDetail,
  type UpdateTransactionInput,
} from '@budgetapp/shared';

export type TransactionFormMode = 'expense' | 'income' | 'transfer';

export type AccountSplitMode = 'amount' | 'percent';

export const PERCENT_TOLERANCE = 1e-6;

export interface SplitRow {
  categoryId: string;
  amount: string;
  memo: string;
}

export interface AccountSplitRow {
  accountId: string;
  value: string;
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
  isAccountSplit: boolean;
  accountSplitMode: AccountSplitMode;
  accountSplits: AccountSplitRow[];
  transferSign: 1 | -1;
}

export type PayloadResult<T> = { ok: true; payload: T } | { ok: false; error: string };

function createEmptySplits(firstCategoryId = ''): SplitRow[] {
  return [
    { categoryId: firstCategoryId, amount: '', memo: '' },
    { categoryId: '', amount: '', memo: '' },
  ];
}

function createEmptyAccountSplits(firstAccountId = '', secondAccountId = ''): AccountSplitRow[] {
  return [
    { accountId: firstAccountId, value: '' },
    { accountId: secondAccountId, value: '' },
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
    isAccountSplit: false,
    accountSplitMode: 'amount',
    accountSplits: createEmptyAccountSplits(accountId, toAccountId),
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
    isAccountSplit: false,
    accountSplitMode: 'amount',
    accountSplits: createEmptyAccountSplits(transaction.accountId, ''),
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
  const needsAccountSplitBackfill =
    state.accountSplits.length === 2 &&
    state.accountSplits[0].accountId === '' &&
    state.accountSplits[1].accountId === '';
  if (
    nextAccountId === state.accountId &&
    nextToAccountId === state.toAccountId &&
    !needsAccountSplitBackfill
  ) {
    return state;
  }
  return {
    ...state,
    accountId: nextAccountId,
    toAccountId: nextToAccountId,
    ...(needsAccountSplitBackfill
      ? { accountSplits: createEmptyAccountSplits(nextAccountId, nextToAccountId) }
      : {}),
  };
}

export function toggleAccountSplit(
  state: TransactionFormState,
  accounts: ReadonlyArray<{ id: string }>,
): TransactionFormState {
  if (state.isAccountSplit) {
    return { ...state, isAccountSplit: false };
  }
  if (state.mode === 'transfer' || accounts.length < 2) {
    return state;
  }
  const hasPopulatedRows =
    state.accountSplits.length >= 2 && state.accountSplits.some((row) => row.accountId !== '');
  const firstId = state.accountId || accounts[0]?.id || '';
  const secondId = accounts.find((a) => a.id !== firstId)?.id ?? '';
  return {
    ...state,
    isAccountSplit: true,
    isSplit: false,
    accountSplits: hasPopulatedRows
      ? state.accountSplits
      : createEmptyAccountSplits(firstId, secondId),
  };
}

export function formatPercentInput(pct: number): string {
  const rounded = Math.round(pct * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}

export function switchAccountSplitMode(
  state: TransactionFormState,
  nextMode: AccountSplitMode,
): TransactionFormState {
  if (state.accountSplitMode === nextMode) return state;

  const totalAbsCents = parseCurrencyToCents(state.amount);
  if (totalAbsCents === null || totalAbsCents <= 0) {
    return { ...state, accountSplitMode: nextMode };
  }

  if (nextMode === 'percent') {
    const parsedRows = state.accountSplits.map((row) => parseCurrencyToCents(row.value));
    const allPositive = parsedRows.every((c): c is number => c !== null && c > 0);
    const totalMatches =
      allPositive &&
      parsedRows.length >= 2 &&
      parsedRows.reduce((acc, c) => acc + c, 0) === totalAbsCents;

    let priorPctSum = 0;
    const nextRows = state.accountSplits.map((row, idx) => {
      const cents = parsedRows[idx];
      if (cents === null) return row;
      if (totalMatches) {
        if (idx < state.accountSplits.length - 1) {
          const pct = Math.round(((cents / totalAbsCents) * 100) * 100) / 100;
          priorPctSum += pct;
          return { ...row, value: formatPercentInput(pct) };
        }
        return { ...row, value: formatPercentInput(100 - priorPctSum) };
      }
      return { ...row, value: formatPercentInput((cents / totalAbsCents) * 100) };
    });

    return {
      ...state,
      accountSplitMode: 'percent',
      accountSplits: nextRows,
    };
  }

  const computedCents = computeAccountSplitCents(state.accountSplits, totalAbsCents);
  const nextRows = state.accountSplits.map((row, idx) => {
    const cents = computedCents[idx];
    if (cents !== null) {
      return { ...row, value: centsToInputString(cents) };
    }
    const pct = parsePercentage(row.value);
    if (pct !== null && pct < 0) {
      const signedCents = -roundHalfDown((totalAbsCents * Math.abs(pct)) / 100);
      return { ...row, value: centsToInputString(signedCents) };
    }
    return row;
  });

  return {
    ...state,
    accountSplitMode: 'amount',
    accountSplits: nextRows,
  };
}

export function toggleCategorySplit(state: TransactionFormState): TransactionFormState {
  if (state.isSplit) {
    return { ...state, isSplit: false };
  }
  if (state.mode === 'transfer') {
    return state;
  }
  return {
    ...state,
    isSplit: true,
    isAccountSplit: false,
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
      isAccountSplit: false,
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

export function applyPayeeSuggestion(
  state: TransactionFormState,
  suggestion: PayeeSuggestion,
  relevantGroups: ReadonlyArray<CategoryGroupWithCategories>,
  categoryTouched: boolean,
): TransactionFormState {
  const canPrefillCategory =
    state.mode !== 'transfer' &&
    !state.isSplit &&
    !categoryTouched &&
    state.categoryId === '' &&
    suggestion.categoryId !== null &&
    relevantGroups.some((g) => g.categories.some((c) => c.id === suggestion.categoryId));

  return {
    ...state,
    payee: suggestion.payee,
    categoryId: canPrefillCategory && suggestion.categoryId ? suggestion.categoryId : state.categoryId,
  };
}

export function resetTransactionFormForAddAnother(
  state: TransactionFormState,
): TransactionFormState {
  return {
    ...state,
    amount: '',
    payee: '',
    categoryId: '',
    notes: '',
    isSplit: false,
    splits: createEmptySplits(),
    isAccountSplit: false,
    accountSplitMode: 'amount',
    accountSplits: createEmptyAccountSplits(state.accountId, state.toAccountId),
  };
}

export function parsePercentage(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  if (s.endsWith('%')) {
    s = s.slice(0, -1).trim();
  }
  if (!s) return null;
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) {
    return null;
  }
  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  return num === 0 ? 0 : num;
}

function roundHalfDown(value: number): number {
  return Math.floor(value + 0.5 - 1e-9);
}

export function computeAccountSplitCents(
  rows: ReadonlyArray<AccountSplitRow>,
  totalAbsCents: number,
): (number | null)[] {
  if (totalAbsCents <= 0 || rows.length === 0) {
    return rows.map(() => null);
  }

  const parsed = rows.map((row) => parsePercentage(row.value));
  const allValidPositive = parsed.every((p): p is number => p !== null && p > 0);
  const pctSum = parsed.reduce<number>((acc, p) => acc + (p !== null && p > 0 ? p : 0), 0);
  const sumsTo100 = allValidPositive && Math.abs(pctSum - 100) <= PERCENT_TOLERANCE;

  if (sumsTo100) {
    const result: number[] = [];
    let priorSum = 0;
    for (let i = 0; i < parsed.length - 1; i++) {
      const cents = roundHalfDown((totalAbsCents * (parsed[i] as number)) / 100);
      result.push(cents);
      priorSum += cents;
    }
    result.push(totalAbsCents - priorSum);
    return result;
  }

  return parsed.map((p) => {
    if (p === null || p < 0) return null;
    return roundHalfDown((totalAbsCents * p) / 100);
  });
}

export function validateAndBuildAccountSplits(
  rows: AccountSplitRow[],
  totalAbsCents: number,
  sign: 1 | -1,
  mode: AccountSplitMode = 'amount',
):
  | { ok: true; allocations: { accountId: string; amountCents: number }[] }
  | { ok: false; error: string } {
  if (rows.length < 2) {
    return { ok: false, error: 'An Account Split needs at least 2 account lines.' };
  }

  const seenAccounts = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.accountId) {
      return { ok: false, error: `Account Split line ${i + 1} needs an account.` };
    }
    if (seenAccounts.has(row.accountId)) {
      return { ok: false, error: 'Each Account Split line must use a different account.' };
    }
    seenAccounts.add(row.accountId);
  }

  if (mode === 'percent') {
    let pctSum = 0;
    for (let i = 0; i < rows.length; i++) {
      const pct = parsePercentage(rows[i].value);
      if (pct === null || pct <= 0) {
        return {
          ok: false,
          error: `Account Split line ${i + 1} must be a positive percentage greater than zero.`,
        };
      }
      pctSum += pct;
    }

    if (Math.abs(pctSum - 100) > PERCENT_TOLERANCE) {
      return {
        ok: false,
        error: 'Account Split percentages must add up to 100%.',
      };
    }

    const computedCents = computeAccountSplitCents(rows, totalAbsCents);
    const allocations: { accountId: string; amountCents: number }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const cents = computedCents[i];
      if (cents === null || cents <= 0) {
        return {
          ok: false,
          error: `Account Split line ${i + 1} computes to zero cents; adjust percentages or total amount.`,
        };
      }
      allocations.push({
        accountId: rows[i].accountId,
        amountCents: cents * sign,
      });
    }

    return { ok: true, allocations };
  }

  let absSum = 0;
  const allocations: { accountId: string; amountCents: number }[] = [];

  for (let i = 0; i < rows.length; i++) {
    const parsed = parseCurrencyToCents(rows[i].value);
    if (parsed === null || parsed <= 0) {
      return {
        ok: false,
        error: `Account Split line ${i + 1} must be a positive amount greater than zero.`,
      };
    }
    absSum += parsed;
    allocations.push({
      accountId: rows[i].accountId,
      amountCents: parsed * sign,
    });
  }

  if (absSum !== totalAbsCents) {
    return {
      ok: false,
      error: 'Account Split amounts must add up to the total transaction amount.',
    };
  }

  return { ok: true, allocations };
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

function parsePositiveAmount(
  amount: string,
): { ok: true; cents: number } | { ok: false; error: string } {
  const parsedAbs = parseCurrencyToCents(amount);
  if (parsedAbs === null || parsedAbs <= 0) {
    return { ok: false, error: 'Please enter a positive amount.' };
  }
  return { ok: true, cents: parsedAbs };
}

interface StandardTransactionFields {
  accountId: string;
  date: string;
  payee: string;
  notes: string | null;
  amountCents: number;
  categoryId: string | null;
  splits?: { categoryId: string; amountCents: number; memo: string | null }[];
}

function buildStandardTransactionFields(
  state: TransactionFormState,
  parsedAbs: number,
  options: { emptySplitsWhenUnsplit: boolean },
): PayloadResult<StandardTransactionFields> {
  const sign: 1 | -1 = state.mode === 'expense' ? -1 : 1;
  const base = {
    accountId: state.accountId,
    date: state.date,
    payee: state.payee.trim(),
    notes: state.notes.trim() || null,
    amountCents: parsedAbs * sign,
  };

  if (state.isSplit) {
    const splitValidation = validateAndBuildSplits(state.splits, parsedAbs, sign);
    if (!splitValidation.ok) {
      return splitValidation;
    }
    return {
      ok: true,
      payload: {
        ...base,
        categoryId: null,
        splits: splitValidation.splits,
      },
    };
  }

  return {
    ok: true,
    payload: {
      ...base,
      categoryId: state.categoryId || null,
      ...(options.emptySplitsWhenUnsplit ? { splits: [] } : {}),
    },
  };
}

export function buildCreateTransactionPayload(
  state: TransactionFormState,
): PayloadResult<CreateTransactionInput> {
  const parsed = parsePositiveAmount(state.amount);
  if (!parsed.ok) return parsed;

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
        amountCents: parsed.cents,
        payee: state.payee.trim() || undefined,
        notes: state.notes.trim() || null,
      },
    };
  }

  if (state.isAccountSplit) {
    const sign: 1 | -1 = state.mode === 'expense' ? -1 : 1;
    const validation = validateAndBuildAccountSplits(
      state.accountSplits,
      parsed.cents,
      sign,
      state.accountSplitMode,
    );
    if (!validation.ok) return validation;
    return {
      ok: true,
      payload: {
        kind: 'account_split',
        date: state.date,
        payee: state.payee.trim(),
        notes: state.notes.trim() || null,
        amountCents: parsed.cents * sign,
        categoryId: state.categoryId || null,
        allocations: validation.allocations,
      },
    };
  }

  const standard = buildStandardTransactionFields(state, parsed.cents, {
    emptySplitsWhenUnsplit: false,
  });
  if (!standard.ok) return standard;

  return {
    ok: true,
    payload: {
      kind: 'standard',
      ...standard.payload,
    },
  };
}

export function buildUpdateTransactionPayload(
  state: TransactionFormState,
): PayloadResult<UpdateTransactionInput> {
  const parsed = parsePositiveAmount(state.amount);
  if (!parsed.ok) return parsed;

  if (state.mode === 'transfer') {
    return {
      ok: true,
      payload: {
        date: state.date,
        payee: state.payee.trim(),
        notes: state.notes.trim() || null,
        amountCents: parsed.cents * state.transferSign,
      },
    };
  }

  return buildStandardTransactionFields(state, parsed.cents, {
    emptySplitsWhenUnsplit: true,
  });
}
