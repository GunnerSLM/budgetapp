import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import {
  addMonths,
  currentYearMonth,
  formatCents,
  formatDisplayDate,
  formatYearMonth,
  isValidCurrencyCode,
  isValidLocale,
  listMonthsInclusive,
} from '@budgetapp/shared';
import { createDatabase } from '../db/index.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('Comprehensive Coverage — Shared Utils, Services & Route Edge Cases', () => {
  let sqlite: Database.Database;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    seedDatabase(conn.db);
    app = createApp(conn.db);
  });

  afterEach(() => {
    sqlite.close();
  });

  async function req(path: string, init?: RequestInit) {
    const res = await app.request(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  async function getFirstExpenseCategory() {
    const { json: groups } = await req('/api/categories');
    const group = groups.find(
      (g: { kind: string; categories: unknown[] }) =>
        g.kind === 'expense' && g.categories.length > 0,
    );
    return { group, category: group.categories[0] };
  }

  describe('Shared money & date utilities', () => {
    it('formats currency safely with fallback on invalid currency/locale', () => {
      expect(formatCents(12345, 'USD', 'en-US')).toBe('$123.45');
      expect(formatCents(-12345, 'USD', 'en-US')).toBe('-$123.45');
      expect(formatCents(500, 'USD', 'en-US', { showSign: true })).toBe('+$5.00');
      expect(formatCents(500, 'INVALID', 'not_a_locale')).toBe('$5.00');
      expect(formatYearMonth('2026-03', 'not_a_locale')).toContain('2026');
      expect(formatDisplayDate('2026-03-15', 'not_a_locale')).toContain('2026');
    });

    it('computes addMonths and listMonthsInclusive accurately across year boundaries', () => {
      expect(addMonths('2025-11', 3)).toBe('2026-02');
      expect(addMonths('2026-01', -2)).toBe('2025-11');
      expect(listMonthsInclusive('2025-11', '2026-02')).toEqual([
        '2025-11',
        '2025-12',
        '2026-01',
        '2026-02',
      ]);
      expect(listMonthsInclusive('2026-03', '2026-01')).toEqual([]);
    });

    it('validates ISO 4217 currencies and BCP 47 locales', () => {
      expect(isValidCurrencyCode('USD')).toBe(true);
      expect(isValidCurrencyCode('EUR')).toBe(true);
      expect(isValidCurrencyCode('GBP')).toBe(true);
      expect(isValidCurrencyCode('ZZZ')).toBe(false);
      expect(isValidCurrencyCode('US')).toBe(false);

      expect(isValidLocale('en-US')).toBe(true);
      expect(isValidLocale('de-DE')).toBe(true);
      expect(isValidLocale('123-bad')).toBe(false);
      expect(isValidLocale('')).toBe(false);
    });
  });

  describe('Route validation, transfer invariants, rollover defaults & error handling', () => {
    it('enforces transfer invariants on PATCH /api/transactions/:id', async () => {
      const { json: a1 } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 100000,
          openingBalanceDate: '2026-01-01',
        }),
      });
      const { json: a2 } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Savings',
          type: 'savings',
          openingBalanceCents: 0,
          openingBalanceDate: '2026-01-01',
        }),
      });

      const { json: created } = await req('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: a1.id,
          toAccountId: a2.id,
          date: '2026-03-10',
          amountCents: 25000,
        }),
      });

      // Attempting to change accountId to match peer's accountId must return 400
      const selfTransferRes = await req(`/api/transactions/${created.transaction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ accountId: a2.id }),
      });
      expect(selfTransferRes.status).toBe(400);

      // Attempting to change accountId to a nonexistent account must return 404
      const missingAccountRes = await req(`/api/transactions/${created.transaction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ accountId: 'nonexistent-account' }),
      });
      expect(missingAccountRes.status).toBe(404);

      // Attempting to attach a category or splits to a transfer must return 400
      const { category } = await getFirstExpenseCategory();
      const catOnTransferRes = await req(`/api/transactions/${created.transaction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ categoryId: category.id }),
      });
      expect(catOnTransferRes.status).toBe(400);

      const splitsOnTransferRes = await req(`/api/transactions/${created.transaction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          splits: [
            { categoryId: category.id, amountCents: -10000 },
            { categoryId: category.id, amountCents: -15000 },
          ],
        }),
      });
      expect(splitsOnTransferRes.status).toBe(400);
    });

    it('handles empty PATCH payloads, malformed JSON, invalid FKs, and invalid settings cleanly', async () => {
      const { group, category } = await getFirstExpenseCategory();
      const { json: account } = await req('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 5000,
          openingBalanceDate: '2026-01-01',
        }),
      });

      // Malformed JSON -> 400
      const badJsonRes = await app.request('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: '{not-json',
      });
      expect(badJsonRes.status).toBe(400);

      // Empty PATCH {} -> 200 (not 500)
      expect((await req('/api/settings', { method: 'PATCH', body: '{}' })).status).toBe(200);
      expect((await req(`/api/accounts/${account.id}`, { method: 'PATCH', body: '{}' })).status).toBe(200);
      expect((await req(`/api/categories/${category.id}`, { method: 'PATCH', body: '{}' })).status).toBe(200);
      expect((await req(`/api/category-groups/${group.id}`, { method: 'PATCH', body: '{}' })).status).toBe(200);

      // Invalid currencyCode / locale -> 400
      expect(
        (await req('/api/settings', { method: 'PATCH', body: JSON.stringify({ currencyCode: 'ZZZ' }) }))
          .status,
      ).toBe(400);
      expect(
        (await req('/api/settings', { method: 'PATCH', body: JSON.stringify({ locale: '123-invalid' }) }))
          .status,
      ).toBe(400);

      // Invalid FK IDs -> 404 (not 500)
      expect(
        (
          await req('/api/rules', {
            method: 'POST',
            body: JSON.stringify({
              pattern: 'TEST',
              assignCategoryId: 'missing-cat',
            }),
          })
        ).status,
      ).toBe(404);

      expect(
        (
          await req('/api/transactions', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'standard',
              accountId: account.id,
              date: '2026-03-10',
              payee: 'Shop',
              amountCents: -1000,
              categoryId: 'missing-cat',
            }),
          })
        ).status,
      ).toBe(404);
    });

    it('defaults rolloverStartMonth when enabling rollover on category create or update', async () => {
      const { group } = await getFirstExpenseCategory();
      const expectedMonth = currentYearMonth();

      const { status: createStatus, json: created } = await req('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          groupId: group.id,
          name: 'Travel Fund',
          defaultMonthlyLimitCents: 20000,
          rolloverEnabled: true,
        }),
      });
      expect(createStatus).toBe(201);
      expect(created.rolloverStartMonth).toBe(expectedMonth);

      const { json: standard } = await req('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          groupId: group.id,
          name: 'Car Repair',
          defaultMonthlyLimitCents: 10000,
          rolloverEnabled: false,
        }),
      });
      expect(standard.rolloverStartMonth).toBeNull();

      const { status: patchStatus, json: patched } = await req(`/api/categories/${standard.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ rolloverEnabled: true }),
      });
      expect(patchStatus).toBe(200);
      expect(patched.rolloverStartMonth).toBe(expectedMonth);
    });
  });
});
