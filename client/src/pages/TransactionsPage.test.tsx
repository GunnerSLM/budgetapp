import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  ListTransactionsResponse,
  Settings,
  TransactionDetail,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { BulkActionBar } from '../components/BulkActionBar';
import { parseTransactionFilters } from '../lib/transactionFilters';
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

function makeTx(overrides: Partial<TransactionDetail> = {}): TransactionDetail {
  return {
    id: 'tx-1',
    accountId: 'acc-checking',
    accountName: 'Checking',
    date: '2026-06-15',
    payee: 'Corner Market',
    notes: null,
    amountCents: -4500,
    categoryId: 'cat-groc',
    categoryName: 'Groceries',
    isTransfer: false,
    transferPeerId: null,
    transferPeerAccountId: null,
    transferPeerAccountName: null,
    recurringItemId: null,
    createdAt: '2026-06-15T12:00:00.000Z',
    updatedAt: '2026-06-15T12:00:00.000Z',
    splits: [],
    ...overrides,
  };
}

function renderTransactionsPage(
  transactionsOrEntry: TransactionDetail[] | string,
  page?: ListTransactionsResponse,
): string {
  const initialEntry = typeof transactionsOrEntry === 'string' ? transactionsOrEntry : '/transactions';
  const url = new URL(initialEntry, 'http://localhost');
  const parsed = parseTransactionFilters(url.searchParams);
  const queryFilters = {
    month: parsed.month || undefined,
    startDate: parsed.startDate || undefined,
    endDate: parsed.endDate || undefined,
    accountId: parsed.accountId || undefined,
    categoryId: parsed.categoryId || undefined,
    search: parsed.search || undefined,
    uncategorizedOnly: parsed.uncategorizedOnly,
    transfersOnly: parsed.transfersOnly,
  };

  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(true), sampleAccounts);
  qc.setQueryData(queryKeys.categories.list(false), sampleCategoryGroups);

  if (Array.isArray(transactionsOrEntry)) {
    const infiniteData: InfiniteData<ListTransactionsResponse, number> = {
      pages: [
        {
          transactions: transactionsOrEntry,
          total: transactionsOrEntry.length,
          summary: {
            mode: 'cashflow',
            count: transactionsOrEntry.filter((t) => !t.isTransfer).length,
            inflowCents: transactionsOrEntry
              .filter((t) => !t.isTransfer && t.amountCents > 0)
              .reduce((sum, t) => sum + t.amountCents, 0),
            outflowCents: transactionsOrEntry
              .filter((t) => !t.isTransfer && t.amountCents < 0)
              .reduce((sum, t) => sum + Math.abs(t.amountCents), 0),
            netCents: transactionsOrEntry
              .filter((t) => !t.isTransfer)
              .reduce((sum, t) => sum + t.amountCents, 0),
            transferVolumeCents: 0,
          },
        },
      ],
      pageParams: [0],
    };
    qc.setQueryData(queryKeys.transactions.infinite(queryFilters, 50), infiniteData);
  } else if (page) {
    const infiniteData: InfiniteData<ListTransactionsResponse, number> = {
      pages: [page],
      pageParams: [0],
    };
    qc.setQueryData(queryKeys.transactions.infinite(queryFilters, 50), infiniteData);
  }

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <TransactionsPage onOpenQuickAdd={() => {}} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function renderTransactions(initialEntry: string): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.accounts.list(true), []);
  qc.setQueryData(queryKeys.categories.list(false), []);

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <TransactionsPage onOpenQuickAdd={() => {}} />
        </MemoryRouter>
      </ToastProvider>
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

  it('caps the Select all label and disables BulkActionBar actions when more than 500 transactions are loaded or selected', () => {
    const manyTxs = Array.from({ length: 505 }, (_, idx) =>
      makeTx({ id: `tx-bulk-${idx}`, payee: `Payee ${idx}`, amountCents: -1000 }),
    );
    const html = renderTransactionsPage('/transactions', {
      transactions: manyTxs,
      total: manyTxs.length,
      summary: {
        mode: 'cashflow',
        count: manyTxs.length,
        inflowCents: 0,
        outflowCents: manyTxs.length * 1000,
        netCents: -manyTxs.length * 1000,
        transferVolumeCents: 0,
      },
    });
    expect(html).toContain('Select first 500 of 505 loaded');

    const overLimitSummary = summarizeBulkSelection(
      manyTxs,
      new Set(manyTxs.slice(0, 501).map((t) => t.id)),
    );
    const barHtml = renderToStaticMarkup(
      <BulkActionBar
        summary={overLimitSummary}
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

    expect(barHtml).toContain('Select at most 500 transactions for bulk actions');
    expect(barHtml).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*?Categorize/);
    expect(barHtml).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*?Change Account/);
    expect(barHtml).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*?Delete/);
  });
});

describe('TransactionsPage mobile layout parity and search contracts', () => {
  it('keeps Search visible and renders a collapsed Filters toggle with no count when only search is active', () => {
    const html = renderTransactions('/transactions?search=coffee');

    expect(html).toContain('aria-label="Search payee or notes"');
    expect(html).toMatch(
      /<button\b[^>]*aria-expanded="false"[^>]*aria-controls="[^"]+"[^>]*>.*Filters<\/span><\/button>/,
    );
    expect(html).not.toContain('Filters (');
  });

  it('shows the active secondary filter count on the Filters toggle button', () => {
    const html = renderTransactions(
      '/transactions?search=coffee&accountId=acc-1&month=2026-06&uncategorized=1',
    );

    expect(html).toContain('Filters (3)');
    expect(html).toContain('aria-expanded="false"');
  });

  it('renders the page-header Add Transaction action', () => {
    const html = renderTransactions('/transactions');

    expect(html).toMatch(/<button\b[^>]*>[\s\S]*?Add Transaction<\/button>/);
  });
});

describe('TransactionsPage filtered summary strip and CSV export', () => {
  it('renders server-computed Cashflow summary (Inflow, Outflow, Net) across all matching rows even when paginated', () => {
    const html = renderTransactionsPage('/transactions?month=2026-06', {
      // Only 1 row loaded (-$45.00), while server summary covers all 5 matching rows (3 non-transfer + 2 transfer legs)
      transactions: [makeTx({ amountCents: -4500 })],
      total: 5,
      summary: {
        mode: 'cashflow',
        count: 3,
        inflowCents: 250000,
        outflowCents: 16500,
        netCents: 233500,
        transferVolumeCents: 0,
      },
    });

    expect(html).toContain('aria-label="Filtered Cashflow summary"');
    expect(html).toContain('Inflow');
    expect(html).toContain('$2,500.00');
    expect(html).toContain('Outflow');
    expect(html).toContain('$165.00');
    expect(html).toContain('Net');
    expect(html).toContain('+$2,335.00');
    expect(html).toContain('Export CSV');
    expect(html).toContain('Showing 1 of 5 transactions');
  });

  it('switches to a neutral Transfers summary (count + total volume) when Transfers filter is active', () => {
    const html = renderTransactionsPage('/transactions?month=2026-06&transfers=1', {
      transactions: [
        makeTx({
          id: 'tx-xfer-1',
          payee: 'Transfer to Savings',
          amountCents: -50000,
          categoryId: null,
          categoryName: null,
          isTransfer: true,
          transferPeerId: 'tx-xfer-2',
          transferPeerAccountName: 'Savings',
        }),
      ],
      total: 2,
      summary: {
        mode: 'transfers',
        count: 2,
        inflowCents: 0,
        outflowCents: 0,
        netCents: 0,
        transferVolumeCents: 50000,
      },
    });

    expect(html).toContain('aria-label="Filtered Transfers summary"');
    expect(html).toContain('Transfer Volume');
    expect(html).toContain('$500.00');
    expect(html).toContain('2 transfer rows');
    expect(html).not.toContain('aria-label="Filtered Cashflow summary"');
  });

  it('omits the summary strip and Export CSV button when no transactions match', () => {
    const html = renderTransactionsPage('/transactions?month=2026-06', {
      transactions: [],
      total: 0,
      summary: {
        mode: 'cashflow',
        count: 0,
        inflowCents: 0,
        outflowCents: 0,
        netCents: 0,
        transferVolumeCents: 0,
      },
    });

    expect(html).not.toContain('aria-label="Filtered Cashflow summary"');
    expect(html).not.toContain('aria-label="Filtered Transfers summary"');
    expect(html).not.toContain('Export CSV');
  });
});
