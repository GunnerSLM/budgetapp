import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  Settings,
  TransactionDetail,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { BulkActionBar } from '../components/BulkActionBar';
import { InlineCategoryPicker } from '../components/InlineCategoryPicker';
import { QuickAddModal } from '../components/QuickAddModal';
import { ToastProvider } from '../components/ToastProvider';
import { TransactionDrawer } from '../components/TransactionDrawer';
import { summarizeBulkSelection } from '../lib/bulkTransactions';
import { TransactionsPage } from './TransactionsPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-checking',
    name: 'Checking',
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    balanceCents: 100000,
    lastTransactionDate: '2026-04-10',
    transactionCount: 4,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'acc-savings',
    name: 'Savings',
    type: 'savings',
    openingBalanceCents: 500000,
    openingBalanceDate: '2026-01-01',
    balanceCents: 500000,
    lastTransactionDate: '2026-04-10',
    transactionCount: 1,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const sampleCategoryGroups: CategoryGroupWithCategories[] = [
  {
    id: 'grp-living',
    name: 'Living',
    kind: 'expense',
    sortOrder: 0,
    categories: [
      {
        id: 'cat-groceries',
        groupId: 'grp-living',
        name: 'Groceries',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 60000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 0,
      },
      {
        id: 'cat-dining',
        groupId: 'grp-living',
        name: 'Dining Out',
        icon: null,
        color: '#C77B2E',
        defaultMonthlyLimitCents: 20000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 1,
      },
    ],
  },
  {
    id: 'grp-income',
    name: 'Income',
    kind: 'income',
    sortOrder: 1,
    categories: [
      {
        id: 'cat-salary',
        groupId: 'grp-income',
        name: 'Salary',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 0,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 0,
      },
    ],
  },
];

const uncategorizedOutflow: TransactionDetail = {
  id: 'tx-uncat',
  accountId: 'acc-checking',
  accountName: 'Checking',
  date: '2026-04-10',
  payee: 'Corner Market',
  notes: null,
  amountCents: -3250,
  categoryId: null,
  categoryName: null,
  isTransfer: false,
  transferPeerId: null,
  transferPeerAccountId: null,
  transferPeerAccountName: null,
  recurringItemId: null,
  createdAt: '2026-04-10T12:00:00.000Z',
  updatedAt: '2026-04-10T12:00:00.000Z',
  splits: [],
};

const categorizedInflow: TransactionDetail = {
  id: 'tx-income',
  accountId: 'acc-checking',
  accountName: 'Checking',
  date: '2026-04-10',
  payee: 'Acme Payroll',
  notes: null,
  amountCents: 250000,
  categoryId: 'cat-salary',
  categoryName: 'Salary',
  isTransfer: false,
  transferPeerId: null,
  transferPeerAccountId: null,
  transferPeerAccountName: null,
  recurringItemId: null,
  createdAt: '2026-04-10T12:00:00.000Z',
  updatedAt: '2026-04-10T12:00:00.000Z',
  splits: [],
};

const transferTx: TransactionDetail = {
  id: 'tx-transfer',
  accountId: 'acc-checking',
  accountName: 'Checking',
  date: '2026-04-10',
  payee: 'Transfer to Savings',
  notes: null,
  amountCents: -50000,
  categoryId: null,
  categoryName: null,
  isTransfer: true,
  transferPeerId: 'tx-transfer-peer',
  transferPeerAccountId: 'acc-savings',
  transferPeerAccountName: 'Savings',
  recurringItemId: null,
  createdAt: '2026-04-10T12:00:00.000Z',
  updatedAt: '2026-04-10T12:00:00.000Z',
  splits: [],
};

const splitTx: TransactionDetail = {
  id: 'tx-split',
  accountId: 'acc-checking',
  accountName: 'Checking',
  date: '2026-04-10',
  payee: 'Superstore',
  notes: null,
  amountCents: -8000,
  categoryId: null,
  categoryName: null,
  isTransfer: false,
  transferPeerId: null,
  transferPeerAccountId: null,
  transferPeerAccountName: null,
  recurringItemId: null,
  createdAt: '2026-04-10T12:00:00.000Z',
  updatedAt: '2026-04-10T12:00:00.000Z',
  splits: [
    {
      id: 'sp-1',
      transactionId: 'tx-split',
      categoryId: 'cat-groceries',
      categoryName: 'Groceries',
      amountCents: -5500,
      memo: null,
    },
    {
      id: 'sp-2',
      transactionId: 'tx-split',
      categoryId: 'cat-dining',
      categoryName: 'Dining Out',
      amountCents: -2500,
      memo: null,
    },
  ],
};

function renderTransactionsPage(transactions: TransactionDetail[]): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(true), sampleAccounts);
  qc.setQueryData(queryKeys.categories.list(false), sampleCategoryGroups);
  qc.setQueryData(
    queryKeys.transactions.infinite(
      {
        month: undefined,
        startDate: undefined,
        endDate: undefined,
        accountId: undefined,
        categoryId: undefined,
        search: undefined,
        uncategorizedOnly: false,
        transfersOnly: false,
      },
      50,
    ),
    {
      pages: [{ transactions, total: transactions.length }],
      pageParams: [0],
    },
  );

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/transactions']}>
        <TransactionsPage onOpenQuickAdd={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TransactionsPage inline quick-categorization seams', () => {
  it('renders inline category picker triggers only on single-category rows, never on Transfers or Category Splits', () => {
    const html = renderTransactionsPage([
      uncategorizedOutflow,
      categorizedInflow,
      transferTx,
      splitTx,
    ]);

    // Single-category rows get inline category picker triggers
    expect(html).toMatch(
      /<button\b[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"[^>]*aria-label="Assign category"[^>]*>.*?Uncategorized.*?<\/button>/,
    );
    expect(html).toMatch(
      /<button\b[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"[^>]*aria-label="Change category from Salary"[^>]*>.*?Salary.*?<\/button>/,
    );

    // Exactly two inline picker triggers (one for uncategorizedOutflow, one for categorizedInflow)
    const pickerTriggers = html.match(/aria-haspopup="listbox"/g) ?? [];
    expect(pickerTriggers).toHaveLength(2);

    // Category Split renders a dedicated button that opens the drawer instead of a listbox picker
    expect(html).toMatch(
      /<button\b[^>]*aria-label="Edit Category Split \(2 splits\)"[^>]*>.*?Split \(2\).*?<\/button>/,
    );

    // Transfer renders as a non-picker badge
    expect(html).toContain('Transfer ↔ Savings');

    // Valid HTML: no nested <button> inside <button>
    expect(html).not.toMatch(/<button\b[^>]*>(?:(?!<\/button>).)*<button\b/);
  });

  it('filters InlineCategoryPicker options to expense categories for negative outflows', () => {
    const html = renderToStaticMarkup(
      <InlineCategoryPicker
        transaction={uncategorizedOutflow}
        categoryGroups={sampleCategoryGroups}
        isOpen={true}
        isPending={false}
        onToggle={() => {}}
        onClose={() => {}}
        onSelectCategory={() => {}}
      />,
    );

    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-label="Expense categories"');
    expect(html).toContain('Groceries');
    expect(html).toContain('Dining Out');
    expect(html).not.toContain('Salary');
  });

  it('filters InlineCategoryPicker options to income categories for positive inflows and allows clearing an existing category', () => {
    const html = renderToStaticMarkup(
      <InlineCategoryPicker
        transaction={categorizedInflow}
        categoryGroups={sampleCategoryGroups}
        isOpen={true}
        isPending={false}
        onToggle={() => {}}
        onClose={() => {}}
        onSelectCategory={() => {}}
      />,
    );

    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-label="Income categories"');
    expect(html).toContain('Salary');
    expect(html).toMatch(/role="option"[^>]*aria-selected="true"[^>]*>.*?Salary/);
    expect(html).toContain('Uncategorized');
    expect(html).not.toContain('Groceries');
    expect(html).not.toContain('Dining Out');
  });
});

describe('QuickAddModal and TransactionDrawer UI integration seams', () => {
  function renderInAppProviders(element: React.ReactElement): string {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(queryKeys.settings, sampleSettings);
    qc.setQueryData(queryKeys.accounts.list(false), sampleAccounts);
    qc.setQueryData(queryKeys.accounts.list(true), sampleAccounts);
    qc.setQueryData(queryKeys.categories.list(false), sampleCategoryGroups);

    return renderToStaticMarkup(
      <ToastProvider>
        <QueryClientProvider client={qc}>{element}</QueryClientProvider>
      </ToastProvider>,
    );
  }

  it('renders QuickAddModal with Save Transaction submit action', () => {
    const html = renderInAppProviders(<QuickAddModal open={true} onClose={() => {}} />);

    expect(html).toContain('role="dialog"');
    expect(html).toContain('Add Transaction');
    expect(html).toContain('Save Transaction');
  });

  it('renders TransactionDrawer for a Category Split preserving split lines and destructive Delete trigger', () => {
    const html = renderInAppProviders(
      <TransactionDrawer transaction={splitTx} onClose={() => {}} />,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('Edit Transaction');
    expect(html).toContain('Superstore');
    expect(html).toContain('Use single category');
    expect(html).toContain('Save Changes');
    expect(html).toContain('Delete');
  });

  it('renders TransactionDrawer for a Transfer with Delete Both Sides trigger', () => {
    const html = renderInAppProviders(
      <TransactionDrawer transaction={transferTx} onClose={() => {}} />,
    );

    expect(html).toContain('Paired transfer with Savings');
    expect(html).toContain('Delete Both Sides');
    expect(html).toContain('Save Changes');
  });
});

describe('TransactionsPage bulk selection & BulkActionBar UI integration seams', () => {
  const allSampleTxs = [uncategorizedOutflow, categorizedInflow, transferTx, splitTx];

  it('renders desktop row selection checkboxes, Select all N loaded control, and mobile Select toggle', () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(queryKeys.settings, sampleSettings);
    qc.setQueryData(queryKeys.accounts.list(true), sampleAccounts);
    qc.setQueryData(queryKeys.categories.list(false), sampleCategoryGroups);
    qc.setQueryData(
      queryKeys.transactions.infinite(
        {
          month: undefined,
          startDate: undefined,
          endDate: undefined,
          accountId: undefined,
          categoryId: undefined,
          search: undefined,
          uncategorizedOnly: false,
          transfersOnly: false,
        },
        50,
      ),
      {
        pages: [{ transactions: allSampleTxs, total: allSampleTxs.length }],
        pageParams: [0],
      },
    );

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/transactions']}>
        <ToastProvider>
          <QueryClientProvider client={qc}>
            <TransactionsPage onOpenQuickAdd={() => {}} />
          </QueryClientProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(html).toContain('Select all 4 loaded');
    expect(html).toContain('aria-label="Select Corner Market"');
    expect(html).toContain('aria-label="Select Acme Payroll"');
    expect(html).toContain('>Select</button>');
  });

  it('renders BulkActionBar with Categorize, Change Account, Delete, and Clear controls', () => {
    const summary = summarizeBulkSelection(allSampleTxs, new Set([uncategorizedOutflow.id]));
    const html = renderToStaticMarkup(
      <BulkActionBar
        summary={summary}
        accounts={sampleAccounts}
        categoryGroups={sampleCategoryGroups}
        activePopover="categorize"
        isPending={false}
        onTogglePopover={() => {}}
        onClosePopover={() => {}}
        onClearSelection={() => {}}
        onBulkCategorize={() => {}}
        onBulkChangeAccount={() => {}}
        onRequestDelete={() => {}}
      />,
    );

    expect(html).toContain('1 selected');
    expect(html).toContain('Categorize');
    expect(html).toContain('Change Account');
    expect(html).toContain('Delete');
    expect(html).toContain('aria-label="Clear selection"');
    expect(html).toContain('Groceries');
    expect(html).toContain('Dining Out');
    expect(html).not.toContain('Salary');
  });

  it('disables Categorize with the mixed-sign inline hint when expenses and income are both selected', () => {
    const summary = summarizeBulkSelection(
      allSampleTxs,
      new Set([uncategorizedOutflow.id, categorizedInflow.id]),
    );
    const html = renderToStaticMarkup(
      <BulkActionBar
        summary={summary}
        accounts={sampleAccounts}
        categoryGroups={sampleCategoryGroups}
        activePopover={null}
        isPending={false}
        onTogglePopover={() => {}}
        onClosePopover={() => {}}
        onClearSelection={() => {}}
        onBulkCategorize={() => {}}
        onBulkChangeAccount={() => {}}
        onRequestDelete={() => {}}
      />,
    );

    expect(html).toContain('2 selected');
    expect(html).toContain('Select only expenses or only income to bulk-categorize');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?Categorize/);
  });

  it('renders Change Account popover options and disables Categorize and Change Account for Transfer-only selection', () => {
    const eligibleSummary = summarizeBulkSelection(
      allSampleTxs,
      new Set([uncategorizedOutflow.id]),
    );
    const accountPopoverHtml = renderToStaticMarkup(
      <BulkActionBar
        summary={eligibleSummary}
        accounts={sampleAccounts}
        categoryGroups={sampleCategoryGroups}
        activePopover="account"
        isPending={false}
        onTogglePopover={() => {}}
        onClosePopover={() => {}}
        onClearSelection={() => {}}
        onBulkCategorize={() => {}}
        onBulkChangeAccount={() => {}}
        onRequestDelete={() => {}}
      />,
    );

    expect(accountPopoverHtml).toContain('aria-label="Target account"');
    expect(accountPopoverHtml).toContain('Checking');
    expect(accountPopoverHtml).toContain('Savings');

    const transferOnlySummary = summarizeBulkSelection(allSampleTxs, new Set([transferTx.id]));
    const transferHtml = renderToStaticMarkup(
      <BulkActionBar
        summary={transferOnlySummary}
        accounts={sampleAccounts}
        categoryGroups={sampleCategoryGroups}
        activePopover={null}
        isPending={false}
        onTogglePopover={() => {}}
        onClosePopover={() => {}}
        onClearSelection={() => {}}
        onBulkCategorize={() => {}}
        onBulkChangeAccount={() => {}}
        onRequestDelete={() => {}}
      />,
    );

    expect(transferHtml).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*?Categorize/);
    expect(transferHtml).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*?Change Account/);
    expect(transferHtml).not.toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*?Delete/);
  });
});
