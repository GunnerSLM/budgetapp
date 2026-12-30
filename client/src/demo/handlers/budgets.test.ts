import { describe, expect, it } from 'vitest';
import {
  listMonthsInclusive,
  type MonthlyBudgetResponse,
  type OverviewResponse,
} from '@budgetapp/shared';
import { createDemoEngine } from '../engine';
import { DEMO_STORAGE_KEY } from '../store';
import type { DemoState, StorageLike } from '../types';

function createMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

describe('demo budgets handler (GET /budgets/:month, overrides, rollovers, reconciliation)', () => {
  it('serves GET /budgets/:month with grouped categories, overrides, Effective Budget, rollover carryover, and validates month format', async () => {
    const storage = createMemoryStorage();
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    const anchorBudget = await engine.request<MonthlyBudgetResponse>('/budgets/2026-02');
    expect(anchorBudget.month).toBe('2026-02');
    expect(anchorBudget.groups.map((g) => g.name)).toEqual([
      'Housing & Utilities',
      'Daily Living',
      'Sinking Funds',
      'Lifestyle & Health',
      'Income',
    ]);

    // Seeded anchor month override on Dining Out (28000 vs default 26000)
    const dailyLiving = anchorBudget.groups.find((g) => g.id === 'grp-daily')!;
    const diningAnchor = dailyLiving.categories.find((c) => c.id === 'cat-dining')!;
    expect(diningAnchor.limitCents).toBe(28000);
    expect(diningAnchor.defaultMonthlyLimitCents).toBe(26000);
    expect(diningAnchor.isMonthOverride).toBe(true);
    expect(diningAnchor.effectiveLimitCents).toBe(28000);
    expect(diningAnchor.remainingCents).toBe(28000 - diningAnchor.spentCents);

    // Prior month uses default limit without override
    const priorBudget = await engine.request<MonthlyBudgetResponse>('/budgets/2026-01');
    const diningPrior = priorBudget.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-dining')!;
    expect(diningPrior.limitCents).toBe(26000);
    expect(diningPrior.isMonthOverride).toBe(false);

    // Sinking Funds carry forward positive rollover into Effective Budget
    const sinkingFunds = anchorBudget.groups.find((g) => g.id === 'grp-sinking')!;
    const travel = sinkingFunds.categories.find((c) => c.id === 'cat-travel')!;
    expect(travel.rolloverEnabled).toBe(true);
    expect(travel.carryoverCents).toBeGreaterThan(0);
    expect(travel.effectiveLimitCents).toBe(travel.limitCents + travel.carryoverCents);
    expect(travel.remainingCents).toBe(travel.effectiveLimitCents - travel.spentCents);

    // Invalid month format returns 400
    await expect(engine.request('/budgets/2026-13')).rejects.toMatchObject({ status: 400 });
    await expect(engine.request('/budgets/not-a-month')).rejects.toMatchObject({ status: 400 });
  });

  it('sets, updates, applies-to-default, and clears monthly overrides with localStorage persistence and validation', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine1 = createDemoEngine({ storage, now });

    // Set a month-only override on Groceries (default 60000 -> 72000 for 2026-02)
    const afterPut = await engine1.request<MonthlyBudgetResponse>(
      '/budgets/2026-02/categories/cat-groceries',
      {
        method: 'PUT',
        body: JSON.stringify({ limitCents: 72000 }),
      },
    );
    const groceriesFeb = afterPut.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-groceries')!;
    expect(groceriesFeb.limitCents).toBe(72000);
    expect(groceriesFeb.defaultMonthlyLimitCents).toBe(60000);
    expect(groceriesFeb.isMonthOverride).toBe(true);
    expect(groceriesFeb.effectiveLimitCents).toBe(72000);
    expect(groceriesFeb.remainingCents).toBe(72000 - groceriesFeb.spentCents);

    // Other months remain at the default limit
    const janBudget = await engine1.request<MonthlyBudgetResponse>('/budgets/2026-01');
    const groceriesJan = janBudget.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-groceries')!;
    expect(groceriesJan.limitCents).toBe(60000);
    expect(groceriesJan.isMonthOverride).toBe(false);

    // Update the same month's existing override (72000 -> 75000)
    const afterSecondPut = await engine1.request<MonthlyBudgetResponse>(
      '/budgets/2026-02/categories/cat-groceries',
      {
        method: 'PUT',
        body: JSON.stringify({ limitCents: 75000 }),
      },
    );
    const groceriesFebUpdated = afterSecondPut.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-groceries')!;
    expect(groceriesFebUpdated.limitCents).toBe(75000);
    expect(groceriesFebUpdated.isMonthOverride).toBe(true);

    // Reload engine against the same storage: override persists
    const engine2 = createDemoEngine({ storage, now });
    const reloadedFeb = await engine2.request<MonthlyBudgetResponse>('/budgets/2026-02');
    const reloadedGroceries = reloadedFeb.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-groceries')!;
    expect(reloadedGroceries.limitCents).toBe(75000);
    expect(reloadedGroceries.isMonthOverride).toBe(true);

    // DELETE clears the override and reverts to defaultMonthlyLimitCents
    const afterDelete = await engine2.request<MonthlyBudgetResponse>(
      '/budgets/2026-02/categories/cat-groceries',
      { method: 'DELETE' },
    );
    const clearedGroceries = afterDelete.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-groceries')!;
    expect(clearedGroceries.limitCents).toBe(60000);
    expect(clearedGroceries.isMonthOverride).toBe(false);

    // Deletion persists across reload
    const engine3 = createDemoEngine({ storage, now });
    const reloadedAfterDelete = await engine3.request<MonthlyBudgetResponse>('/budgets/2026-02');
    expect(
      reloadedAfterDelete.groups
        .find((g) => g.id === 'grp-daily')!
        .categories.find((c) => c.id === 'cat-groceries')!.isMonthOverride,
    ).toBe(false);

    // applyToDefault: true updates defaultMonthlyLimitCents across months and clears the month override
    const afterDefaultPut = await engine3.request<MonthlyBudgetResponse>(
      '/budgets/2026-02/categories/cat-dining',
      {
        method: 'PUT',
        body: JSON.stringify({ limitCents: 31000, applyToDefault: true }),
      },
    );
    const diningFeb = afterDefaultPut.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-dining')!;
    expect(diningFeb.limitCents).toBe(31000);
    expect(diningFeb.defaultMonthlyLimitCents).toBe(31000);
    expect(diningFeb.isMonthOverride).toBe(false);

    const janAfterDefault = await engine3.request<MonthlyBudgetResponse>('/budgets/2026-01');
    const diningJan = janAfterDefault.groups
      .find((g) => g.id === 'grp-daily')!
      .categories.find((c) => c.id === 'cat-dining')!;
    expect(diningJan.limitCents).toBe(31000);
    expect(diningJan.isMonthOverride).toBe(false);

    // Validation & 404 guards
    await expect(
      engine3.request('/budgets/2026-02/categories/cat-groceries', {
        method: 'PUT',
        body: JSON.stringify({ limitCents: -100 }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine3.request('/budgets/2026-02/categories/cat-groceries', {
        method: 'PUT',
        body: JSON.stringify({ limitCents: 12.5 }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine3.request('/budgets/2026-99/categories/cat-groceries', {
        method: 'PUT',
        body: JSON.stringify({ limitCents: 5000 }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine3.request('/budgets/2026-02/categories/does-not-exist', {
        method: 'PUT',
        body: JSON.stringify({ limitCents: 5000 }),
      }),
    ).rejects.toMatchObject({ status: 404 });

    await expect(
      engine3.request('/budgets/2026-99/categories/cat-groceries', { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine3.request('/budgets/2026-02/categories/does-not-exist', { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('computes positive-only rollover carryover from rolloverStartMonth and never rolls negative debt forward', async () => {
    const storage = createMemoryStorage();
    const state: DemoState = {
      version: 1,
      seedAnchorMonth: '2026-04',
      member: {
        id: 'demo-member-1',
        externalIdentity: 'demo@budgetapp.local',
        email: 'demo@budgetapp.local',
        displayName: 'Alex Rivera (Demo)',
        role: 'member',
        isActive: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      settings: { id: 1, currencyCode: 'USD', locale: 'en-US', theme: 'light' },
      accounts: [
        {
          id: 'acc-1',
          name: 'Checking',
          type: 'checking',
          openingBalanceCents: 100000,
          openingBalanceDate: '2025-12-01',
          isArchived: false,
          createdAt: '2025-12-01T00:00:00.000Z',
        },
      ],
      categoryGroups: [
        { id: 'grp-exp', name: 'Sinking Funds', kind: 'expense', sortOrder: 1 },
        { id: 'grp-inc', name: 'Income', kind: 'income', sortOrder: 2 },
      ],
      categories: [
        {
          id: 'cat-travel',
          groupId: 'grp-exp',
          name: 'Travel Fund',
          icon: null,
          color: null,
          defaultMonthlyLimitCents: 20000,
          rolloverEnabled: true,
          rolloverStartMonth: '2026-01',
          isArchived: false,
          sortOrder: 1,
        },
        {
          id: 'cat-salary',
          groupId: 'grp-inc',
          name: 'Salary',
          icon: null,
          color: null,
          defaultMonthlyLimitCents: 500000,
          rolloverEnabled: true,
          rolloverStartMonth: '2026-01',
          isArchived: false,
          sortOrder: 1,
        },
      ],
      monthlyBudgets: [],
      transactions: [
        // 2025-12 (before rolloverStartMonth): should not contribute to rollover
        {
          id: 'tx-0',
          accountId: 'acc-1',
          date: '2025-12-10',
          payee: 'Hotel',
          notes: null,
          amountCents: -2000,
          categoryId: 'cat-travel',
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: '2025-12-10T12:00:00.000Z',
          updatedAt: '2025-12-10T12:00:00.000Z',
          splits: [],
        },
        // 2026-01: limit 20000, spent 5000 -> available 15000 -> carries 15000 into 2026-02
        {
          id: 'tx-1',
          accountId: 'acc-1',
          date: '2026-01-12',
          payee: 'Train',
          notes: null,
          amountCents: -5000,
          categoryId: 'cat-travel',
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: '2026-01-12T12:00:00.000Z',
          updatedAt: '2026-01-12T12:00:00.000Z',
          splits: [],
        },
        // 2026-02: effective 35000 (20000 + 15000), spent 50000 -> available -15000 -> carries 0 into 2026-03
        {
          id: 'tx-2',
          accountId: 'acc-1',
          date: '2026-02-15',
          payee: 'Flight',
          notes: null,
          amountCents: -50000,
          categoryId: 'cat-travel',
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: '2026-02-15T12:00:00.000Z',
          updatedAt: '2026-02-15T12:00:00.000Z',
          splits: [],
        },
        // 2026-03: limit overridden to 30000 below, spent 10000 -> available 20000 -> carries 20000 into 2026-04
        {
          id: 'tx-3',
          accountId: 'acc-1',
          date: '2026-03-10',
          payee: 'Lodging',
          notes: null,
          amountCents: -10000,
          categoryId: 'cat-travel',
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: '2026-03-10T12:00:00.000Z',
          updatedAt: '2026-03-10T12:00:00.000Z',
          splits: [],
        },
        // 2026-02 income: received 520000 vs target 500000 -> remaining +20000, carryover always 0
        {
          id: 'tx-inc',
          accountId: 'acc-1',
          date: '2026-02-01',
          payee: 'Payroll',
          notes: null,
          amountCents: 520000,
          categoryId: 'cat-salary',
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: '2026-02-01T12:00:00.000Z',
          updatedAt: '2026-02-01T12:00:00.000Z',
          splits: [],
        },
      ],
      rules: [],
      recurringItems: [],
      importProfiles: [],
    };
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));

    const engine = createDemoEngine({ storage, now: () => new Date(2026, 3, 15) });

    // Start month (2026-01): no carryover from 2025-12
    const jan = await engine.request<MonthlyBudgetResponse>('/budgets/2026-01');
    const travelJan = jan.groups[0].categories[0];
    expect(travelJan.carryoverCents).toBe(0);
    expect(travelJan.effectiveLimitCents).toBe(20000);
    expect(travelJan.spentCents).toBe(5000);
    expect(travelJan.remainingCents).toBe(15000);

    // 2026-02: +15000 carryover -> effective 35000, spent 50000 -> remaining -15000
    const feb = await engine.request<MonthlyBudgetResponse>('/budgets/2026-02');
    const travelFeb = feb.groups[0].categories[0];
    expect(travelFeb.carryoverCents).toBe(15000);
    expect(travelFeb.effectiveLimitCents).toBe(35000);
    expect(travelFeb.spentCents).toBe(50000);
    expect(travelFeb.remainingCents).toBe(-15000);

    // Income category ignores rollover and computes remaining = received - limit
    const salaryFeb = feb.groups[1].categories[0];
    expect(salaryFeb.rolloverEnabled).toBe(false);
    expect(salaryFeb.carryoverCents).toBe(0);
    expect(salaryFeb.effectiveLimitCents).toBe(500000);
    expect(salaryFeb.spentCents).toBe(520000);
    expect(salaryFeb.remainingCents).toBe(20000);

    // 2026-03: overspending in 2026-02 does NOT roll negative debt forward (carryover === 0)
    const mar = await engine.request<MonthlyBudgetResponse>('/budgets/2026-03');
    const travelMar = mar.groups[0].categories[0];
    expect(travelMar.carryoverCents).toBe(0);
    expect(travelMar.effectiveLimitCents).toBe(20000);
    expect(travelMar.remainingCents).toBe(10000);

    // Override 2026-03 limit to 30000 -> 2026-04 carryover updates from 10000 to 20000
    await engine.request<MonthlyBudgetResponse>('/budgets/2026-03/categories/cat-travel', {
      method: 'PUT',
      body: JSON.stringify({ limitCents: 30000 }),
    });
    const apr = await engine.request<MonthlyBudgetResponse>('/budgets/2026-04');
    const travelApr = apr.groups[0].categories[0];
    expect(travelApr.carryoverCents).toBe(20000);
    expect(travelApr.effectiveLimitCents).toBe(40000);
    expect(travelApr.remainingCents).toBe(40000);
  });

  it('reconciles Budget and Overview across all 12 seeded months and includes archived categories in historical totals', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine = createDemoEngine({ storage, now });

    // Reconcile every month across the 12-month window (2025-03 .. 2026-02)
    const months = listMonthsInclusive('2025-03', '2026-02');
    expect(months).toHaveLength(12);
    for (const month of months) {
      const budget = await engine.request<MonthlyBudgetResponse>(`/budgets/${month}`);
      const overview = await engine.request<OverviewResponse>(`/reports/overview?month=${month}`);
      expect(budget.summary.totalIncomeCents).toBe(overview.summary.incomeCents);
      expect(budget.summary.totalSpentCents).toBe(overview.summary.spentCents);
      expect(budget.summary.totalBudgetedCents).toBe(overview.summary.budgetedCents);
      expect(budget.summary.totalEffectiveBudgetCents).toBe(overview.summary.effectiveBudgetCents);
      expect(budget.summary.totalRemainingCents).toBe(overview.summary.remainingBudgetCents);
    }

    // Archive a category with historical spending ('cat-coffee') and an income category ('cat-freelance')
    const raw = storage.getItem(DEMO_STORAGE_KEY)!;
    const persisted = JSON.parse(raw) as DemoState;
    const coffeeBefore = await engine.request<MonthlyBudgetResponse>('/budgets/2026-02');
    const coffeeCat = coffeeBefore.groups
      .flatMap((g) => g.categories)
      .find((c) => c.id === 'cat-coffee')!;
    expect(coffeeCat.spentCents).toBeGreaterThan(0);

    for (const cat of persisted.categories) {
      if (cat.id === 'cat-coffee' || cat.id === 'cat-freelance') {
        cat.isArchived = true;
      }
    }
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(persisted));

    const reloaded = createDemoEngine({ storage, now });
    const archivedBudget = await reloaded.request<MonthlyBudgetResponse>('/budgets/2026-02');
    const archivedOverview = await reloaded.request<OverviewResponse>(
      '/reports/overview?month=2026-02',
    );

    // Archived categories are omitted from active budget rows and totalBudgetedCents
    const visibleIds = new Set(
      archivedBudget.groups.flatMap((g) => g.categories).map((c) => c.id),
    );
    expect(visibleIds.has('cat-coffee')).toBe(false);
    expect(visibleIds.has('cat-freelance')).toBe(false);
    expect(archivedBudget.summary.totalBudgetedCents).toBe(
      coffeeBefore.summary.totalBudgetedCents - coffeeCat.limitCents,
    );

    // Yet historical spent and income totals remain identical and reconcile with Overview
    expect(archivedBudget.summary.totalSpentCents).toBe(coffeeBefore.summary.totalSpentCents);
    expect(archivedBudget.summary.totalIncomeCents).toBe(coffeeBefore.summary.totalIncomeCents);
    expect(archivedBudget.summary.totalSpentCents).toBe(archivedOverview.summary.spentCents);
    expect(archivedBudget.summary.totalIncomeCents).toBe(archivedOverview.summary.incomeCents);
    expect(archivedBudget.summary.totalEffectiveBudgetCents).toBe(
      archivedOverview.summary.effectiveBudgetCents,
    );
    expect(archivedBudget.summary.totalRemainingCents).toBe(
      archivedOverview.summary.remainingBudgetCents,
    );
  });
});
