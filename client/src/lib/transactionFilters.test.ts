import { describe, expect, it } from 'vitest';
import type { TransactionDetail } from '@budgetapp/shared';
import {
  buildTransactionsHref,
  clearTransactionFilters,
  countActiveSecondaryFilters,
  formatDateRangeChipLabel,
  formatSecondaryFilterToggleLabel,
  groupTransactionsByDate,
  parseTransactionFilters,
  serializeTransactionsCsv,
  updateTransactionFilterParams,
} from './transactionFilters';

function makeTx(overrides: Partial<TransactionDetail> = {}): TransactionDetail {
  return {
    id: 'tx-1',
    accountId: 'acc-1',
    accountName: 'Checking',
    date: '2026-06-15',
    payee: 'Corner Market',
    notes: null,
    amountCents: -4525,
    categoryId: 'cat-groc',
    categoryName: 'Groceries',
    isTransfer: false,
    transferPeerId: null,
    transferPeerAccountName: null,
    recurringItemId: null,
    splits: [],
    createdAt: '2026-06-15T12:00:00Z',
    updatedAt: '2026-06-15T12:00:00Z',
    ...overrides,
  };
}

describe('transactionFilters', () => {
  describe('parseTransactionFilters', () => {
    it('parses all valid URL query params and sets hasActiveFilters', () => {
      const filters = parseTransactionFilters(
        new URLSearchParams(
          'month=2026-06&accountId=acc-1&categoryId=cat-2&uncategorized=1&search=coffee',
        ),
      );
      expect(filters).toEqual({
        month: '2026-06',
        startDate: '',
        endDate: '',
        accountId: 'acc-1',
        categoryId: 'cat-2',
        uncategorizedOnly: true,
        transfersOnly: false,
        search: 'coffee',
        hasActiveFilters: true,
      });
    });

    it('gives valid month precedence over startDate and endDate', () => {
      const filters = parseTransactionFilters(
        new URLSearchParams('month=2026-06&startDate=2026-01-01&endDate=2026-05-31'),
      );
      expect(filters.month).toBe('2026-06');
      expect(filters.startDate).toBe('');
      expect(filters.endDate).toBe('');
      expect(filters.hasActiveFilters).toBe(true);
    });

    it('falls back to valid custom date range when month is missing or invalid', () => {
      const filters = parseTransactionFilters(
        new URLSearchParams('month=2026-13&startDate=2026-01-01&endDate=2026-06-30&transfers=1'),
      );
      expect(filters).toEqual({
        month: '',
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        accountId: '',
        categoryId: '',
        uncategorizedOnly: false,
        transfersOnly: true,
        search: '',
        hasActiveFilters: true,
      });
    });

    it('ignores invalid dates, whitespace-only params, and non-1 boolean flags', () => {
      const filters = parseTransactionFilters(
        new URLSearchParams(
          'month=bad&startDate=2026-01&endDate=nope&accountId=%20%20&categoryId=&search=%20&uncategorized=true&transfers=0',
        ),
      );
      expect(filters).toEqual({
        month: '',
        startDate: '',
        endDate: '',
        accountId: '',
        categoryId: '',
        uncategorizedOnly: false,
        transfersOnly: false,
        search: '',
        hasActiveFilters: false,
      });
    });
  });

  describe('updateTransactionFilterParams and clearTransactionFilters', () => {
    it('patches accountId, categoryId, and trimmed search while deleting cleared params', () => {
      const prev = new URLSearchParams('accountId=acc-1&categoryId=cat-1&search=rent');
      const next = updateTransactionFilterParams(prev, {
        accountId: 'acc-2',
        categoryId: null,
        search: '  groceries  ',
      });
      expect(next.get('accountId')).toBe('acc-2');
      expect(next.get('categoryId')).toBeNull();
      expect(next.get('search')).toBe('groceries');

      const clearedSearch = updateTransactionFilterParams(next, { search: '   ' });
      expect(clearedSearch.get('search')).toBeNull();
    });

    it('clears startDate and endDate when setting month, and clears month when setting a date range', () => {
      const withRange = new URLSearchParams(
        'startDate=2026-01-01&endDate=2026-06-30&categoryId=cat-1',
      );
      const withMonth = updateTransactionFilterParams(withRange, { month: '2026-05' });
      expect(withMonth.get('month')).toBe('2026-05');
      expect(withMonth.get('startDate')).toBeNull();
      expect(withMonth.get('endDate')).toBeNull();
      expect(withMonth.get('categoryId')).toBe('cat-1');

      const backToRange = updateTransactionFilterParams(withMonth, {
        startDate: '2026-02-01',
        endDate: '2026-02-28',
      });
      expect(backToRange.get('month')).toBeNull();
      expect(backToRange.get('startDate')).toBe('2026-02-01');
      expect(backToRange.get('endDate')).toBe('2026-02-28');
    });

    it('enforces mutual exclusion between uncategorized and transfers filters', () => {
      const initial = new URLSearchParams('month=2026-06');
      const uncat = updateTransactionFilterParams(initial, { uncategorizedOnly: true });
      expect(uncat.get('uncategorized')).toBe('1');
      expect(uncat.get('transfers')).toBeNull();

      const transfers = updateTransactionFilterParams(uncat, { transfersOnly: true });
      expect(transfers.get('transfers')).toBe('1');
      expect(transfers.get('uncategorized')).toBeNull();

      const backToUncat = updateTransactionFilterParams(transfers, { uncategorizedOnly: true });
      expect(backToUncat.get('uncategorized')).toBe('1');
      expect(backToUncat.get('transfers')).toBeNull();

      const toggledOff = updateTransactionFilterParams(backToUncat, { uncategorizedOnly: false });
      expect(toggledOff.get('uncategorized')).toBeNull();
      expect(toggledOff.get('month')).toBe('2026-06');
    });

    it('clears all transaction filter params in one action', () => {
      const prev = new URLSearchParams(
        'month=2026-06&startDate=2026-01-01&endDate=2026-06-30&accountId=acc-1&categoryId=cat-1&search=coffee&uncategorized=1&transfers=1',
      );
      const cleared = clearTransactionFilters(prev);
      expect(cleared.toString()).toBe('');
    });
  });

  describe('buildTransactionsHref', () => {
    it('builds canonical hrefs for month, category slices, uncategorized, and Account-scoped links', () => {
      expect(buildTransactionsHref({})).toBe('/transactions');
      expect(buildTransactionsHref({ month: '2026-06' })).toBe('/transactions?month=2026-06');
      expect(buildTransactionsHref({ month: '2026-06', categoryId: 'cat-food' })).toBe(
        '/transactions?month=2026-06&categoryId=cat-food',
      );
      expect(buildTransactionsHref({ month: '2026-06', categoryId: null })).toBe(
        '/transactions?month=2026-06&uncategorized=1',
      );
      expect(buildTransactionsHref({ month: '2026-06', uncategorizedOnly: true })).toBe(
        '/transactions?month=2026-06&uncategorized=1',
      );
      expect(
        buildTransactionsHref({
          month: '2026-06',
          accountId: 'acc-checking',
          categoryId: 'cat-food',
        }),
      ).toBe('/transactions?month=2026-06&accountId=acc-checking&categoryId=cat-food');
    });

    it('builds date-range hrefs from startMonth/endMonth (including leap year) and explicit dates', () => {
      expect(
        buildTransactionsHref({
          categoryId: 'cat-food',
          startMonth: '2023-09',
          endMonth: '2024-02',
        }),
      ).toBe('/transactions?startDate=2023-09-01&endDate=2024-02-29&categoryId=cat-food');

      expect(
        buildTransactionsHref({
          categoryId: null,
          startMonth: '2026-01',
          endMonth: '2026-06',
        }),
      ).toBe('/transactions?startDate=2026-01-01&endDate=2026-06-30&uncategorized=1');

      expect(
        buildTransactionsHref({
          startDate: '2026-03-10',
          endDate: '2026-03-20',
          accountId: 'acc-1',
        }),
      ).toBe('/transactions?startDate=2026-03-10&endDate=2026-03-20&accountId=acc-1');
    });

    it('gives month precedence over date-range options in drilldown hrefs', () => {
      expect(
        buildTransactionsHref({
          month: '2026-06',
          startMonth: '2026-01',
          endMonth: '2026-06',
          startDate: '2026-01-01',
          endDate: '2026-06-30',
          categoryId: 'cat-food',
        }),
      ).toBe('/transactions?month=2026-06&categoryId=cat-food');
    });
  });

  describe('groupTransactionsByDate', () => {
    it('returns an empty array for an empty transaction list', () => {
      expect(groupTransactionsByDate([])).toEqual([]);
    });

    it('groups same-day transactions while preserving date and item order', () => {
      const items = [
        { id: 'tx-1', date: '2026-06-15', payee: 'Coffee' },
        { id: 'tx-2', date: '2026-06-15', payee: 'Groceries' },
        { id: 'tx-3', date: '2026-06-14', payee: 'Gas' },
        { id: 'tx-4', date: '2026-06-15', payee: 'Dinner' },
      ];

      expect(groupTransactionsByDate(items)).toEqual([
        {
          date: '2026-06-15',
          items: [
            { id: 'tx-1', date: '2026-06-15', payee: 'Coffee' },
            { id: 'tx-2', date: '2026-06-15', payee: 'Groceries' },
            { id: 'tx-4', date: '2026-06-15', payee: 'Dinner' },
          ],
        },
        {
          date: '2026-06-14',
          items: [{ id: 'tx-3', date: '2026-06-14', payee: 'Gas' }],
        },
      ]);
    });
  });

  describe('serializeTransactionsCsv', () => {
    it('outputs the header row when given an empty list', () => {
      expect(serializeTransactionsCsv([])).toBe('Date,Account,Payee,Category,Amount,Type,Notes');
    });

    it('formats standard expenses, income, uncategorized, Category Splits, and Transfers', () => {
      const rows: TransactionDetail[] = [
        makeTx({
          date: '2026-06-15',
          accountName: 'Checking',
          payee: 'Corner Market',
          categoryName: 'Groceries',
          amountCents: -4525,
          notes: 'Weekly run',
        }),
        makeTx({
          id: 'tx-2',
          date: '2026-06-14',
          accountName: 'Checking',
          payee: 'Acme Payroll',
          categoryId: 'cat-sal',
          categoryName: 'Salary',
          amountCents: 250000,
          notes: null,
        }),
        makeTx({
          id: 'tx-3',
          date: '2026-06-13',
          accountName: 'Credit Card',
          payee: 'Mystery Charge',
          categoryId: null,
          categoryName: null,
          amountCents: -1200,
        }),
        makeTx({
          id: 'tx-4',
          date: '2026-06-12',
          accountName: 'Checking',
          payee: 'Target',
          categoryId: null,
          categoryName: null,
          amountCents: -4525,
          splits: [
            {
              id: 'sp-1',
              transactionId: 'tx-4',
              categoryId: 'cat-groc',
              categoryName: 'Groceries',
              amountCents: -3000,
              memo: null,
            },
            {
              id: 'sp-2',
              transactionId: 'tx-4',
              categoryId: 'cat-home',
              categoryName: 'Household',
              amountCents: -1525,
              memo: null,
            },
          ],
        }),
        makeTx({
          id: 'tx-5',
          date: '2026-06-11',
          accountName: 'Checking',
          payee: 'Transfer to Savings',
          categoryId: null,
          categoryName: null,
          amountCents: -50000,
          isTransfer: true,
          transferPeerId: 'tx-6',
          transferPeerAccountName: 'Savings',
        }),
        makeTx({
          id: 'tx-6',
          date: '2026-06-10',
          accountName: 'Savings',
          payee: 'Transfer',
          categoryId: null,
          categoryName: null,
          amountCents: 50000,
          isTransfer: true,
          transferPeerId: 'tx-5',
          transferPeerAccountName: null,
        }),
      ];

      expect(serializeTransactionsCsv(rows)).toBe(
        [
          'Date,Account,Payee,Category,Amount,Type,Notes',
          '2026-06-15,Checking,Corner Market,Groceries,-45.25,Expense,Weekly run',
          '2026-06-14,Checking,Acme Payroll,Salary,2500.00,Income,',
          '2026-06-13,Credit Card,Mystery Charge,Uncategorized,-12.00,Expense,',
          '2026-06-12,Checking,Target,Groceries: -30.00; Household: -15.25,-45.25,Expense,',
          '2026-06-11,Checking,Transfer to Savings,Transfer (Savings),-500.00,Transfer,',
          '2026-06-10,Savings,Transfer,Transfer,500.00,Transfer,',
        ].join('\r\n'),
      );
    });

    it('escapes commas, double quotes, and embedded newlines per RFC-4180', () => {
      const rows: TransactionDetail[] = [
        makeTx({
          accountName: 'Checking, Main',
          payee: 'Joe\'s "Best" Cafe',
          categoryName: 'Dining',
          amountCents: -1850,
          notes: 'Line 1\nLine "2", ok\r\nLine 3',
        }),
      ];

      expect(serializeTransactionsCsv(rows)).toBe(
        [
          'Date,Account,Payee,Category,Amount,Type,Notes',
          '2026-06-15,"Checking, Main","Joe\'s ""Best"" Cafe",Dining,-18.50,Expense,"Line 1\nLine ""2"", ok\r\nLine 3"',
        ].join('\r\n'),
      );
    });
  });

  it('formats a readable date-range chip label', () => {
    expect(formatDateRangeChipLabel('2026-01-01', '2026-06-30', 'en-US')).toBe(
      'Jan 1, 2026 – Jun 30, 2026',
    );
    expect(formatDateRangeChipLabel('2026-01-01', '', 'en-US')).toBe('From Jan 1, 2026');
    expect(formatDateRangeChipLabel('', '2026-06-30', 'en-US')).toBe('Through Jun 30, 2026');
    expect(formatDateRangeChipLabel('', '', 'en-US')).toBe('');
  });

  describe('secondary filter counts and toggle label', () => {
    it('counts active secondary filters while excluding search', () => {
      expect(countActiveSecondaryFilters({})).toBe(0);
      expect(countActiveSecondaryFilters({ search: 'coffee' })).toBe(0);
      expect(
        countActiveSecondaryFilters({
          search: 'coffee',
          accountId: 'acc-1',
          categoryId: 'cat-1',
          month: '2026-06',
          uncategorizedOnly: true,
        }),
      ).toBe(4);
      expect(
        countActiveSecondaryFilters({
          startDate: '2026-01-01',
          endDate: '2026-06-30',
          transfersOnly: true,
        }),
      ).toBe(2);
    });

    it('formats the mobile Filters toggle label with active count when non-zero', () => {
      expect(formatSecondaryFilterToggleLabel(0)).toBe('Filters');
      expect(formatSecondaryFilterToggleLabel(1)).toBe('Filters (1)');
      expect(formatSecondaryFilterToggleLabel(3)).toBe('Filters (3)');
    });
  });
});
