import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  OverviewResponse,
  RecurringItemDetail,
  TransactionDetail,
  TrendsResponse,
} from '@budgetapp/shared';
import { createDemoEngine } from '../engine';
import { DEMO_STORAGE_KEY } from '../store';
import type { DemoState, StorageLike } from '../types';
import { computeDemoMonthlyBudget } from './budgets';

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

describe('demo Accounts lifecycle & 6M/12M Trends analytics', () => {
  it('creates an Account with schema validation, dynamic initial balance, and storage persistence', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine = createDemoEngine({ storage, now });

    const created = await engine.request<AccountWithBalance>('/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Emergency Reserve',
        type: 'savings',
        openingBalanceCents: 250000,
        openingBalanceDate: '2026-02-01',
      }),
    });

    expect(created.id).toBeTruthy();
    expect(created.name).toBe('Emergency Reserve');
    expect(created.type).toBe('savings');
    expect(created.openingBalanceCents).toBe(250000);
    expect(created.openingBalanceDate).toBe('2026-02-01');
    expect(created.isArchived).toBe(false);
    expect(created.balanceCents).toBe(250000);
    expect(created.lastTransactionDate).toBeNull();
    expect(created.transactionCount).toBe(0);

    // Persisted across a fresh engine instance sharing storage
    const reloadedEngine = createDemoEngine({ storage, now });
    const accounts = await reloadedEngine.request<AccountWithBalance[]>('/accounts');
    const found = accounts.find((a) => a.id === created.id);
    expect(found).toEqual(created);

    // Schema validation rejects invalid payloads with 400
    await expect(
      engine.request('/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: '   ',
          type: 'checking',
          openingBalanceCents: 0,
          openingBalanceDate: '2026-02-01',
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine.request('/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Bad Date Account',
          type: 'checking',
          openingBalanceCents: 0,
          openingBalanceDate: '2026-02-30',
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('edits and archives an Account, recomputing dynamic balance from openingBalanceCents + transactions', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine = createDemoEngine({ storage, now });

    const beforeList = await engine.request<AccountWithBalance[]>('/accounts');
    const checking = beforeList.find((a) => a.type === 'checking')!;
    expect(checking.transactionCount).toBeGreaterThan(0);

    const txSum = checking.balanceCents - checking.openingBalanceCents;
    const newOpening = checking.openingBalanceCents + 12345;

    const updated = await engine.request<AccountWithBalance>(`/accounts/${checking.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Household Checking',
        openingBalanceCents: newOpening,
      }),
    });

    expect(updated.name).toBe('Household Checking');
    expect(updated.openingBalanceCents).toBe(newOpening);
    expect(updated.balanceCents).toBe(newOpening + txSum);
    expect(updated.transactionCount).toBe(checking.transactionCount);

    // Empty patch is a 200 no-op returning the current AccountWithBalance
    const noop = await engine.request<AccountWithBalance>(`/accounts/${checking.id}`, {
      method: 'PATCH',
      body: JSON.stringify({}),
    });
    expect(noop).toEqual(updated);

    // Archiving hides the Account from default list but keeps it when includeArchived=true
    const archived = await engine.request<AccountWithBalance>(`/accounts/${checking.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isArchived: true }),
    });
    expect(archived.isArchived).toBe(true);

    const activeAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    expect(activeAccounts.some((a) => a.id === checking.id)).toBe(false);

    const allAccounts = await engine.request<AccountWithBalance[]>('/accounts?includeArchived=true');
    expect(allAccounts.find((a) => a.id === checking.id)?.isArchived).toBe(true);

    // Invalid payload returns 400; missing Account returns 404
    await expect(
      engine.request(`/accounts/${checking.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ openingBalanceCents: 12.5 }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine.request('/accounts/acc-does-not-exist', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Ghost' }),
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('deletes an Account atomically, removing its transactions/recurring items and converting surviving Transfer peers', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine = createDemoEngine({ storage, now });

    const beforeAccounts = await engine.request<AccountWithBalance[]>('/accounts?includeArchived=true');
    const savings = beforeAccounts.find((a) => a.type === 'savings')!;
    const checkingBefore = beforeAccounts.find((a) => a.type === 'checking')!;

    const { transactions: beforeTxs } = await engine.request<{
      transactions: TransactionDetail[];
      total: number;
    }>('/transactions?limit=500');

    const savingsTransfers = beforeTxs.filter(
      (t) => t.accountId === savings.id && t.isTransfer && t.transferPeerId,
    );
    expect(savingsTransfers.length).toBeGreaterThan(0);
    const expectedConvertedPeerIds = new Set(
      savingsTransfers.map((t) => t.transferPeerId!),
    );

    const result = await engine.request<{ deleted: true; id: string }>(
      `/accounts/${savings.id}`,
      { method: 'DELETE' },
    );
    expect(result).toEqual({ deleted: true, id: savings.id });

    // Deleted Account is removed (including across reload from storage)
    const reloaded = createDemoEngine({ storage, now });
    const afterAccounts = await reloaded.request<AccountWithBalance[]>('/accounts?includeArchived=true');
    expect(afterAccounts.some((a) => a.id === savings.id)).toBe(false);

    // Surviving Account balance is unchanged because its peer transactions were converted, not deleted
    const checkingAfter = afterAccounts.find((a) => a.id === checkingBefore.id)!;
    expect(checkingAfter.balanceCents).toBe(checkingBefore.balanceCents);

    // No transactions remain for the deleted Account, and all linked peers became normal transactions
    const { transactions: afterTxs } = await reloaded.request<{
      transactions: TransactionDetail[];
      total: number;
    }>('/transactions?limit=500');
    expect(afterTxs.some((t) => t.accountId === savings.id)).toBe(false);

    const afterById = new Map(afterTxs.map((t) => [t.id, t]));
    for (const peerId of expectedConvertedPeerIds) {
      const peer = afterById.get(peerId);
      expect(peer).toBeDefined();
      expect(peer!.isTransfer).toBe(false);
      expect(peer!.transferPeerId).toBeNull();
      expect(peer!.transferPeerAccountId).toBeNull();
    }

    // Invariant: no orphaned half-Transfers remain anywhere
    for (const tx of afterTxs) {
      if (tx.isTransfer) {
        expect(tx.transferPeerId).toBeTruthy();
        const peer = afterById.get(tx.transferPeerId!);
        expect(peer).toBeDefined();
        expect(peer!.isTransfer).toBe(true);
        expect(peer!.transferPeerId).toBe(tx.id);
      }
    }

    // Any recurring items belonging to the deleted Account are also removed
    const recurring = await reloaded.request<RecurringItemDetail[]>('/recurring');
    expect(recurring.some((r) => r.accountId === savings.id)).toBe(false);

    // Deleting a non-existent Account returns 404
    await expect(
      reloaded.request(`/accounts/${savings.id}`, { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('serves 6M and 12M Trends analytics with monthly Cashflow, By-Account overlays, category breakdown, and parameter validation', async () => {
    const storage = createMemoryStorage();
    // Anchor month 2026-02 spans 2025-03..2026-02 (12 months) and 2025-09..2026-02 (6 months)
    const engine = createDemoEngine({ storage, now: () => new Date(2026, 1, 15) });

    // Default query returns 6 months ending at currentMonth (2026-02)
    const trends6 = await engine.request<TrendsResponse>('/reports/trends');
    expect(trends6.months).toBe(6);
    expect(trends6.startMonth).toBe('2025-09');
    expect(trends6.endMonth).toBe('2026-02');
    expect(trends6.monthlyCashflow).toHaveLength(6);
    expect(trends6.monthlyCashflow[0].month).toBe('2025-09');
    expect(trends6.monthlyCashflow[5].month).toBe('2026-02');

    // Explicit 12-month query with endMonth
    const trends12 = await engine.request<TrendsResponse>(
      '/reports/trends?months=12&endMonth=2026-02',
    );
    expect(trends12.months).toBe(12);
    expect(trends12.startMonth).toBe('2025-03');
    expect(trends12.endMonth).toBe('2026-02');
    expect(trends12.monthlyCashflow).toHaveLength(12);

    // Summary totals and averages match monthlyCashflow
    const sumIncome12 = trends12.monthlyCashflow.reduce((acc, m) => acc + m.incomeCents, 0);
    const sumSpent12 = trends12.monthlyCashflow.reduce((acc, m) => acc + m.spentCents, 0);
    expect(trends12.summary.totalIncomeCents).toBe(sumIncome12);
    expect(trends12.summary.totalSpentCents).toBe(sumSpent12);
    expect(trends12.summary.netSavingsCents).toBe(sumIncome12 - sumSpent12);
    expect(trends12.summary.avgMonthlyIncomeCents).toBe(Math.round(sumIncome12 / 12));
    expect(trends12.summary.avgMonthlySpentCents).toBe(Math.round(sumSpent12 / 12));
    expect(trends12.summary.savingsRatePct).toBe(
      Math.round(((sumIncome12 - sumSpent12) / sumIncome12) * 1000) / 10,
    );

    // Category breakdown is sorted descending, includes Uncategorized, and sums to totalSpentCents
    expect(trends12.categoryBreakdown.length).toBeGreaterThan(0);
    for (let i = 1; i < trends12.categoryBreakdown.length; i++) {
      expect(trends12.categoryBreakdown[i - 1].totalSpentCents).toBeGreaterThanOrEqual(
        trends12.categoryBreakdown[i].totalSpentCents,
      );
    }
    expect(trends12.categoryBreakdown.some((c) => c.categoryId === null && c.categoryName === 'Uncategorized')).toBe(true);
    for (const item of trends12.categoryBreakdown) {
      expect(item.monthlySeries).toHaveLength(12);
      expect(item.avgMonthlySpentCents).toBe(Math.round(item.totalSpentCents / 12));
    }

    // By-Account overlays exclude Transfers and sum to overall monthlyCashflow
    expect(trends12.cashflowByAccount.length).toBeGreaterThan(0);
    const accountSumIncome = trends12.cashflowByAccount.reduce((acc, a) => acc + a.totalIncomeCents, 0);
    const accountSumSpent = trends12.cashflowByAccount.reduce((acc, a) => acc + a.totalSpentCents, 0);
    expect(accountSumIncome).toBe(sumIncome12);
    expect(accountSumSpent).toBe(sumSpent12);
    for (const accSeries of trends12.cashflowByAccount) {
      expect(accSeries.monthlySeries).toHaveLength(12);
      expect(accSeries.netSavingsCents).toBe(accSeries.totalIncomeCents - accSeries.totalSpentCents);
      expect(accSeries.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }

    // Invalid parameters return 400
    await expect(engine.request('/reports/trends?months=3')).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.request('/reports/trends?months=6&endMonth=2026-13'),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('includes archived Accounts and archived categories in historical Trends while excluding Transfers', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine = createDemoEngine({ storage, now });

    const beforeTrends = await engine.request<TrendsResponse>(
      '/reports/trends?months=12&endMonth=2026-02',
    );

    // Archive an Account with historical activity (credit card)
    const accounts = await engine.request<AccountWithBalance[]>('/accounts');
    const creditCard = accounts.find((a) => a.type === 'credit_card')!;
    await engine.request<AccountWithBalance>(`/accounts/${creditCard.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isArchived: true }),
    });

    // Also mark a category with historical spending as archived in persisted state
    const topCategorized = beforeTrends.categoryBreakdown.find((c) => c.categoryId !== null)!;
    const rawState = JSON.parse(storage.getItem(DEMO_STORAGE_KEY)!) as DemoState;
    const targetCat = rawState.categories.find((c) => c.id === topCategorized.categoryId)!;
    targetCat.isArchived = true;
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(rawState));

    // Reload engine so it reads the updated state with archived Account and archived category
    const reloaded = createDemoEngine({ storage, now });
    const afterTrends = await reloaded.request<TrendsResponse>(
      '/reports/trends?months=12&endMonth=2026-02',
    );

    // Historical totals remain identical after archiving
    expect(afterTrends.summary).toEqual(beforeTrends.summary);
    expect(afterTrends.monthlyCashflow).toEqual(beforeTrends.monthlyCashflow);

    // Archived Account is still included in By-Account overlay with isArchived: true
    const archivedAccountOverlay = afterTrends.cashflowByAccount.find(
      (a) => a.accountId === creditCard.id,
    );
    expect(archivedAccountOverlay).toBeDefined();
    expect(archivedAccountOverlay!.isArchived).toBe(true);
    expect(archivedAccountOverlay!.totalSpentCents).toBeGreaterThan(0);

    // Archived category is still included in categoryBreakdown with identical totals
    const archivedCatItem = afterTrends.categoryBreakdown.find(
      (c) => c.categoryId === topCategorized.categoryId,
    );
    expect(archivedCatItem).toBeDefined();
    expect(archivedCatItem!.totalSpentCents).toBe(topCategorized.totalSpentCents);

    // Verify Transfers are excluded from Trends totals by comparing against raw non-transfer transactions
    const { transactions } = await reloaded.request<{
      transactions: TransactionDetail[];
      total: number;
    }>('/transactions?limit=500');
    const transfersInWindow = transactions.filter(
      (t) => t.isTransfer && t.date >= '2025-03-01' && t.date <= '2026-02-31',
    );
    expect(transfersInWindow.length).toBeGreaterThan(0);

    const expectedSpent = transactions
      .filter((t) => !t.isTransfer && t.amountCents < 0 && t.date >= '2025-03-01' && t.date <= '2026-02-31')
      .reduce((acc, t) => acc + Math.abs(t.amountCents), 0);
    const expectedIncome = transactions
      .filter((t) => !t.isTransfer && t.amountCents > 0 && t.date >= '2025-03-01' && t.date <= '2026-02-31')
      .reduce((acc, t) => acc + t.amountCents, 0);

    expect(afterTrends.summary.totalSpentCents).toBe(expectedSpent);
    expect(afterTrends.summary.totalIncomeCents).toBe(expectedIncome);
  });

  it('reconciles Cashflow totals across Overview, Budget, and Trends for every month in the 12-month window', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 1, 15);
    const engine = createDemoEngine({ storage, now });

    const trends = await engine.request<TrendsResponse>(
      '/reports/trends?months=12&endMonth=2026-02',
    );
    expect(trends.monthlyCashflow).toHaveLength(12);

    const persistedState = JSON.parse(storage.getItem(DEMO_STORAGE_KEY)!) as DemoState;

    for (const point of trends.monthlyCashflow) {
      const overview = await engine.request<OverviewResponse>(
        `/reports/overview?month=${point.month}`,
      );
      const budget = computeDemoMonthlyBudget(persistedState, point.month);

      expect(overview.summary.incomeCents).toBe(point.incomeCents);
      expect(overview.summary.spentCents).toBe(point.spentCents);
      expect(overview.summary.netCashflowCents).toBe(point.netCents);

      expect(budget.summary.totalIncomeCents).toBe(point.incomeCents);
      expect(budget.summary.totalSpentCents).toBe(point.spentCents);
      expect(budget.summary.totalIncomeCents - budget.summary.totalSpentCents).toBe(
        point.netCents,
      );
    }
  });
});
