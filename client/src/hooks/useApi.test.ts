import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  invalidateBudgetViews,
  invalidateCategoryViews,
  invalidateFinancialViews,
  invalidateRecurringViews,
  queryKeys,
} from './useApi';

function createSeededQueryClient() {
  const qc = new QueryClient();
  const keys = {
    me: queryKeys.me,
    settings: queryKeys.settings,
    accountsActive: queryKeys.accounts.list(false),
    accountsAll: queryKeys.accounts.list(true),
    categoriesActive: queryKeys.categories.list(false),
    budgetMonth: queryKeys.budgets.month('2026-12'),
    overviewMonth: queryKeys.overview.month('2026-12'),
    trends6: queryKeys.trends.range(6, '2026-12'),
    trendsDefault: queryKeys.trends.range(12),
    transactions: queryKeys.transactions.infinite({ month: '2026-12' }, 50),
    payeeSuggestions: queryKeys.transactions.payees('trader', 8),
    rules: queryKeys.rules,
    recurring: queryKeys.recurring,
    importProfiles: queryKeys.importProfiles,
    ownerMembers: queryKeys.owner.members,
    ownerDbOverview: queryKeys.owner.databaseOverview,
    ownerDbTable: queryKeys.owner.databaseTable('transactions', { limit: 25 }),
  };

  for (const key of Object.values(keys)) {
    qc.setQueryData(key, { seeded: true });
  }

  return { qc, keys };
}

describe('queryKeys', () => {
  it('builds canonical prefix-hierarchical keys for every query family', () => {
    expect(queryKeys.me).toEqual(['me']);
    expect(queryKeys.settings).toEqual(['settings']);
    expect(queryKeys.accounts.all).toEqual(['accounts']);
    expect(queryKeys.accounts.list(false)).toEqual(['accounts', { includeArchived: false }]);
    expect(queryKeys.categories.all).toEqual(['categories']);
    expect(queryKeys.categories.list(true)).toEqual(['categories', { includeArchived: true }]);
    expect(queryKeys.budgets.all).toEqual(['budget']);
    expect(queryKeys.budgets.month('2026-12')).toEqual(['budget', '2026-12']);
    expect(queryKeys.overview.all).toEqual(['overview']);
    expect(queryKeys.overview.month('2026-12')).toEqual(['overview', '2026-12']);
    expect(queryKeys.trends.all).toEqual(['trends']);
    expect(queryKeys.trends.range(6)).toEqual(['trends', 6, 'current']);
    expect(queryKeys.trends.range(12, '2026-12')).toEqual(['trends', 12, '2026-12']);
    expect(queryKeys.transactions.all).toEqual(['transactions']);
    expect(queryKeys.transactions.infinite({ accountId: 'acc-1' }, 50)).toEqual([
      'transactions',
      'infinite',
      { accountId: 'acc-1' },
      50,
    ]);
    expect(queryKeys.transactions.payees('trader', 8)).toEqual([
      'transactions',
      'payees',
      { search: 'trader', limit: 8 },
    ]);
    expect(queryKeys.rules).toEqual(['rules']);
    expect(queryKeys.recurring).toEqual(['recurring']);
    expect(queryKeys.importProfiles).toEqual(['import-profiles']);
    expect(queryKeys.owner.members).toEqual(['owner-members']);
    expect(queryKeys.owner.databaseOverview).toEqual(['owner-database-overview']);
    expect(queryKeys.owner.databaseTable('accounts', { limit: 10, sortDir: 'asc' })).toEqual([
      'owner-database-table',
      'accounts',
      { limit: 10, sortDir: 'asc' },
    ]);
  });
});

describe('centralized cache invalidation helpers', () => {
  it('invalidateFinancialViews invalidates transactions, accounts, budgets, overview, trends, and recurring', async () => {
    const { qc, keys } = createSeededQueryClient();

    await invalidateFinancialViews(qc);

    expect(qc.getQueryState(keys.transactions)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.payeeSuggestions)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.accountsActive)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.accountsAll)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.budgetMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.overviewMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.trends6)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.trendsDefault)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.recurring)?.isInvalidated).toBe(true);

    expect(qc.getQueryState(keys.me)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.settings)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.categoriesActive)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.rules)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.importProfiles)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.ownerMembers)?.isInvalidated).toBe(false);
  });

  it('invalidateCategoryViews invalidates categories and all financial views including Trends', async () => {
    const { qc, keys } = createSeededQueryClient();

    await invalidateCategoryViews(qc);

    expect(qc.getQueryState(keys.categoriesActive)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.transactions)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.payeeSuggestions)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.accountsActive)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.budgetMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.overviewMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.trends6)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.trendsDefault)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.recurring)?.isInvalidated).toBe(true);

    expect(qc.getQueryState(keys.me)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.settings)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.rules)?.isInvalidated).toBe(false);
  });

  it('invalidateBudgetViews invalidates budgets, categories, overview, and trends', async () => {
    const { qc, keys } = createSeededQueryClient();

    await invalidateBudgetViews(qc);

    expect(qc.getQueryState(keys.budgetMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.categoriesActive)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.overviewMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.trends6)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.transactions)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.rules)?.isInvalidated).toBe(false);
  });

  it('invalidateRecurringViews invalidates recurring and overview', async () => {
    const { qc, keys } = createSeededQueryClient();

    await invalidateRecurringViews(qc);

    expect(qc.getQueryState(keys.recurring)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.overviewMonth)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.transactions)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.trends6)?.isInvalidated).toBe(false);
  });
});
