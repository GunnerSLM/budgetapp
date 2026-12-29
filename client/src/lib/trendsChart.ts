import type { TrendsAccountCashflowItem, TrendsMonthlyPoint } from '@budgetapp/shared';

interface TrendsChartLayout {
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
