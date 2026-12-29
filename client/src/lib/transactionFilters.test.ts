import { describe, expect, it } from 'vitest';
import {
  applyTransactionMonthParam,
  clearTransactionDateRange,
  formatDateRangeChipLabel,
  parseTransactionDateRange,
} from './transactionFilters';

describe('transactionFilters', () => {
  it('parses valid ISO startDate and endDate params and ignores invalid values', () => {
    expect(
      parseTransactionDateRange(new URLSearchParams('startDate=2026-01-01&endDate=2026-06-30')),
    ).toEqual({ startDate: '2026-01-01', endDate: '2026-06-30' });

    expect(
      parseTransactionDateRange(new URLSearchParams('startDate=2026-01&endDate=not-a-date')),
    ).toEqual({ startDate: '', endDate: '' });

    expect(parseTransactionDateRange(new URLSearchParams(''))).toEqual({
      startDate: '',
      endDate: '',
    });
  });

  it('clears startDate and endDate while preserving other filters', () => {
    const prev = new URLSearchParams('startDate=2026-01-01&endDate=2026-06-30&categoryId=cat-1');
    const next = clearTransactionDateRange(prev);
    expect(next.get('startDate')).toBeNull();
    expect(next.get('endDate')).toBeNull();
    expect(next.get('categoryId')).toBe('cat-1');
  });

  it('clears startDate and endDate when a single month filter is applied', () => {
    const prev = new URLSearchParams('startDate=2026-01-01&endDate=2026-06-30&categoryId=cat-1');
    const next = applyTransactionMonthParam(prev, '2026-05');
    expect(next.get('month')).toBe('2026-05');
    expect(next.get('startDate')).toBeNull();
    expect(next.get('endDate')).toBeNull();
    expect(next.get('categoryId')).toBe('cat-1');

    const cleared = applyTransactionMonthParam(next, null);
    expect(cleared.get('month')).toBeNull();
  });

  it('formats a readable date-range chip label', () => {
    expect(formatDateRangeChipLabel('2026-01-01', '2026-06-30', 'en-US')).toBe(
      'Jan 1, 2026 – Jun 30, 2026',
    );
    expect(formatDateRangeChipLabel('2026-01-01', '', 'en-US')).toBe('From Jan 1, 2026');
    expect(formatDateRangeChipLabel('', '2026-06-30', 'en-US')).toBe('Through Jun 30, 2026');
    expect(formatDateRangeChipLabel('', '', 'en-US')).toBe('');
  });
});
