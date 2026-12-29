import type {
  TrendsAccountCashflowItem,
  TrendsIncomeByAccountItem,
  TrendsMonthlyPoint,
} from '@budgetapp/shared';

export type TrendsCardView = 'cashflow' | 'income-by-account';

export interface TrendsChartLayout {
  yAxisWidth: number;
  tickFontSize: number;
  xAxisMinTickGap: number;
  maxBarSize: number;
  cartesianMargin: { top: number; right: number; left: number; bottom: number };
  pieInnerRadius: number;
  pieOuterRadius: number;
}

export function getTrendsChartLayout({
  isCompact,
  windowMonths,
}: {
  isCompact: boolean;
  windowMonths: 6 | 12;
}): TrendsChartLayout {
  if (!isCompact) {
    return {
      yAxisWidth: 64,
      tickFontSize: 12,
      xAxisMinTickGap: 12,
      maxBarSize: 28,
      cartesianMargin: { top: 8, right: 8, left: 0, bottom: 0 },
      pieInnerRadius: 62,
      pieOuterRadius: 94,
    };
  }

  return {
    yAxisWidth: 50,
    tickFontSize: 11,
    xAxisMinTickGap: windowMonths === 12 ? 24 : 16,
    maxBarSize: windowMonths === 12 ? 12 : 20,
    cartesianMargin: { top: 8, right: 6, left: -6, bottom: 0 },
    pieInnerRadius: 54,
    pieOuterRadius: 84,
  };
}

export function formatShortMonth(yearMonth: string, locale: string, includeYear = false): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  const date = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    ...(includeYear ? { year: '2-digit' } : {}),
  }).format(date);
}

export function formatCompactAxis(cents: number, currency: string, locale: string): string {
  const value = cents / 100;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    notation: Math.abs(value) >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(value) >= 1000 ? 1 : 0,
  }).format(value);
}

export function parseTrendsViewParam(value: string | null): TrendsCardView {
  return value === 'income-by-account' ? 'income-by-account' : 'cashflow';
}

export function applyTrendsViewParam(
  prev: URLSearchParams,
  view: TrendsCardView,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  if (view === 'income-by-account') {
    next.set('view', 'income-by-account');
  } else {
    next.delete('view');
  }
  return next;
}

export function parseTrendsAccountParam(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function applyTrendsAccountParam(
  prev: URLSearchParams,
  accountId: string | null,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  if (accountId) {
    next.set('account', accountId);
  } else {
    next.delete('account');
  }
  return next;
}

export function resolveSelectedCashflowAccount(
  accounts: readonly TrendsAccountCashflowItem[],
  accountParam: string | null,
): TrendsAccountCashflowItem | null {
  if (!accountParam) return null;
  return accounts.find((acc) => acc.accountId === accountParam) ?? null;
}

export function formatAccountSeriesLabel(accountName: string, isArchived: boolean): string {
  return isArchived ? `${accountName} (Archived)` : accountName;
}

export function buildCashflowChartData(
  series: readonly TrendsMonthlyPoint[],
  locale: string,
  spansMultipleYears: boolean,
): Array<TrendsMonthlyPoint & { label: string }> {
  return series.map((p) => ({
    ...p,
    label: formatShortMonth(p.month, locale, spansMultipleYears),
  }));
}

export interface IncomeByAccountChartRow {
  month: string;
  label: string;
  [accountId: string]: number | string;
}

export function buildIncomeByAccountChartData(
  months: ReadonlyArray<Pick<TrendsMonthlyPoint, 'month'>>,
  incomeByAccount: readonly TrendsIncomeByAccountItem[],
  locale: string,
  spansMultipleYears: boolean,
): IncomeByAccountChartRow[] {
  const monthLookups = incomeByAccount.map((acc) => ({
    accountId: acc.accountId,
    byMonth: new Map(acc.monthlySeries.map((pt) => [pt.month, pt.incomeCents])),
  }));

  return months.map(({ month }) => {
    const row: IncomeByAccountChartRow = {
      month,
      label: formatShortMonth(month, locale, spansMultipleYears),
    };
    for (const entry of monthLookups) {
      row[entry.accountId] = entry.byMonth.get(month) ?? 0;
    }
    return row;
  });
}

interface IncomeByAccountTooltipRow {
  accountId: string;
  label: string;
  color: string;
  incomeCents: number;
}

interface IncomeByAccountTooltipData {
  rows: IncomeByAccountTooltipRow[];
  totalIncomeCents: number;
}

export function buildIncomeByAccountTooltipData(
  accounts: readonly TrendsIncomeByAccountItem[],
  month: string,
): IncomeByAccountTooltipData {
  let totalIncomeCents = 0;
  const rows: IncomeByAccountTooltipRow[] = accounts.map((acc) => {
    const incomeCents = acc.monthlySeries.find((pt) => pt.month === month)?.incomeCents ?? 0;
    totalIncomeCents += incomeCents;
    return {
      accountId: acc.accountId,
      label: formatAccountSeriesLabel(acc.accountName, acc.isArchived),
      color: acc.color,
      incomeCents,
    };
  });
  return { rows, totalIncomeCents };
}

export function toggleHiddenAccountId(
  hiddenAccountIds: ReadonlySet<string>,
  accountId: string,
): Set<string> {
  const next = new Set(hiddenAccountIds);
  if (next.has(accountId)) {
    next.delete(accountId);
  } else {
    next.add(accountId);
  }
  return next;
}

export function pruneHiddenAccountIds(
  hiddenAccountIds: ReadonlySet<string>,
  accounts: ReadonlyArray<Pick<TrendsIncomeByAccountItem, 'accountId'>>,
): Set<string> {
  if (hiddenAccountIds.size === 0) return new Set();
  const presentIds = new Set(accounts.map((acc) => acc.accountId));
  const next = new Set<string>();
  for (const id of hiddenAccountIds) {
    if (presentIds.has(id)) {
      next.add(id);
    }
  }
  return next;
}

export function getVisibleIncomeAccounts(
  accounts: readonly TrendsIncomeByAccountItem[],
  hiddenAccountIds: ReadonlySet<string>,
): TrendsIncomeByAccountItem[] {
  if (hiddenAccountIds.size === 0) return [...accounts];
  return accounts.filter((acc) => !hiddenAccountIds.has(acc.accountId));
}
