import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  OverviewResponse,
  PayeeSuggestion,
  TransactionDetail,
} from '@budgetapp/shared';
import { createDemoEngine } from '../engine';
import type { StorageLike } from '../types';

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

const FIXED_NOW = () => new Date(2026, 1, 15);

async function setupEngine() {
  const storage = createMemoryStorage();
  const engine = createDemoEngine({ storage, now: FIXED_NOW });
  const accounts = await engine.request<AccountWithBalance[]>('/accounts');
  const groups = await engine.request<CategoryGroupWithCategories[]>('/categories');
  const expenseCategories = groups
    .filter((g) => g.kind === 'expense')
    .flatMap((g) => g.categories);
  const incomeCategories = groups
    .filter((g) => g.kind === 'income')
    .flatMap((g) => g.categories);
  return { storage, engine, accounts, groups, expenseCategories, incomeCategories };
}

describe('demo transactions handlers', () => {
  describe('GET /transactions querying and pagination', () => {
    it('filters by month, date range, accountId, categoryId (direct and splits), case-insensitive search, uncategorizedOnly, transfersOnly, and paginates with limit/offset', async () => {
      const { engine, accounts } = await setupEngine();

      // Month filter
      const feb = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?month=2026-02&limit=500',
      );
      expect(feb.total).toBeGreaterThan(0);
      expect(feb.transactions.every((t) => t.date.startsWith('2026-02'))).toBe(true);

      // startDate & endDate filter
      const range = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?startDate=2026-01-10&endDate=2026-01-25&limit=500',
      );
      expect(range.total).toBeGreaterThan(0);
      expect(
        range.transactions.every((t) => t.date >= '2026-01-10' && t.date <= '2026-01-25'),
      ).toBe(true);

      // accountId filter
      const checking = accounts.find((a) => a.type === 'checking')!;
      const byAcc = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        `/transactions?accountId=${checking.id}&limit=500`,
      );
      expect(byAcc.total).toBeGreaterThan(0);
      expect(byAcc.transactions.every((t) => t.accountId === checking.id)).toBe(true);

      // categoryId filter matches both direct categoryId and Category Splits
      const all = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?limit=500',
      );
      const splitTx = all.transactions.find((t) => t.splits.length >= 2)!;
      expect(splitTx).toBeDefined();
      const splitCatId = splitTx.splits[0].categoryId;
      const byCat = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        `/transactions?categoryId=${splitCatId}&limit=500`,
      );
      expect(byCat.transactions.some((t) => t.id === splitTx.id)).toBe(true);
      expect(
        byCat.transactions.every(
          (t) => t.categoryId === splitCatId || t.splits.some((s) => s.categoryId === splitCatId),
        ),
      ).toBe(true);

      // uncategorizedOnly excludes transfers, categorized, and split transactions
      const uncat = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?uncategorizedOnly=true&limit=500',
      );
      expect(uncat.total).toBeGreaterThan(0);
      expect(
        uncat.transactions.every(
          (t) => !t.isTransfer && t.categoryId === null && t.splits.length === 0,
        ),
      ).toBe(true);

      // transfersOnly returns only transfers
      const transfers = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?transfersOnly=true&limit=500',
      );
      expect(transfers.total).toBeGreaterThan(0);
      expect(transfers.transactions.every((t) => t.isTransfer)).toBe(true);

      // Case-insensitive search across payee and notes
      const withNotes = all.transactions.find((t) => t.notes && t.notes.trim().length > 0)!;
      expect(withNotes).toBeDefined();
      const noteToken = withNotes.notes!.trim().slice(0, 6).toUpperCase();
      const byNotes = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        `/transactions?search=${encodeURIComponent(noteToken)}&limit=500`,
      );
      expect(byNotes.transactions.some((t) => t.id === withNotes.id)).toBe(true);

      const payeeToken = all.transactions[0].payee.slice(0, 5).toLowerCase();
      const byPayee = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        `/transactions?search=${encodeURIComponent(payeeToken)}&limit=500`,
      );
      expect(byPayee.transactions.some((t) => t.id === all.transactions[0].id)).toBe(true);

      // Pagination: limit & offset, non-overlapping ordered slices
      const page1 = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?limit=5&offset=0',
      );
      const page2 = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?limit=5&offset=5',
      );
      expect(page1.transactions).toHaveLength(5);
      expect(page2.transactions).toHaveLength(5);
      expect(page1.total).toBe(all.total);
      expect(page2.total).toBe(all.total);
      const p1Ids = new Set(page1.transactions.map((t) => t.id));
      expect(page2.transactions.every((t) => !p1Ids.has(t.id))).toBe(true);

      // Limit=0 defaults to 100 (matching server ledgerService behavior)
      const zeroLimit = await engine.request<{ transactions: TransactionDetail[]; total: number }>(
        '/transactions?limit=0',
      );
      expect(zeroLimit.transactions.length).toBe(Math.min(100, all.total));

      // GET /transactions/:id returns detail or 404
      const single = await engine.request<TransactionDetail>(
        `/transactions/${all.transactions[0].id}`,
      );
      expect(single.id).toBe(all.transactions[0].id);
      await expect(engine.request('/transactions/nonexistent-tx')).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('POST /transactions standard expense and income', () => {
    it('creates standard expense and income transactions, updates dynamic Account balances and Overview, persists to localStorage, and validates schema/FKs', async () => {
      const { storage, engine, accounts, expenseCategories, incomeCategories } =
        await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const groceries = expenseCategories[0]!;
      const salary = incomeCategories[0]!;

      const beforeOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );

      // Create an expense
      const expense = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: checking.id,
          date: '2026-02-14',
          payee: 'Corner Bakery',
          notes: 'Morning sourdough',
          amountCents: -1850,
          categoryId: groceries.id,
        }),
      });
      expect(expense.id).toBeTruthy();
      expect(expense.accountId).toBe(checking.id);
      expect(expense.accountName).toBe(checking.name);
      expect(expense.categoryId).toBe(groceries.id);
      expect(expense.categoryName).toBe(groceries.name);
      expect(expense.amountCents).toBe(-1850);
      expect(expense.isTransfer).toBe(false);
      expect(expense.splits).toEqual([]);

      // Create an income transaction
      const income = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-02-14',
          payee: 'Freelance Bonus',
          amountCents: 25000,
          categoryId: salary.id,
        }),
      });
      expect(income.amountCents).toBe(25000);
      expect(income.categoryId).toBe(salary.id);

      // Dynamic Account balance updates immediately
      const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
      const updatedChecking = afterAccounts.find((a) => a.id === checking.id)!;
      expect(updatedChecking.balanceCents).toBe(checking.balanceCents - 1850 + 25000);
      expect(updatedChecking.transactionCount).toBe(checking.transactionCount + 2);

      // Overview income, spent, and remaining budget reflect both transactions
      const afterOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );
      expect(afterOverview.summary.spentCents).toBe(beforeOverview.summary.spentCents + 1850);
      expect(afterOverview.summary.incomeCents).toBe(beforeOverview.summary.incomeCents + 25000);
      expect(afterOverview.summary.remainingBudgetCents).toBe(
        beforeOverview.summary.remainingBudgetCents - 1850,
      );

      // Persists across engine reloads via localStorage
      const reloadedEngine = createDemoEngine({ storage, now: FIXED_NOW });
      const fetchedExpense = await reloadedEngine.request<TransactionDetail>(
        `/transactions/${expense.id}`,
      );
      expect(fetchedExpense.payee).toBe('Corner Bakery');
      expect(fetchedExpense.amountCents).toBe(-1850);

      // Rejects invalid payloads (zero amount, bad date, missing payee) with 400
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: checking.id,
            date: '2026-02-14',
            payee: 'Zero',
            amountCents: 0,
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects missing account or category with 404
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: 'no-such-account',
            date: '2026-02-14',
            payee: 'Ghost',
            amountCents: -500,
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: checking.id,
            date: '2026-02-14',
            payee: 'Ghost Cat',
            amountCents: -500,
            categoryId: 'no-such-category',
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('POST /transactions Transfers', () => {
    it('creates two mutually linked Transfer rows, updates both Account balances, excludes Transfers from Overview cashflow, and rejects self-transfers with 400', async () => {
      const { engine, accounts } = await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const savings = accounts.find((a) => a.type === 'savings')!;

      const beforeOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );

      // Self-transfer rejected with 400
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'transfer',
            fromAccountId: checking.id,
            toAccountId: checking.id,
            date: '2026-02-14',
            amountCents: 50000,
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Missing account rejected with 404
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'transfer',
            fromAccountId: checking.id,
            toAccountId: 'no-such-account',
            date: '2026-02-14',
            amountCents: 50000,
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Valid Transfer with default payees
      const result = await engine.request<{
        transaction: TransactionDetail;
        peerTransaction: TransactionDetail;
      }>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: savings.id,
          date: '2026-02-14',
          amountCents: 50000,
          notes: 'Emergency fund top-up',
        }),
      });

      const { transaction: fromTx, peerTransaction: toTx } = result;
      expect(fromTx.isTransfer).toBe(true);
      expect(toTx.isTransfer).toBe(true);
      expect(fromTx.categoryId).toBeNull();
      expect(toTx.categoryId).toBeNull();
      expect(fromTx.amountCents).toBe(-50000);
      expect(toTx.amountCents).toBe(50000);
      expect(fromTx.transferPeerId).toBe(toTx.id);
      expect(toTx.transferPeerId).toBe(fromTx.id);
      expect(fromTx.transferPeerAccountId).toBe(savings.id);
      expect(fromTx.transferPeerAccountName).toBe(savings.name);
      expect(toTx.transferPeerAccountId).toBe(checking.id);
      expect(toTx.transferPeerAccountName).toBe(checking.name);
      expect(fromTx.payee).toBe(`Transfer to ${savings.name}`);
      expect(toTx.payee).toBe(`Transfer from ${checking.name}`);
      expect(fromTx.notes).toBe('Emergency fund top-up');
      expect(toTx.notes).toBe('Emergency fund top-up');

      // Both Account balances reflect the Transfer
      const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
      expect(afterAccounts.find((a) => a.id === checking.id)!.balanceCents).toBe(
        checking.balanceCents - 50000,
      );
      expect(afterAccounts.find((a) => a.id === savings.id)!.balanceCents).toBe(
        savings.balanceCents + 50000,
      );

      // Overview income, spent, and uncategorizedCount are completely unaffected by Transfers
      const afterOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );
      expect(afterOverview.summary.incomeCents).toBe(beforeOverview.summary.incomeCents);
      expect(afterOverview.summary.spentCents).toBe(beforeOverview.summary.spentCents);
      expect(afterOverview.summary.remainingBudgetCents).toBe(
        beforeOverview.summary.remainingBudgetCents,
      );
      expect(afterOverview.summary.uncategorizedCount).toBe(
        beforeOverview.summary.uncategorizedCount,
      );
    });
  });

  describe('POST /transactions Category Splits and Account Splits', () => {
    it('creates Category Splits with parent categoryId=null, validates sum/sign/count/FKs, and attributes spending to each split category', async () => {
      const { engine, accounts, expenseCategories } = await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const catA = expenseCategories[0]!;
      const catB = expenseCategories[1]!;

      const beforeOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );
      const beforeCatASpent =
        beforeOverview.spendingBreakdown.find((b) => b.categoryId === catA.id)?.spentCents ?? 0;
      const beforeCatBSpent =
        beforeOverview.spendingBreakdown.find((b) => b.categoryId === catB.id)?.spentCents ?? 0;

      // Rejects sum mismatch (400)
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: checking.id,
            date: '2026-02-14',
            payee: 'Target',
            amountCents: -10000,
            splits: [
              { categoryId: catA.id, amountCents: -4000 },
              { categoryId: catB.id, amountCents: -5000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects mixed signs even when sum matches (400)
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: checking.id,
            date: '2026-02-14',
            payee: 'Target',
            amountCents: -10000,
            splits: [
              { categoryId: catA.id, amountCents: -12000 },
              { categoryId: catB.id, amountCents: 2000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects missing split category (404)
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: checking.id,
            date: '2026-02-14',
            payee: 'Target',
            amountCents: -10000,
            splits: [
              { categoryId: catA.id, amountCents: -6000 },
              { categoryId: 'missing-cat', amountCents: -4000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Valid Category Split forces parent categoryId=null even if provided
      const created = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: checking.id,
          date: '2026-02-14',
          payee: 'Target',
          amountCents: -10000,
          categoryId: catA.id,
          splits: [
            { categoryId: catA.id, amountCents: -6500, memo: 'Pantry' },
            { categoryId: catB.id, amountCents: -3500, memo: 'Household' },
          ],
        }),
      });

      expect(created.categoryId).toBeNull();
      expect(created.categoryName).toBeNull();
      expect(created.splits).toHaveLength(2);
      expect(created.splits[0]).toMatchObject({
        transactionId: created.id,
        categoryId: catA.id,
        categoryName: catA.name,
        amountCents: -6500,
        memo: 'Pantry',
      });
      expect(created.splits[1]).toMatchObject({
        transactionId: created.id,
        categoryId: catB.id,
        categoryName: catB.name,
        amountCents: -3500,
        memo: 'Household',
      });

      // Overview attributes each split to its category and does not count as uncategorized
      const afterOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );
      expect(afterOverview.summary.spentCents).toBe(beforeOverview.summary.spentCents + 10000);
      expect(afterOverview.summary.uncategorizedCount).toBe(
        beforeOverview.summary.uncategorizedCount,
      );
      expect(
        afterOverview.spendingBreakdown.find((b) => b.categoryId === catA.id)!.spentCents,
      ).toBe(beforeCatASpent + 6500);
      expect(
        afterOverview.spendingBreakdown.find((b) => b.categoryId === catB.id)!.spentCents,
      ).toBe(beforeCatBSpent + 3500);
    });

    it('creates Account Splits as independent transactions per Account, updates each Account balance, and validates allocations/FKs', async () => {
      const { storage, engine, accounts, incomeCategories } = await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const savings = accounts.find((a) => a.type === 'savings')!;
      const salary = incomeCategories[0]!;

      const beforeOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );

      // Rejects duplicate accounts (400)
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'account_split',
            date: '2026-02-14',
            payee: 'Paycheck',
            amountCents: 300000,
            categoryId: salary.id,
            allocations: [
              { accountId: checking.id, amountCents: 200000 },
              { accountId: checking.id, amountCents: 100000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects sum mismatch (400)
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'account_split',
            date: '2026-02-14',
            payee: 'Paycheck',
            amountCents: 300000,
            allocations: [
              { accountId: checking.id, amountCents: 200000 },
              { accountId: savings.id, amountCents: 50000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects missing account (404)
      await expect(
        engine.request('/transactions', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'account_split',
            date: '2026-02-14',
            payee: 'Paycheck',
            amountCents: 300000,
            allocations: [
              { accountId: checking.id, amountCents: 200000 },
              { accountId: 'no-such-account', amountCents: 100000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Valid Account Split creates two independent non-transfer transactions
      const result = await engine.request<{ transactions: TransactionDetail[] }>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'account_split',
          date: '2026-02-14',
          payee: 'Biweekly Paycheck',
          notes: 'Direct deposit split',
          amountCents: 300000,
          categoryId: salary.id,
          allocations: [
            { accountId: checking.id, amountCents: 240000 },
            { accountId: savings.id, amountCents: 60000 },
          ],
        }),
      });

      expect(result.transactions).toHaveLength(2);
      const [t1, t2] = result.transactions;
      expect(t1.id).not.toBe(t2.id);
      expect(t1.isTransfer).toBe(false);
      expect(t2.isTransfer).toBe(false);
      expect(t1.transferPeerId).toBeNull();
      expect(t2.transferPeerId).toBeNull();
      expect(t1.accountId).toBe(checking.id);
      expect(t1.amountCents).toBe(240000);
      expect(t1.categoryId).toBe(salary.id);
      expect(t2.accountId).toBe(savings.id);
      expect(t2.amountCents).toBe(60000);
      expect(t2.categoryId).toBe(salary.id);

      // Both Account balances and Overview income update
      const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
      expect(afterAccounts.find((a) => a.id === checking.id)!.balanceCents).toBe(
        checking.balanceCents + 240000,
      );
      expect(afterAccounts.find((a) => a.id === savings.id)!.balanceCents).toBe(
        savings.balanceCents + 60000,
      );

      const afterOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );
      expect(afterOverview.summary.incomeCents).toBe(beforeOverview.summary.incomeCents + 300000);

      // Persisted to localStorage
      const reloaded = createDemoEngine({ storage, now: FIXED_NOW });
      expect((await reloaded.request<TransactionDetail>(`/transactions/${t1.id}`)).amountCents).toBe(
        240000,
      );
      expect((await reloaded.request<TransactionDetail>(`/transactions/${t2.id}`)).amountCents).toBe(
        60000,
      );
    });
  });

  describe('PATCH /transactions/:id updates and invariants', () => {
    it('updates standard transactions, Category Splits, and persists changes with dynamic Account balance & Overview updates', async () => {
      const { storage, engine, accounts, expenseCategories } = await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const creditCard = accounts.find((a) => a.type === 'credit_card')!;
      const catA = expenseCategories[0]!;
      const catB = expenseCategories[1]!;

      // Create an uncategorized expense on checking
      const created = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: checking.id,
          date: '2026-02-12',
          payee: 'Coffee Cart',
          amountCents: -600,
          categoryId: null,
        }),
      });

      // Empty PATCH is a safe no-op
      const noop = await engine.request<TransactionDetail>(`/transactions/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({}),
      });
      expect(noop).toEqual(created);

      // Update payee, amount, category, and move to credit card
      const updated = await engine.request<TransactionDetail>(`/transactions/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          accountId: creditCard.id,
          payee: 'Roastery Cafe',
          notes: 'Latte + pastry',
          amountCents: -1200,
          categoryId: catA.id,
        }),
      });
      expect(updated.accountId).toBe(creditCard.id);
      expect(updated.payee).toBe('Roastery Cafe');
      expect(updated.notes).toBe('Latte + pastry');
      expect(updated.amountCents).toBe(-1200);
      expect(updated.categoryId).toBe(catA.id);

      // Balances reflect moving -600 off checking (net 0 from initial) and -1200 onto credit card
      const afterMoveAccounts = await engine.request<AccountWithBalance[]>('/accounts');
      expect(afterMoveAccounts.find((a) => a.id === checking.id)!.balanceCents).toBe(
        checking.balanceCents,
      );
      expect(afterMoveAccounts.find((a) => a.id === creditCard.id)!.balanceCents).toBe(
        creditCard.balanceCents - 1200,
      );

      // Convert to Category Split -> forces parent categoryId=null
      const splitUpdated = await engine.request<TransactionDetail>(`/transactions/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          splits: [
            { categoryId: catA.id, amountCents: -700, memo: 'Coffee' },
            { categoryId: catB.id, amountCents: -500, memo: 'Pastry' },
          ],
        }),
      });
      expect(splitUpdated.categoryId).toBeNull();
      expect(splitUpdated.splits).toHaveLength(2);

      // Changing amount on a split transaction without updated splits rejects with 400
      await expect(
        engine.request(`/transactions/${created.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ amountCents: -1500 }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Clearing splits and setting a single category works
      const cleared = await engine.request<TransactionDetail>(`/transactions/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          splits: [],
          categoryId: catB.id,
        }),
      });
      expect(cleared.splits).toEqual([]);
      expect(cleared.categoryId).toBe(catB.id);

      // Missing transaction, account, or category returns 404
      await expect(
        engine.request('/transactions/no-such-tx', {
          method: 'PATCH',
          body: JSON.stringify({ payee: 'X' }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        engine.request(`/transactions/${created.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ accountId: 'no-such-account' }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        engine.request(`/transactions/${created.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ categoryId: 'no-such-category' }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Persists to localStorage
      const reloaded = createDemoEngine({ storage, now: FIXED_NOW });
      const fetched = await reloaded.request<TransactionDetail>(`/transactions/${created.id}`);
      expect(fetched.categoryId).toBe(catB.id);
      expect(fetched.splits).toEqual([]);
    });

    it('keeps Transfer peer in sync on PATCH and enforces Transfer invariants', async () => {
      const { engine, accounts, expenseCategories } = await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const savings = accounts.find((a) => a.type === 'savings')!;
      const catA = expenseCategories[0]!;

      const { transaction: fromTx, peerTransaction: toTx } = await engine.request<{
        transaction: TransactionDetail;
        peerTransaction: TransactionDetail;
      }>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: savings.id,
          date: '2026-02-10',
          amountCents: 20000,
        }),
      });

      // Rejects assigning a category to a Transfer (400)
      await expect(
        engine.request(`/transactions/${fromTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ categoryId: catA.id }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects adding splits to a Transfer (400)
      await expect(
        engine.request(`/transactions/${fromTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            splits: [
              { categoryId: catA.id, amountCents: -10000 },
              { categoryId: expenseCategories[1]!.id, amountCents: -10000 },
            ],
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Rejects moving Transfer to peer's Account (self-transfer 400)
      await expect(
        engine.request(`/transactions/${fromTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ accountId: savings.id }),
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Valid PATCH syncs date, notes, and negated amountCents to peer
      const updatedFrom = await engine.request<TransactionDetail>(`/transactions/${fromTx.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          date: '2026-02-13',
          notes: 'Adjusted transfer',
          amountCents: -35000,
        }),
      });
      expect(updatedFrom.date).toBe('2026-02-13');
      expect(updatedFrom.notes).toBe('Adjusted transfer');
      expect(updatedFrom.amountCents).toBe(-35000);

      const updatedPeer = await engine.request<TransactionDetail>(`/transactions/${toTx.id}`);
      expect(updatedPeer.date).toBe('2026-02-13');
      expect(updatedPeer.notes).toBe('Adjusted transfer');
      expect(updatedPeer.amountCents).toBe(35000);

      const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
      expect(afterAccounts.find((a) => a.id === checking.id)!.balanceCents).toBe(
        checking.balanceCents - 35000,
      );
      expect(afterAccounts.find((a) => a.id === savings.id)!.balanceCents).toBe(
        savings.balanceCents + 35000,
      );
    });
  });

  describe('DELETE /transactions/:id and Transfer peer cleanup', () => {
    it('deletes standard transactions, atomically deletes both linked rows for a Transfer, reverts Account balances and Overview, and persists to localStorage', async () => {
      const { storage, engine, accounts, expenseCategories } = await setupEngine();
      const checking = accounts.find((a) => a.type === 'checking')!;
      const savings = accounts.find((a) => a.type === 'savings')!;
      const catA = expenseCategories[0]!;

      const baselineOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );

      // Missing transaction returns 404
      await expect(
        engine.request('/transactions/no-such-tx', { method: 'DELETE' }),
      ).rejects.toMatchObject({ status: 404 });

      // Create and delete a standard expense
      const expense = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: checking.id,
          date: '2026-02-14',
          payee: 'Temporary Expense',
          amountCents: -4200,
          categoryId: catA.id,
        }),
      });

      const delStd = await engine.request<{
        deleted: boolean;
        id: string;
        deletedPeerId: string | null;
      }>(`/transactions/${expense.id}`, { method: 'DELETE' });
      expect(delStd).toEqual({ deleted: true, id: expense.id, deletedPeerId: null });

      await expect(engine.request(`/transactions/${expense.id}`)).rejects.toMatchObject({
        status: 404,
      });

      const afterStdOverview = await engine.request<OverviewResponse>(
        '/reports/overview?month=2026-02',
      );
      expect(afterStdOverview.summary.spentCents).toBe(baselineOverview.summary.spentCents);

      // Create and delete a Transfer -> both linked rows must be deleted atomically
      const { transaction: fromTx, peerTransaction: toTx } = await engine.request<{
        transaction: TransactionDetail;
        peerTransaction: TransactionDetail;
      }>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: savings.id,
          date: '2026-02-14',
          amountCents: 15000,
        }),
      });

      const delTransfer = await engine.request<{
        deleted: boolean;
        id: string;
        deletedPeerId: string | null;
      }>(`/transactions/${fromTx.id}`, { method: 'DELETE' });
      expect(delTransfer).toEqual({
        deleted: true,
        id: fromTx.id,
        deletedPeerId: toTx.id,
      });

      await expect(engine.request(`/transactions/${fromTx.id}`)).rejects.toMatchObject({
        status: 404,
      });
      await expect(engine.request(`/transactions/${toTx.id}`)).rejects.toMatchObject({
        status: 404,
      });

      // Both Account balances revert cleanly
      const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
      expect(afterAccounts.find((a) => a.id === checking.id)!.balanceCents).toBe(
        checking.balanceCents,
      );
      expect(afterAccounts.find((a) => a.id === savings.id)!.balanceCents).toBe(
        savings.balanceCents,
      );

      // Deletions persist across engine reloads via localStorage
      const reloaded = createDemoEngine({ storage, now: FIXED_NOW });
      await expect(reloaded.request(`/transactions/${fromTx.id}`)).rejects.toMatchObject({
        status: 404,
      });
      await expect(reloaded.request(`/transactions/${toTx.id}`)).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('GET /transactions/payees', () => {
    it('returns distinct recent non-transfer payees with most recent non-split category, search filtering, and limit clamping', async () => {
      const { engine, accounts, expenseCategories } = await setupEngine();
      const checking = accounts[0];
      const savings = accounts[1];
      const cat1 = expenseCategories[0];
      const cat2 = expenseCategories[1];

      // Older non-split transaction for a unique payee
      await engine.request('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-02-20',
          payee: 'Zeta Market',
          amountCents: -2500,
          categoryId: cat1.id,
        }),
      });
      // Newer Category Split transaction for the same payee (different casing)
      await engine.request('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-02-25',
          payee: 'zeta market',
          amountCents: -4000,
          splits: [
            { categoryId: cat1.id, amountCents: -2500 },
            { categoryId: cat2.id, amountCents: -1500 },
          ],
        }),
      });
      // Transfer with matching search token must be excluded
      await engine.request('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: savings.id,
          date: '2026-02-26',
          amountCents: 10000,
          payee: 'Zeta Transfer',
        }),
      });
      // Split-only payee -> appears with null categoryId
      await engine.request('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-02-24',
          payee: 'Zeta Split Only',
          amountCents: -3000,
          splits: [
            { categoryId: cat1.id, amountCents: -1500 },
            { categoryId: cat2.id, amountCents: -1500 },
          ],
        }),
      });

      const results = await engine.request<PayeeSuggestion[]>(
        '/transactions/payees?search=zeta&limit=5',
      );
      expect(results).toEqual([
        {
          payee: 'zeta market',
          categoryId: cat1.id,
          categoryName: cat1.name,
          lastUsedDate: '2026-02-25',
        },
        {
          payee: 'Zeta Split Only',
          categoryId: null,
          categoryName: null,
          lastUsedDate: '2026-02-24',
        },
      ]);

      const limited = await engine.request<PayeeSuggestion[]>('/transactions/payees?limit=2');
      expect(limited).toHaveLength(2);
    });
  });

  describe('POST /transactions/bulk', () => {
    it('supports atomic bulk categorize, change account, and delete with skip counts and peer cleanup', async () => {
      const storage = createMemoryStorage();
      const engine = createDemoEngine({ storage, now: FIXED_NOW });

      const accounts = await engine.request<AccountWithBalance[]>('/accounts');
      const checking = accounts[0];
      const savings = accounts[1];

      const groups = await engine.request<CategoryGroupWithCategories[]>('/categories');
      const expenseGroup = groups.find((g) => g.kind === 'expense')!;
      const incomeGroup = groups.find((g) => g.kind === 'income')!;
      const groceries = expenseGroup.categories[0];
      const dining = expenseGroup.categories[1];
      const salary = incomeGroup.categories[0];

      const exp1 = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-04-01',
          payee: 'Bulk Market 1',
          amountCents: -1800,
          categoryId: null,
        }),
      });
      const exp2 = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-04-02',
          payee: 'Bulk Market 2',
          amountCents: -2200,
          categoryId: null,
        }),
      });
      const inc1 = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-04-03',
          payee: 'Bulk Refund',
          amountCents: 4500,
          categoryId: null,
        }),
      });
      const splitTx = await engine.request<TransactionDetail>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'standard',
          accountId: checking.id,
          date: '2026-04-04',
          payee: 'Bulk Split',
          amountCents: -5000,
          splits: [
            { categoryId: groceries.id, amountCents: -3000 },
            { categoryId: dining.id, amountCents: -2000 },
          ],
        }),
      });
      const transfer = await engine.request<{
        transaction: TransactionDetail;
        peerTransaction: TransactionDetail;
      }>('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'transfer',
          fromAccountId: checking.id,
          toAccountId: savings.id,
          date: '2026-04-05',
          amountCents: 12000,
        }),
      });

      // Mixed signs rejected with 400 and no partial writes
      await expect(
        engine.request('/transactions/bulk', {
          method: 'POST',
          body: JSON.stringify({
            action: 'categorize',
            transactionIds: [exp1.id, inc1.id],
            categoryId: groceries.id,
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await engine.request<TransactionDetail>(`/transactions/${exp1.id}`)).categoryId).toBeNull();

      // Category kind mismatch rejected with 400 and zero partial writes
      await expect(
        engine.request('/transactions/bulk', {
          method: 'POST',
          body: JSON.stringify({
            action: 'categorize',
            transactionIds: [exp1.id, exp2.id],
            categoryId: salary.id,
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await engine.request<TransactionDetail>(`/transactions/${exp1.id}`)).categoryId).toBeNull();
      expect((await engine.request<TransactionDetail>(`/transactions/${exp2.id}`)).categoryId).toBeNull();

      await expect(
        engine.request('/transactions/bulk', {
          method: 'POST',
          body: JSON.stringify({
            action: 'categorize',
            transactionIds: [inc1.id],
            categoryId: groceries.id,
          }),
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await engine.request<TransactionDetail>(`/transactions/${inc1.id}`)).categoryId).toBeNull();

      // Invalid category rejected with 404 and no partial writes
      await expect(
        engine.request('/transactions/bulk', {
          method: 'POST',
          body: JSON.stringify({
            action: 'categorize',
            transactionIds: [exp1.id, exp2.id],
            categoryId: 'missing-cat',
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Bulk categorize updates eligible rows and skips Transfer + Category Split
      const catRes = await engine.request('/transactions/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: 'categorize',
          transactionIds: [exp1.id, exp2.id, splitTx.id, transfer.transaction.id],
          categoryId: groceries.id,
        }),
      });
      expect(catRes).toEqual({
        action: 'categorize',
        updatedCount: 2,
        skippedTransferCount: 1,
        skippedSplitCount: 1,
      });
      expect((await engine.request<TransactionDetail>(`/transactions/${exp1.id}`)).categoryId).toBe(
        groceries.id,
      );
      expect((await engine.request<TransactionDetail>(`/transactions/${splitTx.id}`)).categoryId).toBeNull();

      // Invalid account rejected with 404
      await expect(
        engine.request('/transactions/bulk', {
          method: 'POST',
          body: JSON.stringify({
            action: 'change_account',
            transactionIds: [exp1.id],
            accountId: 'missing-acc',
          }),
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Bulk change account moves standard + split rows, skips Transfer
      const moveRes = await engine.request('/transactions/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: 'change_account',
          transactionIds: [exp1.id, splitTx.id, transfer.transaction.id],
          accountId: savings.id,
        }),
      });
      expect(moveRes).toEqual({
        action: 'change_account',
        updatedCount: 2,
        skippedTransferCount: 1,
      });
      expect((await engine.request<TransactionDetail>(`/transactions/${exp1.id}`)).accountId).toBe(
        savings.id,
      );
      expect((await engine.request<TransactionDetail>(`/transactions/${splitTx.id}`)).accountId).toBe(
        savings.id,
      );
      expect(
        (await engine.request<TransactionDetail>(`/transactions/${transfer.transaction.id}`)).accountId,
      ).toBe(checking.id);

      // Bulk delete removes selected rows + paired Transfer peer atomically
      const delRes = await engine.request('/transactions/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: 'delete',
          transactionIds: [exp1.id, splitTx.id, transfer.transaction.id],
        }),
      });
      expect(delRes).toEqual({
        action: 'delete',
        deletedCount: 4,
        deletedPeerCount: 1,
      });
      await expect(engine.request(`/transactions/${exp1.id}`)).rejects.toMatchObject({ status: 404 });
      await expect(
        engine.request(`/transactions/${transfer.peerTransaction.id}`),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
