import {
  centsToInputString,
  isoDateSchema,
  isValidYearMonth,
  type TransactionDetail,
} from '@budgetapp/shared';

export interface TransactionFilterFields {
  month?: string;
  startDate?: string;
  endDate?: string;
  accountId?: string;
  categoryId?: string;
  search?: string;
  uncategorizedOnly?: boolean;
  transfersOnly?: boolean;
}

interface TransactionLedgerFilters extends Required<TransactionFilterFields> {
  hasActiveFilters: boolean;
}

type TransactionFilterPatch = {
  [K in keyof TransactionFilterFields]?: TransactionFilterFields[K] extends string | undefined
    ? string | null
    : TransactionFilterFields[K];
};

const TRANSACTION_FILTER_KEYS = [
  'month',
  'startDate',
  'endDate',
  'accountId',
  'categoryId',
  'search',
  'uncategorized',
  'transfers',
] as const;

function setOrDeleteTrimmed(params: URLSearchParams, key: string, value: string | null) {
  const trimmed = value?.trim() ?? '';
  if (trimmed) params.set(key, trimmed);
  else params.delete(key);
}

function parseIsoDateParam(value: string | null): string {
  if (!value) return '';
  return isoDateSchema.safeParse(value).success ? value : '';
}

function parseMonthParam(value: string | null): string {
  if (!value) return '';
  return isValidYearMonth(value) ? value : '';
}

export function parseTransactionFilters(searchParams: URLSearchParams): TransactionLedgerFilters {
  const month = parseMonthParam(searchParams.get('month'));
  const startDate = month ? '' : parseIsoDateParam(searchParams.get('startDate'));
  const endDate = month ? '' : parseIsoDateParam(searchParams.get('endDate'));
  const accountId = (searchParams.get('accountId') ?? '').trim();
  const categoryId = (searchParams.get('categoryId') ?? '').trim();
  const uncategorizedOnly = searchParams.get('uncategorized') === '1';
  const transfersOnly = searchParams.get('transfers') === '1';
  const search = (searchParams.get('search') ?? '').trim();

  return {
    month,
    startDate,
    endDate,
    accountId,
    categoryId,
    uncategorizedOnly,
    transfersOnly,
    search,
    hasActiveFilters: Boolean(
      month ||
        startDate ||
        endDate ||
        accountId ||
        categoryId ||
        search ||
        uncategorizedOnly ||
        transfersOnly,
    ),
  };
}

export function updateTransactionFilterParams(
  prev: URLSearchParams,
  patch: TransactionFilterPatch,
): URLSearchParams {
  const next = new URLSearchParams(prev);

  const settingMonth = patch.month !== undefined && Boolean(patch.month?.trim());
  const settingDateRange =
    (patch.startDate !== undefined && Boolean(patch.startDate?.trim())) ||
    (patch.endDate !== undefined && Boolean(patch.endDate?.trim()));

  if (patch.month !== undefined) {
    setOrDeleteTrimmed(next, 'month', patch.month);
    if (settingMonth) {
      next.delete('startDate');
      next.delete('endDate');
    }
  }

  if (patch.startDate !== undefined) {
    if (!settingMonth) setOrDeleteTrimmed(next, 'startDate', patch.startDate);
  }
  if (patch.endDate !== undefined) {
    if (!settingMonth) setOrDeleteTrimmed(next, 'endDate', patch.endDate);
  }
  if (settingDateRange && !settingMonth) {
    next.delete('month');
  }

  if (patch.accountId !== undefined) {
    setOrDeleteTrimmed(next, 'accountId', patch.accountId);
  }
  if (patch.categoryId !== undefined) {
    setOrDeleteTrimmed(next, 'categoryId', patch.categoryId);
  }
  if (patch.search !== undefined) {
    setOrDeleteTrimmed(next, 'search', patch.search);
  }

  if (patch.uncategorizedOnly !== undefined) {
    if (patch.uncategorizedOnly) {
      next.set('uncategorized', '1');
      next.delete('transfers');
    } else {
      next.delete('uncategorized');
    }
  }

  if (patch.transfersOnly !== undefined) {
    if (patch.transfersOnly) {
      next.set('transfers', '1');
      next.delete('uncategorized');
    } else {
      next.delete('transfers');
    }
  }

  return next;
}

interface TransactionsHrefOptions extends Omit<TransactionFilterFields, 'accountId' | 'categoryId'> {
  startMonth?: string;
  endMonth?: string;
  accountId?: string | null;
  categoryId?: string | null;
}

function monthEndIsoDate(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return `${yearMonth}-28`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export function buildTransactionsHref(options: TransactionsHrefOptions): string {
  const params = new URLSearchParams();

  if (options.month) {
    params.set('month', options.month);
  } else if (options.startDate || options.endDate) {
    if (options.startDate) params.set('startDate', options.startDate);
    if (options.endDate) params.set('endDate', options.endDate);
  } else if (options.startMonth && options.endMonth) {
    params.set('startDate', `${options.startMonth}-01`);
    params.set('endDate', monthEndIsoDate(options.endMonth));
  }

  const accountId = options.accountId?.trim();
  if (accountId) {
    params.set('accountId', accountId);
  }

  if (options.categoryId === null || options.uncategorizedOnly) {
    params.set('uncategorized', '1');
  } else if (options.categoryId) {
    params.set('categoryId', options.categoryId);
  } else if (options.transfersOnly) {
    params.set('transfers', '1');
  }

  const search = options.search?.trim();
  if (search) {
    params.set('search', search);
  }

  const qs = params.toString();
  return qs ? `/transactions?${qs}` : '/transactions';
}

export function clearTransactionFilters(prev?: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const key of TRANSACTION_FILTER_KEYS) {
    next.delete(key);
  }
  return next;
}

export function groupTransactionsByDate<T extends { date: string }>(
  transactions: readonly T[],
): Array<{ date: string; items: T[] }> {
  const map = new Map<string, T[]>();
  for (const tx of transactions) {
    const list = map.get(tx.date);
    if (list) list.push(tx);
    else map.set(tx.date, [tx]);
  }
  return Array.from(map.entries()).map(([date, items]) => ({ date, items }));
}

const CSV_HEADER = ['Date', 'Account', 'Payee', 'Category', 'Amount', 'Type', 'Notes'] as const;

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function serializeTransactionsCsv(rows: readonly TransactionDetail[]): string {
  const lines = [
    CSV_HEADER.join(','),
    ...rows.map((tx) => {
      const category = tx.isTransfer
        ? `Transfer${tx.transferPeerAccountName ? ` (${tx.transferPeerAccountName})` : ''}`
        : tx.splits.length >= 2
          ? tx.splits
              .map((s) => `${s.categoryName ?? 'Split'}: ${centsToInputString(s.amountCents)}`)
              .join('; ')
          : tx.categoryName ?? 'Uncategorized';
      const type = tx.isTransfer ? 'Transfer' : tx.amountCents > 0 ? 'Income' : 'Expense';
      return [
        tx.date,
        tx.accountName ?? '',
        tx.payee,
        category,
        centsToInputString(tx.amountCents),
        type,
        tx.notes ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    }),
  ];
  return lines.join('\r\n');
}

function formatShortIsoDate(isoDate: string, locale: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(y, m - 1, d));
}

export function formatDateRangeChipLabel(
  startDate: string,
  endDate: string,
  locale: string,
): string {
  if (startDate && endDate) {
    return `${formatShortIsoDate(startDate, locale)} – ${formatShortIsoDate(endDate, locale)}`;
  }
  if (startDate) {
    return `From ${formatShortIsoDate(startDate, locale)}`;
  }
  if (endDate) {
    return `Through ${formatShortIsoDate(endDate, locale)}`;
  }
  return '';
}

export function countActiveSecondaryFilters(filters: TransactionFilterFields): number {
  let count = 0;
  if (filters.accountId?.trim()) count += 1;
  if (filters.categoryId?.trim()) count += 1;
  if (filters.month?.trim() || filters.startDate?.trim() || filters.endDate?.trim()) count += 1;
  if (filters.uncategorizedOnly) count += 1;
  if (filters.transfersOnly) count += 1;
  return count;
}

export function formatSecondaryFilterToggleLabel(activeCount: number): string {
  return activeCount > 0 ? `Filters (${activeCount})` : 'Filters';
}
