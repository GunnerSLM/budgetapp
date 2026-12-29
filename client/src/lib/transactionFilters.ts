import { isoDateSchema } from '@budgetapp/shared';

function parseIsoDateParam(value: string | null): string {
  if (!value) return '';
  return isoDateSchema.safeParse(value).success ? value : '';
}

export function parseTransactionDateRange(searchParams: URLSearchParams): {
  startDate: string;
  endDate: string;
} {
  return {
    startDate: parseIsoDateParam(searchParams.get('startDate')),
    endDate: parseIsoDateParam(searchParams.get('endDate')),
  };
}

export function clearTransactionDateRange(prev: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(prev);
  next.delete('startDate');
  next.delete('endDate');
  return next;
}

export function applyTransactionMonthParam(
  prev: URLSearchParams,
  month: string | null,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  if (month) {
    next.set('month', month);
    next.delete('startDate');
    next.delete('endDate');
  } else {
    next.delete('month');
  }
  return next;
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
