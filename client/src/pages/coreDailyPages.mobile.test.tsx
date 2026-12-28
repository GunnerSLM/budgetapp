import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  MonthlyBudgetResponse,
  OverviewResponse,
  Settings,
  TransactionDetail,
} from '@budgetapp/shared';
import { ToastProvider } from '../components/ToastProvider';
import { SplitEditor } from '../components/SplitEditor';
import { TransactionDrawer } from '../components/TransactionDrawer';
import { BudgetPage } from './BudgetPage';
import { OverviewPage } from './OverviewPage';
import { TransactionsPage } from './TransactionsPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-1',
    name: 'Checking',
    type: 'checking',
    openingBalanceCents: 150000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    balanceCents: 150000,
    lastTransactionDate: '2026-03-10',
    transactionCount: 2,
  },
];

const sampleTransactions: TransactionDetail[] = [
  {
    id: 'tx-1',
    accountId: 'acc-1',
    accountName: 'Checking',
    date: '2026-03-10',
    payee: 'Trader Joes Market',
    amountCents: -8450,
    categoryId: null,
    categoryName: null,
    notes: 'Weekly groceries and household items',
    isTransfer: false,
    transferPeerId: null,
    transferPeerAccountId: null,
    transferPeerAccountName: null,
    recurringItemId: null,
    createdAt: '2026-03-10T12:00:00.000Z',
    updatedAt: '2026-03-10T12:00:00.000Z',
    splits: [
      { id: 'sp-1', transactionId: 'tx-1', categoryId: 'cat-1', categoryName: 'Groceries', amountCents: -6000, memo: null },
      { id: 'sp-2', transactionId: 'tx-1', categoryId: 'cat-2', categoryName: 'Household', amountCents: -2450, memo: null },
    ],
  },
];

const sampleOverview: OverviewResponse = {
  month: '2026-03',
  summary: {
    incomeCents: 500000,
    spentCents: 215000,
    netCashflowCents: 285000,
    budgetedCents: 300000,
    effectiveBudgetCents: 320000,
    remainingBudgetCents: 105000,
    uncategorizedCount: 3,
  },
  budgetSnapshot: [
    {
      id: 'cat-1',
      groupId: 'grp-1',
      name: 'Groceries & Farmers Market',
      icon: null,
      color: '#3D7A5A',
      defaultMonthlyLimitCents: 60000,
      rolloverEnabled: true,
      rolloverStartMonth: '2026-01',
      sortOrder: 0,
      limitCents: 60000,
      isMonthOverride: false,
      carryoverCents: 5000,
      effectiveLimitCents: 65000,
      spentCents: 42500,
      remainingCents: 22500,
    },
  ],
  recentTransactions: sampleTransactions,
  upcomingRecurring: [
    {
      id: 'rec-1',
      name: 'Apartment Rent',
      payeePattern: 'Rent',
      amountCents: -185000,
      accountId: 'acc-1',
      accountName: 'Checking',
      categoryId: 'cat-1',
      categoryName: 'Housing',
      cadence: 'monthly',
      nextDueDate: '2026-04-01',
      isActive: true,
    },
  ],
};

function renderPage(
  element: React.ReactElement,
  initialEntry: string,
  seed: (qc: QueryClient) => void,
): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  seed(queryClient);

  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>{element}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function extractButtons(html: string): string[] {
  return html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

function extractLinks(html: string): string[] {
  return html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
}

function extractTags(html: string, tagName: string): string[] {
  return html.match(new RegExp(`<${tagName}\\b[^>]*>`, 'g')) ?? [];
}

describe('OverviewPage mobile ergonomics', () => {
  it('stacks rows cleanly on narrow screens, keeps tabular-nums, and gives primary actions >= 44px touch targets', () => {
    const html = renderPage(<OverviewPage onOpenQuickAdd={() => {}} />, '/?month=2026-03', (qc) => {
      qc.setQueryData(['settings'], sampleSettings);
      qc.setQueryData(['accounts', { includeArchived: false }], sampleAccounts);
      qc.setQueryData(['overview', '2026-03'], sampleOverview);
    });

    // Monetary figures use tabular-nums
    expect(html).toContain('tabular-nums');

    // Primary interactive controls meet >= 44px mobile touch targets
    const buttons = extractButtons(html);
    const addBtn = buttons.find((b) => b.includes('Add Transaction'));
    const logBtn = buttons.find((b) => b.includes('Log'));
    const recentTxRow = buttons.find((b) => b.includes('Trader Joes Market'));

    expect(addBtn).toBeDefined();
    expect(logBtn).toBeDefined();
    expect(recentTxRow).toBeDefined();

    expect(addBtn).toMatch(/min-h-\[44px\]|h-11/);
    expect(logBtn).toMatch(/min-h-\[44px\]|h-11/);
    expect(recentTxRow).toMatch(/min-h-\[(44|48|52|56)px\]|h-11/);

    // Navigation links in banners/cards have >= 44px mobile touch targets
    const links = extractLinks(html);
    const reviewLink = links.find((l) => l.includes('Review in Transactions'));
    expect(reviewLink).toBeDefined();
    expect(reviewLink).toMatch(/min-h-\[44px\]|h-11/);

    // Budget snapshot stacks category header above amounts on mobile to avoid clipping
    expect(html).toContain('flex-col gap-1 sm:flex-row');
  });
});

const sampleCategoryGroups: CategoryGroupWithCategories[] = [
  {
    id: 'grp-1',
    name: 'Essentials',
    kind: 'expense',
    sortOrder: 0,
    categories: [
      {
        id: 'cat-1',
        groupId: 'grp-1',
        name: 'Groceries',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 60000,
        rolloverEnabled: true,
        rolloverStartMonth: '2026-01',
        isArchived: false,
        sortOrder: 0,
      },
    ],
  },
];

const sampleMonthlyBudget: MonthlyBudgetResponse = {
  month: '2026-03',
  summary: {
    totalBudgetedCents: 65000,
    totalCarryoverCents: 5000,
    totalEffectiveBudgetCents: 70000,
    totalSpentCents: 42500,
    totalRemainingCents: 27500,
    totalIncomeCents: 500000,
    uncategorizedExpenseCents: 1500,
    uncategorizedIncomeCents: 0,
  },
  groups: [
    {
      id: 'grp-1',
      name: 'Essentials',
      kind: 'expense',
      sortOrder: 0,
      totalLimitCents: 65000,
      totalCarryoverCents: 5000,
      totalEffectiveLimitCents: 70000,
      totalSpentCents: 42500,
      totalRemainingCents: 27500,
      categories: [
        {
          id: 'cat-1',
          groupId: 'grp-1',
          name: 'Groceries',
          icon: null,
          color: '#3D7A5A',
          defaultMonthlyLimitCents: 60000,
          rolloverEnabled: true,
          rolloverStartMonth: '2026-01',
          sortOrder: 0,
          limitCents: 65000,
          isMonthOverride: true,
          carryoverCents: 5000,
          effectiveLimitCents: 70000,
          spentCents: 42500,
          remainingCents: 27500,
        },
      ],
    },
  ],
};

describe('BudgetPage mobile ergonomics', () => {
  it('gives group actions, category actions, and inline limit triggers >= 44px mobile touch targets and stacks rows cleanly', () => {
    const html = renderPage(<BudgetPage />, '/budget?month=2026-03', (qc) => {
      qc.setQueryData(['settings'], sampleSettings);
      qc.setQueryData(['categories', { includeArchived: false }], sampleCategoryGroups);
      qc.setQueryData(['budget', '2026-03'], sampleMonthlyBudget);
    });

    expect(html).toContain('tabular-nums');
    expect(html).toContain('Rollover +$50.00');
    expect(html).toContain('Custom limit');

    const buttons = extractButtons(html);
    const newGroupBtn = buttons.find((b) => b.includes('New Group'));
    const editGroupBtn = buttons.find((b) => b.includes('aria-label="Edit Essentials group"'));
    const addCatBtn = buttons.find((b) => b.includes('Category') && !b.includes('Create Category'));
    const resetOverrideBtn = buttons.find((b) =>
      b.includes('aria-label="Reset Groceries to default monthly limit"'),
    );
    const editCatBtn = buttons.find((b) => b.includes('aria-label="Edit Groceries category"'));
    const inlineLimitBtn = buttons.find((b) => b.includes('title="Click to edit monthly limit"'));

    expect(newGroupBtn).toBeDefined();
    expect(editGroupBtn).toBeDefined();
    expect(addCatBtn).toBeDefined();
    expect(resetOverrideBtn).toBeDefined();
    expect(editCatBtn).toBeDefined();
    expect(inlineLimitBtn).toBeDefined();

    for (const btn of [newGroupBtn, editGroupBtn, addCatBtn, resetOverrideBtn, editCatBtn, inlineLimitBtn]) {
      expect(btn).toMatch(/min-h-\[44px\]|h-11/);
    }

    // Category row stacks name/badges above spent/limit/remaining on narrow mobile screens
    expect(html).toContain('flex-col gap-2 sm:flex-row');
  });
});

describe('TransactionsPage, SplitEditor, and TransactionDrawer mobile ergonomics', () => {
  it('gives filter controls, filter pills, transaction rows, and pagination >= 44px mobile touch targets without overflow', () => {
    const transferTx: TransactionDetail = {
      ...sampleTransactions[0],
      id: 'tx-2',
      payee: 'Transfer to Savings',
      amountCents: -25000,
      isTransfer: true,
      transferPeerId: 'tx-3',
      transferPeerAccountId: 'acc-2',
      transferPeerAccountName: 'High-Yield Emergency Savings Account',
      splits: [],
    };

    const html = renderPage(
      <TransactionsPage onOpenQuickAdd={() => {}} />,
      '/transactions?month=2026-03&uncategorized=1',
      (qc) => {
        qc.setQueryData(['settings'], sampleSettings);
        qc.setQueryData(['accounts', { includeArchived: true }], sampleAccounts);
        qc.setQueryData(['categories', { includeArchived: false }], sampleCategoryGroups);
        qc.setQueryData(
          [
            'transactions',
            'infinite',
            {
              month: '2026-03',
              accountId: undefined,
              categoryId: undefined,
              search: undefined,
              uncategorizedOnly: true,
              transfersOnly: false,
            },
            50,
          ],
          {
            pages: [{ transactions: [sampleTransactions[0], transferTx], total: 65 }],
            pageParams: [0],
          },
        );
      },
    );

    // Filter inputs/selects have >= 44px mobile touch height; month input has min-w-0 for iOS Safari
    const inputs = extractTags(html, 'input');
    const searchInput = inputs.find((i) => i.includes('aria-label="Search payee or notes"'));
    const monthInput = inputs.find((i) => i.includes('aria-label="Filter by month"'));
    expect(searchInput).toMatch(/min-h-\[44px\]|h-11/);
    expect(monthInput).toMatch(/min-h-\[44px\]|h-11/);
    expect(monthInput).toContain('min-w-0');

    const selects = extractTags(html, 'select');
    const accountSelect = selects.find((s) => s.includes('aria-label="Filter by account"'));
    const categorySelect = selects.find((s) => s.includes('aria-label="Filter by category"'));
    expect(accountSelect).toMatch(/min-h-\[44px\]|h-11/);
    expect(categorySelect).toMatch(/min-h-\[44px\]|h-11/);

    // Filter pills, clear filters, header actions, and load more meet >= 44px touch targets
    const buttons = extractButtons(html);
    const uncatBtn = buttons.find((b) => b.includes('>Uncategorized<'));
    const transfersBtn = buttons.find((b) => b.includes('>Transfers<'));
    const clearBtn = buttons.find((b) => b.includes('Clear filters'));
    const loadMoreBtn = buttons.find((b) => b.includes('Load more'));
    const splitRow = buttons.find((b) => b.includes('Split (2)'));

    for (const btn of [uncatBtn, transfersBtn, clearBtn, loadMoreBtn]) {
      expect(btn).toBeDefined();
      expect(btn).toMatch(/min-h-\[44px\]|h-11/);
    }
    expect(splitRow).toBeDefined();
    expect(splitRow).toContain('tabular-nums');
    expect(splitRow).toContain('shrink-0');
  });

  it('gives SplitEditor remove and add controls >= 44px mobile touch targets and wraps header cleanly', () => {
    const html = renderToStaticMarkup(
      <SplitEditor
        splits={[
          { categoryId: 'cat-1', amount: '60.00', memo: '' },
          { categoryId: 'cat-1', amount: '24.50', memo: '' },
        ]}
        onChange={() => {}}
        groups={sampleCategoryGroups}
        totalAbsCents={8450}
        currency="USD"
        locale="en-US"
      />,
    );

    expect(html).toContain('flex-wrap');
    const buttons = extractButtons(html);
    const removeBtn = buttons.find((b) => b.includes('aria-label="Remove split line 1"'));
    const addBtn = buttons.find((b) => b.includes('Add split line'));

    expect(removeBtn).toMatch(/h-11|min-h-\[44px\]/);
    expect(removeBtn).toMatch(/w-11|min-w-\[44px\]/);
    expect(addBtn).toMatch(/min-h-\[44px\]|h-11/);
  });

  it('stacks TransactionDrawer footer actions cleanly on mobile with >= 44px touch targets', () => {
    const transferTx: TransactionDetail = {
      ...sampleTransactions[0],
      isTransfer: true,
      transferPeerId: 'tx-3',
      transferPeerAccountId: 'acc-2',
      transferPeerAccountName: 'Savings',
      splits: [],
    };

    const html = renderPage(
      <TransactionDrawer transaction={transferTx} onClose={() => {}} />,
      '/transactions',
      (qc) => {
        qc.setQueryData(['settings'], sampleSettings);
        qc.setQueryData(['accounts', { includeArchived: true }], sampleAccounts);
        qc.setQueryData(['categories', { includeArchived: false }], sampleCategoryGroups);
      },
    );

    // Footer stacks on narrow screens so Delete Both Sides + Cancel + Save Changes never overflow
    expect(html).toContain('flex-col-reverse');
    const buttons = extractButtons(html);
    const deleteBtn = buttons.find((b) => b.includes('Delete Both Sides'));
    const cancelBtn = buttons.find((b) => b.includes('>Cancel<'));
    const saveBtn = buttons.find((b) => b.includes('Save Changes'));

    for (const btn of [deleteBtn, cancelBtn, saveBtn]) {
      expect(btn).toBeDefined();
      expect(btn).toMatch(/min-h-\[44px\]|h-11/);
    }
  });
});
