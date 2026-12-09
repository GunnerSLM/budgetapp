export function formatCents(
  cents: number,
  currencyCode = 'USD',
  locale = 'en-US',
  options?: { showSign?: boolean },
): string {
  const value = cents / 100;
  let formatted: string;
  try {
    formatted = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Math.abs(value));
  } catch {
    formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Math.abs(value));
  }

  if (cents < 0) return `-${formatted}`;
  if (options?.showSign && cents > 0) return `+${formatted}`;
  return formatted;
}

/**
 * Parses a decimal currency string (e.g. "45.99", "$1,200.50", "+100.00", "(45.99)", "€45,50")
 * into integer cents. Returns null if the input is not a valid finite number.
 */
export function parseCurrencyToCents(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;

  let isNegative = false;

  // Accounting parentheses: ($45.99) or (45.99)
  if (s.startsWith('(') && s.endsWith(')')) {
    isNegative = true;
    s = s.slice(1, -1).trim();
  }

  // Strip common currency symbols and whitespace
  s = s.replace(/[$€£¥₹\s]/g, '');
  if (!s) return null;

  // Leading sign (+ or -)
  if (s.startsWith('-')) {
    isNegative = !isNegative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  // Strip currency symbols again in case sign preceded symbol (e.g. -$45.99)
  s = s.replace(/[$€£¥₹]/g, '');
  if (!s) return null;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal separator
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      // European format: 1.234,56
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US/UK format: 1,234.56
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Single comma followed by 1 or 2 digits -> European decimal (e.g. 45,50 or 45,5)
    if (/^\d*,\d{1,2}$/.test(s)) {
      s = s.replace(',', '.');
    } else if (/^\d{1,3}(,\d{3})+$/.test(s)) {
      // Thousands grouping: 1,200 or 1,200,000
      s = s.replace(/,/g, '');
    } else {
      return null;
    }
  }

  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) {
    return null;
  }

  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  if (cents === 0) return 0;
  return isNegative ? -cents : cents;
}

export function centsToInputString(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function todayIsoDate(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function currentYearMonth(): string {
  return todayIsoDate().slice(0, 7);
}

export function addMonths(yearMonth: string, delta: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  const ny = d.getFullYear();
  const nm = String(d.getMonth() + 1).padStart(2, '0');
  return `${ny}-${nm}`;
}

export function listMonthsInclusive(startYm: string, endYm: string): string[] {
  if (startYm > endYm) return [];
  const result: string[] = [];
  let cur = startYm;
  // Safety cap of 240 months (20 years)
  let guard = 0;
  while (cur <= endYm && guard < 240) {
    result.push(cur);
    cur = addMonths(cur, 1);
    guard++;
  }
  return result;
}

export function formatYearMonth(yearMonth: string, locale = 'en-US'): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  const date = new Date(y, m - 1, 1);
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
    }).format(date);
  }
}

export function formatDisplayDate(isoDate: string, locale = 'en-US'): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const date = new Date(y, m - 1, d);
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  }
}
