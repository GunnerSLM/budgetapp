import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategorizationRuleDetail,
  Category,
  CategoryGroupWithCategories,
  RecurringItemDetail,
  TransactionDetail,
} from '@budgetapp/shared';
import { createDemoEngine } from '../engine';
import { createDemoStore } from '../store';
import type { StorageLike } from '../types';
import { matchDemoImportRecurring, reconcileDemoImportRecurring } from './recurring';

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function createTestEngine() {
  return createDemoEngine({
    storage: createMemoryStorage(),
    now: () => new Date(2026, 1, 15), // 2026-02-15
  });
}

describe('demo Settings: Category Groups & Categories CRUD', () => {
  it('creates, updates, archives, and deletes unreferenced Category Groups and Categories with schema validation and rollover start month defaults', async () => {
    const engine = createTestEngine();

    // Validation error on empty group name
    await expect(
      engine.request('/category-groups', {
        method: 'POST',
        body: JSON.stringify({ name: '   ', kind: 'expense' }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Create Category Group
    const createdGroup = await engine.request<CategoryGroupWithCategories>('/category-groups', {
      method: 'POST',
      body: JSON.stringify({ name: 'Projects', kind: 'expense', sortOrder: 10 }),
    });
    expect(createdGroup.id).toBeTruthy();
    expect(createdGroup.name).toBe('Projects');
    expect(createdGroup.kind).toBe('expense');
    expect(createdGroup.sortOrder).toBe(10);
    expect(createdGroup.categories).toEqual([]);

    // Update Category Group (and empty PATCH no-op)
    const updatedGroup = await engine.request<CategoryGroupWithCategories>(
      `/category-groups/${createdGroup.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Side Projects', sortOrder: 12 }),
      },
    );
    expect(updatedGroup.name).toBe('Side Projects');
    expect(updatedGroup.sortOrder).toBe(12);

    const noopGroup = await engine.request<CategoryGroupWithCategories>(
      `/category-groups/${createdGroup.id}`,
      { method: 'PATCH', body: JSON.stringify({}) },
    );
    expect(noopGroup.name).toBe('Side Projects');

    // Create Category with rolloverEnabled=true defaults rolloverStartMonth to clock month (2026-02)
    const createdCat = await engine.request<Category>('/categories', {
      method: 'POST',
      body: JSON.stringify({
        groupId: createdGroup.id,
        name: 'Hardware',
        defaultMonthlyLimitCents: 12000,
        rolloverEnabled: true,
      }),
    });
    expect(createdCat.groupId).toBe(createdGroup.id);
    expect(createdCat.name).toBe('Hardware');
    expect(createdCat.defaultMonthlyLimitCents).toBe(12000);
    expect(createdCat.rolloverEnabled).toBe(true);
    expect(createdCat.rolloverStartMonth).toBe('2026-02');
    expect(createdCat.isArchived).toBe(false);

    // Reject creating category for unknown groupId (404) or negative limit (400)
    await expect(
      engine.request('/categories', {
        method: 'POST',
        body: JSON.stringify({ groupId: 'grp-missing', name: 'Bad' }),
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      engine.request('/categories', {
        method: 'POST',
        body: JSON.stringify({
          groupId: createdGroup.id,
          name: 'Negative',
          defaultMonthlyLimitCents: -100,
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Archive and unarchive Category
    const archivedCat = await engine.request<Category>(`/categories/${createdCat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isArchived: true, name: 'Hardware & Tools' }),
    });
    expect(archivedCat.isArchived).toBe(true);
    expect(archivedCat.name).toBe('Hardware & Tools');

    const activeGroups = await engine.request<CategoryGroupWithCategories[]>('/categories');
    const activeProjects = activeGroups.find((g) => g.id === createdGroup.id)!;
    expect(activeProjects.categories).toEqual([]);

    const allGroups = await engine.request<CategoryGroupWithCategories[]>(
      '/categories?includeArchived=true',
    );
    const allProjects = allGroups.find((g) => g.id === createdGroup.id)!;
    expect(allProjects.categories).toHaveLength(1);

    // Delete unreferenced Category
    const delCat = await engine.request<{ deleted: true; id: string }>(
      `/categories/${createdCat.id}`,
      { method: 'DELETE' },
    );
    expect(delCat).toEqual({ deleted: true, id: createdCat.id });

    // Delete unreferenced Category Group
    const delGroup = await engine.request<{ deleted: true; id: string }>(
      `/category-groups/${createdGroup.id}`,
      { method: 'DELETE' },
    );
    expect(delGroup).toEqual({ deleted: true, id: createdGroup.id });

    // Deleting missing group or category returns 404
    await expect(
      engine.request(`/categories/${createdCat.id}`, { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      engine.request(`/category-groups/${createdGroup.id}`, { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('returns 409 Conflict when deleting a Category or Category Group referenced by transactions or Category Splits', async () => {
    const engine = createTestEngine();

    // cat-rent is referenced directly by seeded rent transactions
    await expect(
      engine.request('/categories/cat-rent', { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 409 });

    // grp-housing contains cat-rent (direct transactions) -> 409 Conflict
    await expect(
      engine.request('/category-groups/grp-housing', { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 409 });

    // cat-shopping is referenced by seeded Category Splits (Target split transactions) -> 409 Conflict
    await expect(
      engine.request('/categories/cat-shopping', { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 409 });

    // grp-daily contains categories referenced by splits -> 409 Conflict
    await expect(
      engine.request('/category-groups/grp-daily', { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 409 });

    // Verify none of the protected groups/categories were removed
    const groups = await engine.request<CategoryGroupWithCategories[]>(
      '/categories?includeArchived=true',
    );
    expect(groups.some((g) => g.id === 'grp-housing')).toBe(true);
    expect(groups.some((g) => g.id === 'grp-daily')).toBe(true);
    expect(groups.flatMap((g) => g.categories).some((c) => c.id === 'cat-rent')).toBe(true);
    expect(groups.flatMap((g) => g.categories).some((c) => c.id === 'cat-shopping')).toBe(true);
  });
});

describe('demo Settings: Auto-categorization Rules CRUD & /rules/apply', () => {
  it('supports rule CRUD and rejects unsafe regex patterns on POST and PATCH', async () => {
    const engine = createTestEngine();

    const initialRules = await engine.request<CategorizationRuleDetail[]>('/rules');
    expect(initialRules.length).toBeGreaterThanOrEqual(4);
    // Ordered by priority ASC
    for (let i = 1; i < initialRules.length; i++) {
      expect(initialRules[i].priority).toBeGreaterThanOrEqual(initialRules[i - 1].priority);
    }

    // Reject unsafe regexes (nested quantifiers, backreferences, syntax errors) with 400
    for (const badPattern of ['(a+)+$', '(\\w+)\\1', '[unclosed']) {
      await expect(
        engine.request('/rules', {
          method: 'POST',
          body: JSON.stringify({
            matchField: 'payee',
            matchType: 'regex',
            pattern: badPattern,
            assignCategoryId: 'cat-dining',
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });
    }

    // Reject unknown assignCategoryId with 404
    await expect(
      engine.request('/rules', {
        method: 'POST',
        body: JSON.stringify({
          matchField: 'payee',
          matchType: 'contains',
          pattern: 'Powell',
          assignCategoryId: 'cat-nonexistent',
        }),
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Create a safe contains rule (e.g., from Transaction Drawer)
    const created = await engine.request<CategorizationRuleDetail>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: '(a+)+',
        assignCategoryId: 'cat-shopping',
        renamePayee: '  Cleaned Name  ',
        priority: 5,
      }),
    });
    expect(created.assignCategoryName).toBe('Household Goods');
    expect(created.renamePayee).toBe('Cleaned Name');
    expect(created.priority).toBe(5);
    expect(created.isActive).toBe(true);

    // Switching matchType to 'regex' on an unsafe existing pattern must reject with 400
    await expect(
      engine.request(`/rules/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ matchType: 'regex' }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Valid PATCH updates pattern, matchType, and isActive
    const updated = await engine.request<CategorizationRuleDetail>(`/rules/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        matchType: 'regex',
        pattern: '^powell\\s+street',
        isActive: false,
      }),
    });
    expect(updated.matchType).toBe('regex');
    expect(updated.pattern).toBe('^powell\\s+street');
    expect(updated.isActive).toBe(false);

    // Delete rule
    const deleted = await engine.request<{ deleted: true; id: string }>(`/rules/${created.id}`, {
      method: 'DELETE',
    });
    expect(deleted).toEqual({ deleted: true, id: created.id });

    await expect(
      engine.request(`/rules/${created.id}`, { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('applies active rules in priority order to uncategorized transactions via POST /rules/apply', async () => {
    const engine = createTestEngine();

    // Seed has 2 uncategorized transactions in 2026-02:
    // "Powell Street Bookstore" (notes: "Needs category review")
    // "Venmo — Alex Chen" (notes: "Split dinner share")
    // Add a lower-priority rule (priority 50) and a higher-priority rule (priority 5) both matching "Powell"
    await engine.request<CategorizationRuleDetail>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'powell',
        assignCategoryId: 'cat-dining',
        renamePayee: 'Wrong Lower Priority',
        priority: 50,
      }),
    });
    await engine.request<CategorizationRuleDetail>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'regex',
        pattern: '^powell\\s+street\\s+bookstore$',
        assignCategoryId: 'cat-shopping',
        renamePayee: "Powell's Books",
        priority: 5,
      }),
    });
    // Add an inactive rule with highest priority (priority 1) — must be ignored
    await engine.request<CategorizationRuleDetail>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'powell',
        assignCategoryId: 'cat-coffee',
        priority: 1,
        isActive: false,
      }),
    });
    // Add a notes-based rule matching "split dinner"
    await engine.request<CategorizationRuleDetail>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'notes',
        matchType: 'contains',
        pattern: 'split dinner',
        assignCategoryId: 'cat-dining',
        priority: 15,
      }),
    });

    const result = await engine.request<{ updatedCount: number }>('/rules/apply', {
      method: 'POST',
    });
    expect(result.updatedCount).toBe(2);

    // Re-running apply updates 0 transactions since they are now categorized
    const secondRun = await engine.request<{ updatedCount: number }>('/rules/apply', {
      method: 'POST',
    });
    expect(secondRun.updatedCount).toBe(0);

    // Verify higher-priority rule won and notes rule categorized Venmo
    const { transactions } = await engine.request<{
      transactions: TransactionDetail[];
      total: number;
    }>('/transactions?month=2026-02&limit=200');

    const bookstore = transactions.find((t) => t.payee === "Powell's Books");
    expect(bookstore).toBeDefined();
    expect(bookstore!.categoryId).toBe('cat-shopping');

    const venmo = transactions.find((t) => t.payee === 'Venmo — Alex Chen');
    expect(venmo).toBeDefined();
    expect(venmo!.categoryId).toBe('cat-dining');
  });
});

describe('demo Settings: Recurring CRUD, reminder semantics, and auto-matching', () => {
  it('supports recurring CRUD without creating phantom ledger rows and clears recurringItemId on delete', async () => {
    const engine = createTestEngine();

    const beforeTx = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
      '/transactions?limit=500',
    );
    const beforeAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    const checkingBefore = beforeAccounts.find((a) => a.id === 'acc-checking')!;

    // Validation errors: zero amount (400), unknown account (404), unknown category (404)
    await expect(
      engine.request('/recurring', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Bad Bill',
          payeePattern: 'bad',
          accountId: 'acc-checking',
          categoryId: 'cat-utilities',
          amountCents: 0,
          cadence: 'monthly',
          nextDueDate: '2026-02-20',
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine.request('/recurring', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Bad Account',
          payeePattern: 'bad',
          accountId: 'acc-missing',
          categoryId: 'cat-utilities',
          amountCents: -5000,
          cadence: 'monthly',
          nextDueDate: '2026-02-20',
        }),
      }),
    ).rejects.toMatchObject({ status: 404 });

    await expect(
      engine.request('/recurring', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Bad Category',
          payeePattern: 'bad',
          accountId: 'acc-checking',
          categoryId: 'cat-missing',
          amountCents: -5000,
          cadence: 'monthly',
          nextDueDate: '2026-02-20',
        }),
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Create recurring reminder
    const created = await engine.request<RecurringItemDetail>('/recurring', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Water Utility',
        payeePattern: 'city water',
        accountId: 'acc-checking',
        categoryId: 'cat-utilities',
        amountCents: -6200,
        cadence: 'monthly',
        nextDueDate: '2026-02-22',
      }),
    });
    expect(created.id).toBeTruthy();
    expect(created.accountName).toBe('Primary Checking');
    expect(created.categoryName).toBe('Electric & Water');
    expect(created.isActive).toBe(true);

    // Reminder semantics: no phantom ledger rows and account balance unchanged
    const afterCreateTx = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
      '/transactions?limit=500',
    );
    expect(afterCreateTx.total).toBe(beforeTx.total);
    const afterCreateAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    expect(afterCreateAccounts.find((a) => a.id === 'acc-checking')!.balanceCents).toBe(
      checkingBefore.balanceCents,
    );

    // Update recurring item
    const updated = await engine.request<RecurringItemDetail>(`/recurring/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ amountCents: -6500, isActive: false }),
    });
    expect(updated.amountCents).toBe(-6500);
    expect(updated.isActive).toBe(false);

    // Log an occurrence so a transaction references this recurring item, then delete the item
    const logged = await engine.request<{
      transaction: TransactionDetail;
      recurringItem: RecurringItemDetail;
    }>(`/recurring/${created.id}/log`, { method: 'POST', body: '{}' });
    expect(logged.transaction.recurringItemId).toBe(created.id);

    const deleted = await engine.request<{ deleted: true; id: string }>(
      `/recurring/${created.id}`,
      { method: 'DELETE' },
    );
    expect(deleted).toEqual({ deleted: true, id: created.id });

    // Logged transaction remains intact with recurringItemId cleared to null
    const keptTx = await engine.request<TransactionDetail>(
      `/transactions/${logged.transaction.id}`,
    );
    expect(keptTx.recurringItemId).toBeNull();

    // Missing recurring item returns 404
    await expect(
      engine.request(`/recurring/${created.id}`, { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('auto-matches recurring items by Account match, date proximity, sign, and amount tolerance, and reconciles nextDueDate', () => {
    const store = createDemoStore({
      storage: createMemoryStorage(),
      now: () => new Date(2026, 1, 15), // 2026-02-15
    });
    const state = store.getState();

    // Seed has rec-internet: accountId='acc-credit', payeePattern='sonic fiber', amountCents=-7500, cadence='monthly', nextDueDate='2026-02-18'
    // Seed has rec-salary: accountId='acc-checking', payeePattern='northstar labs', amountCents=290000, cadence='biweekly', nextDueDate='2026-02-15'
    const matches = matchDemoImportRecurring(state, [
      // Exact account, within 10-day monthly window, within 15% amount -> matches rec-internet
      {
        accountId: 'acc-credit',
        date: '2026-02-20',
        payee: 'SONIC FIBER BILL PAY',
        amountCents: -7800,
      },
      // Wrong account -> no match
      {
        accountId: 'acc-checking',
        date: '2026-02-18',
        payee: 'SONIC FIBER BILL PAY',
        amountCents: -7500,
      },
      // Outside 10-day monthly window -> no match
      {
        accountId: 'acc-credit',
        date: '2026-01-18',
        payee: 'SONIC FIBER BILL PAY',
        amountCents: -7500,
      },
      // Amount differs by > 15% -> no match
      {
        accountId: 'acc-credit',
        date: '2026-02-18',
        payee: 'SONIC FIBER BILL PAY',
        amountCents: -12000,
      },
      // Biweekly within 6-day window -> matches rec-salary
      {
        accountId: 'acc-checking',
        date: '2026-02-19',
        payee: 'Northstar Labs Direct Deposit',
        amountCents: 290000,
      },
      // Biweekly outside 6-day window (7 days away) -> no match
      {
        accountId: 'acc-checking',
        date: '2026-02-22',
        payee: 'Northstar Labs Direct Deposit',
        amountCents: 290000,
      },
    ]);

    expect(matches[0]).toEqual({
      id: 'rec-internet',
      name: 'Sonic Fiber Internet',
      categoryId: 'cat-internet',
    });
    expect(matches[1]).toBeNull();
    expect(matches[2]).toBeNull();
    expect(matches[3]).toBeNull();
    expect(matches[4]).toEqual({
      id: 'rec-salary',
      name: 'Northstar Labs Payroll',
      categoryId: 'cat-salary',
    });
    expect(matches[5]).toBeNull();

    // Reconciling advances nextDueDate for matched in-window rows and ignores out-of-window rows
    reconcileDemoImportRecurring(state, [
      { date: '2026-02-20', recurringItemId: 'rec-internet' },
      { date: '2025-11-15', recurringItemId: 'rec-salary' },
    ]);

    const internet = state.recurringItems.find((r) => r.id === 'rec-internet')!;
    expect(internet.nextDueDate).toBe('2026-03-18');
    const salary = state.recurringItems.find((r) => r.id === 'rec-salary')!;
    expect(salary.nextDueDate).toBe('2026-02-15');
  });
});
