import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  ListTransactionsResponse,
  Member,
  OverviewResponse,
  RecurringItemDetail,
  Settings,
  TransactionDetail,
} from '@budgetapp/shared';
import { ApiError } from '../lib/api';
import { createDemoEngine } from './engine';
import { DEMO_STORAGE_KEY } from './store';
import type { StorageLike } from './types';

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

describe('demo engine foundation (session, owner guards, storage, seed)', () => {
  it('returns a non-owner demo Member from GET /me and rejects /owner/* with 403', async () => {
    const storage = createMemoryStorage();
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    const me = await engine.request<Member>('/me');
    expect(me.role).toBe('member');
    expect(me.isActive).toBe(true);
    expect(me.displayName.length).toBeGreaterThan(0);

    for (const [path, method] of [
      ['/owner/members', 'GET'],
      ['/owner/members/member-1', 'PATCH'],
      ['/owner/members/member-1', 'DELETE'],
      ['/owner/data/overview', 'GET'],
      ['/owner/data/tables/accounts', 'GET'],
    ] as const) {
      await expect(engine.request(path, { method })).rejects.toMatchObject({
        name: 'ApiError',
        status: 403,
      });
    }

    await expect(engine.downloadFile('/owner/backup', 'budget.db')).rejects.toBeInstanceOf(
      ApiError,
    );
    await expect(engine.downloadFile('/owner/backup', 'budget.db')).rejects.toMatchObject({
      status: 403,
    });
  });

  it('persists mutations to versioned localStorage and resets cleanly', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine1 = createDemoEngine({ storage, now });

    const initial = await engine1.request<Settings>('/settings');
    expect(initial.currencyCode).toBe('USD');

    const updated = await engine1.request<Settings>('/settings', {
      method: 'PATCH',
      body: JSON.stringify({ theme: 'dark', currencyCode: 'EUR' }),
    });
    expect(updated.theme).toBe('dark');
    expect(updated.currencyCode).toBe('EUR');
    expect(storage.data.has(DEMO_STORAGE_KEY)).toBe(true);

    // Reloading a new engine instance against the same storage preserves state
    const engine2 = createDemoEngine({ storage, now });
    const reloaded = await engine2.request<Settings>('/settings');
    expect(reloaded.theme).toBe('dark');
    expect(reloaded.currencyCode).toBe('EUR');

    // Invalid PATCH rejects with 400
    await expect(
      engine2.request('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ currencyCode: 'INVALID' }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Reset clears persisted state and restores fresh seed
    engine2.reset();
    const afterReset = await engine2.request<Settings>('/settings');
    expect(afterReset.currencyCode).toBe('USD');
    expect(afterReset.theme).toBe(initial.theme);
  });

  it('recovers gracefully from corrupt or outdated localStorage payloads', async () => {
    const storage = createMemoryStorage();
    storage.setItem(DEMO_STORAGE_KEY, '{not-valid-json');

    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });
    const me = await engine.request<Member>('/me');
    expect(me.role).toBe('member');

    // Outdated schema version also re-seeds
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ version: 999 }));
    const engine2 = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });
    const settings = await engine2.request<Settings>('/settings');
    expect(settings.currencyCode).toBe('USD');
  });

  it('defaults to ephemeral in-memory state and never reads or writes globalThis.localStorage', async () => {
    const fakeLocalStorage = createMemoryStorage();
    fakeLocalStorage.setItem(
      DEMO_STORAGE_KEY,
      JSON.stringify({ version: 1, settings: { theme: 'dark', currencyCode: 'EUR' } }),
    );
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeLocalStorage,
      configurable: true,
      writable: true,
    });

    try {
      const now = () => new Date(2026, 1, 15);
      const engine1 = createDemoEngine({ now });
      const initial = await engine1.request<Settings>('/settings');
      expect(initial.currencyCode).toBe('USD');
      expect(initial.theme).toBe('light');

      await engine1.request<Settings>('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: 'dark', currencyCode: 'EUR' }),
      });

      // Second engine starts fresh rather than inheriting mutations from engine1 or localStorage
      const engine2 = createDemoEngine({ now });
      const fresh = await engine2.request<Settings>('/settings');
      expect(fresh.currencyCode).toBe('USD');
      expect(fresh.theme).toBe('light');

      // globalThis.localStorage was never overwritten by engine1 or engine2
      expect(fakeLocalStorage.data.get(DEMO_STORAGE_KEY)).toBe(
        JSON.stringify({ version: 1, settings: { theme: 'dark', currencyCode: 'EUR' } }),
      );
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }
  });

  it('seeds 12 consecutive months across year boundaries with realistic accounts, categories, transfers, splits, uncategorized items, and recurring bills', async () => {
    const storage = createMemoryStorage();
    // February 2026 crosses year boundary: 2025-03 through 2026-02
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    const accounts = await engine.request<AccountWithBalance[]>('/accounts?includeArchived=true');
    const types = new Set(accounts.map((a) => a.type));
    expect(types.has('checking')).toBe(true);
    expect(types.has('savings')).toBe(true);
    expect(types.has('credit_card')).toBe(true);
    expect(types.has('cash')).toBe(true);

    const groups = await engine.request<CategoryGroupWithCategories[]>(
      '/categories?includeArchived=true',
    );
    expect(groups.some((g) => g.kind === 'income')).toBe(true);
    expect(groups.some((g) => g.kind === 'expense')).toBe(true);
    const rolloverCategories = groups
      .flatMap((g) => g.categories)
      .filter((c) => c.rolloverEnabled);
    expect(rolloverCategories.length).toBeGreaterThanOrEqual(2);
    for (const cat of rolloverCategories) {
      expect(cat.rolloverStartMonth).toBeTruthy();
      expect(cat.rolloverStartMonth! < '2026-02').toBe(true);
    }

    const { transactions, total } = await engine.request<{
      transactions: TransactionDetail[];
      total: number;
    }>('/transactions?limit=500');
    expect(total).toBeGreaterThan(80);

    // 12 distinct months spanning 2025-03..2026-02
    const months = new Set(transactions.map((t) => t.date.slice(0, 7)));
    expect(months.size).toBe(12);
    expect(months.has('2025-03')).toBe(true);
    expect(months.has('2025-12')).toBe(true);
    expect(months.has('2026-01')).toBe(true);
    expect(months.has('2026-02')).toBe(true);

    // Paired transfers invariant
    const transfers = transactions.filter((t) => t.isTransfer);
    expect(transfers.length).toBeGreaterThanOrEqual(4);
    const txById = new Map(transactions.map((t) => [t.id, t]));
    for (const tr of transfers) {
      expect(tr.categoryId).toBeNull();
      expect(tr.transferPeerId).toBeTruthy();
      const peer = txById.get(tr.transferPeerId!);
      expect(peer).toBeDefined();
      expect(peer!.transferPeerId).toBe(tr.id);
      expect(peer!.amountCents).toBe(-tr.amountCents);
      expect(peer!.accountId).not.toBe(tr.accountId);
    }

    // Category Splits invariant
    const splitTxs = transactions.filter((t) => t.splits.length > 0);
    expect(splitTxs.length).toBeGreaterThanOrEqual(2);
    for (const tx of splitTxs) {
      expect(tx.categoryId).toBeNull();
      expect(tx.splits.length).toBeGreaterThanOrEqual(2);
      const splitSum = tx.splits.reduce((acc, s) => acc + s.amountCents, 0);
      expect(splitSum).toBe(tx.amountCents);
    }

    // 1-2 uncategorized transactions in the anchor month (2026-02)
    const uncatAnchor = transactions.filter(
      (t) =>
        t.date.startsWith('2026-02') &&
        !t.isTransfer &&
        t.categoryId === null &&
        t.splits.length === 0,
    );
    expect(uncatAnchor.length).toBeGreaterThanOrEqual(1);
    expect(uncatAnchor.length).toBeLessThanOrEqual(2);

    // Upcoming recurring items include bills and income
    const recurring = await engine.request<RecurringItemDetail[]>('/recurring');
    expect(recurring.some((r) => r.amountCents < 0 && r.isActive)).toBe(true);
    expect(recurring.some((r) => r.amountCents > 0 && r.isActive)).toBe(true);

    // Overview loads completely for the anchor month
    const overview = await engine.request<OverviewResponse>('/reports/overview?month=2026-02');
    expect(overview.month).toBe('2026-02');
    expect(overview.summary.incomeCents).toBeGreaterThan(0);
    expect(overview.summary.spentCents).toBeGreaterThan(0);
    expect(overview.summary.effectiveBudgetCents).toBeGreaterThan(0);
    expect(overview.summary.uncategorizedCount).toBe(uncatAnchor.length);
    expect(overview.budgetSnapshot.length).toBeGreaterThan(0);
    expect(overview.spendingBreakdown.length).toBeGreaterThan(0);
    expect(overview.recentTransactions.length).toBeGreaterThan(0);
    expect(overview.upcomingRecurring.length).toBeGreaterThan(0);
  });

  it('logs an upcoming recurring bill in one click and immediately updates Overview, account balance, and nextDueDate', async () => {
    const storage = createMemoryStorage();
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    const beforeOverview = await engine.request<OverviewResponse>('/reports/overview?month=2026-02');
    const dueBill = beforeOverview.upcomingRecurring.find((r) => r.amountCents < 0);
    expect(dueBill).toBeDefined();

    const beforeAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    const beforeAccount = beforeAccounts.find((a) => a.id === dueBill!.accountId)!;

    const result = await engine.request<{
      transaction: TransactionDetail;
      recurringItem: RecurringItemDetail;
    }>(`/recurring/${dueBill!.id}/log`, {
      method: 'POST',
      body: JSON.stringify({}),
    });

    expect(result.transaction.payee).toBe(dueBill!.name);
    expect(result.transaction.amountCents).toBe(dueBill!.amountCents);
    expect(result.transaction.recurringItemId).toBe(dueBill!.id);
    expect(result.recurringItem.nextDueDate > dueBill!.nextDueDate).toBe(true);

    // Overview spent increases by |amountCents|, remaining decreases by |amountCents|, and item drops out of current month's upcoming
    const afterOverview = await engine.request<OverviewResponse>('/reports/overview?month=2026-02');
    expect(afterOverview.summary.spentCents).toBe(
      beforeOverview.summary.spentCents + Math.abs(dueBill!.amountCents),
    );
    expect(afterOverview.summary.remainingBudgetCents).toBe(
      beforeOverview.summary.remainingBudgetCents - Math.abs(dueBill!.amountCents),
    );
    expect(afterOverview.upcomingRecurring.some((r) => r.id === dueBill!.id)).toBe(false);

    // Dynamic account balance reflects the new transaction
    const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    const afterAccount = afterAccounts.find((a) => a.id === dueBill!.accountId)!;
    expect(afterAccount.balanceCents).toBe(beforeAccount.balanceCents + dueBill!.amountCents);

    // Missing recurring item returns 404
    await expect(
      engine.request('/recurring/does-not-exist/log', { method: 'POST', body: '{}' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('excludes Transfers from Overview cashflow, includes rollover carryover in effective budget, and rejects invalid months', async () => {
    const storage = createMemoryStorage();
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    const overview = await engine.request<OverviewResponse>('/reports/overview?month=2026-02');
    // Sinking funds have positive rollover carryover, so effectiveBudgetCents > budgetedCents
    expect(overview.summary.effectiveBudgetCents).toBeGreaterThan(overview.summary.budgetedCents);
    expect(overview.summary.remainingBudgetCents).toBe(
      overview.summary.effectiveBudgetCents - overview.summary.spentCents,
    );
    expect(overview.summary.netCashflowCents).toBe(
      overview.summary.incomeCents - overview.summary.spentCents,
    );

    // Verify spentCents equals sum of non-transfer negative expenses (incl. splits & uncategorized)
    const { transactions } = await engine.request<{
      transactions: TransactionDetail[];
      total: number;
    }>('/transactions?month=2026-02&limit=500');
    const expectedSpent = transactions
      .filter((t) => !t.isTransfer && t.amountCents < 0)
      .reduce((sum, t) => sum + Math.abs(t.amountCents), 0);
    const expectedIncome = transactions
      .filter((t) => !t.isTransfer && t.amountCents > 0)
      .reduce((sum, t) => sum + t.amountCents, 0);
    expect(overview.summary.spentCents).toBe(expectedSpent);
    expect(overview.summary.incomeCents).toBe(expectedIncome);

    // Invalid month format returns 400
    await expect(engine.request('/reports/overview?month=2026-13')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('computes filtered Cashflow/Transfers summary on GET /transactions and exports full filtered CSV', async () => {
    const storage = createMemoryStorage();
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    const accounts = await engine.request<AccountWithBalance[]>('/accounts');
    const checking = accounts[0];
    const savings = accounts[1];
    const groups = await engine.request<CategoryGroupWithCategories[]>('/categories');
    const expenseCats = groups.filter((g) => g.kind === 'expense').flatMap((g) => g.categories);
    const catA = expenseCats[0];
    const catB = expenseCats[1];

    // Seed an isolated future month (2027-07) with known transactions
    await engine.request('/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2027-07-01',
        payee: 'Demo Salary',
        amountCents: 300000,
        categoryId: null,
      }),
    });
    await engine.request('/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2027-07-03',
        payee: 'Demo Split Store',
        amountCents: -10000,
        splits: [
          { categoryId: catA.id, amountCents: -6500 },
          { categoryId: catB.id, amountCents: -3500 },
        ],
      }),
    });
    await engine.request('/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'transfer',
        fromAccountId: checking.id,
        toAccountId: savings.id,
        date: '2027-07-05',
        amountCents: 40000,
      }),
    });

    // Paginated (limit=1) Cashflow summary reflects all non-transfer rows in 2027-07
    const paged = await engine.request<ListTransactionsResponse>(
      '/transactions?month=2027-07&limit=1&offset=0',
    );
    expect(paged.transactions).toHaveLength(1);
    expect(paged.total).toBe(4);
    expect(paged.summary).toEqual({
      mode: 'cashflow',
      count: 2,
      inflowCents: 300000,
      outflowCents: 10000,
      netCents: 290000,
      transferVolumeCents: 0,
    });

    // Single-Account Cashflow still excludes Transfers
    const singleAccount = await engine.request<ListTransactionsResponse>(
      `/transactions?month=2027-07&accountId=${checking.id}`,
    );
    expect(singleAccount.total).toBe(3);
    expect(singleAccount.summary).toEqual({
      mode: 'cashflow',
      count: 2,
      inflowCents: 300000,
      outflowCents: 10000,
      netCents: 290000,
      transferVolumeCents: 0,
    });

    // Category filter attributes only matching Category Split amount
    const byCat = await engine.request<ListTransactionsResponse>(
      `/transactions?month=2027-07&categoryId=${catA.id}`,
    );
    expect(byCat.summary).toEqual({
      mode: 'cashflow',
      count: 1,
      inflowCents: 0,
      outflowCents: 6500,
      netCents: -6500,
      transferVolumeCents: 0,
    });

    // Transfers-only filter switches to neutral count + deduplicated volume
    const transfersAll = await engine.request<ListTransactionsResponse>(
      '/transactions?month=2027-07&transfersOnly=true',
    );
    expect(transfersAll.summary).toEqual({
      mode: 'transfers',
      count: 2,
      inflowCents: 0,
      outflowCents: 0,
      netCents: 0,
      transferVolumeCents: 40000,
    });

    // Full-filter CSV export via downloadFile
    const exported = await engine.downloadFile(
      '/transactions/export?month=2027-07',
      'fallback.csv',
    );
    expect(exported.filename).toBe('budgetapp-transactions-2027-07.csv');
    const csvText = await exported.blob.text();
    const lines = csvText.split('\r\n');
    expect(lines).toHaveLength(5); // header + 4 rows (salary, split, 2 transfer legs)
    expect(lines[0]).toBe('Date,Account,Payee,Category,Amount,Type,Notes');
    expect(csvText).toContain('Demo Salary');
    expect(csvText).toContain('Demo Split Store');
  });
});
