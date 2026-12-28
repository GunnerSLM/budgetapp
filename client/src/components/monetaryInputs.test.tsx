import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { AccountWithBalance, CategoryGroupWithCategories } from '@budgetapp/shared';
import { createInitialTransactionFormState } from '../lib/transactionForm';
import { AccountModal } from './AccountModal';
import { CategoryModal } from './CategoryModal';
import { RecurringModal } from './RecurringModal';
import { SplitEditor } from './SplitEditor';
import { TransactionForm } from './TransactionForm';

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-1',
    name: 'Checking',
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    balanceCents: 100000,
    lastTransactionDate: null,
    transactionCount: 0,
  },
];

const sampleGroups: CategoryGroupWithCategories[] = [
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
        defaultMonthlyLimitCents: 50000,
        rolloverEnabled: false,
        rolloverStartMonth: null,
        isArchived: false,
        sortOrder: 0,
      },
    ],
  },
];

function renderWithQuery(element: React.ReactElement): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>{element}</QueryClientProvider>,
  );
}

function getInputTagByAttr(html: string, attrPattern: RegExp): string | null {
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  return inputs.find((tag) => attrPattern.test(tag)) ?? null;
}

describe('Monetary amount inputs specify inputMode="decimal"', () => {
  it('sets inputMode="decimal" on TransactionForm amount input', () => {
    const html = renderWithQuery(
      <TransactionForm
        variant="create"
        idPrefix="qa"
        state={createInitialTransactionFormState({ accounts: sampleAccounts })}
        onChange={() => {}}
        accounts={sampleAccounts}
        categoryGroups={sampleGroups}
        currency="USD"
        locale="en-US"
        error={null}
        onSubmit={() => {}}
        footer={<button type="submit">Save</button>}
      />,
    );
    const amountInput = getInputTagByAttr(html, /id="qa-amount"/);
    expect(amountInput).not.toBeNull();
    expect(amountInput).toMatch(/inputmode="decimal"/i);
  });

  it('sets inputMode="decimal" on SplitEditor line amount inputs', () => {
    const html = renderToStaticMarkup(
      <SplitEditor
        splits={[
          { categoryId: 'cat-1', amount: '12.50', memo: '' },
          { categoryId: 'cat-1', amount: '7.50', memo: '' },
        ]}
        onChange={() => {}}
        groups={sampleGroups}
        totalAbsCents={2000}
        currency="USD"
        locale="en-US"
      />,
    );
    const line1 = getInputTagByAttr(html, /aria-label="Split line 1 amount"/);
    const line2 = getInputTagByAttr(html, /aria-label="Split line 2 amount"/);
    expect(line1).not.toBeNull();
    expect(line2).not.toBeNull();
    expect(line1).toMatch(/inputmode="decimal"/i);
    expect(line2).toMatch(/inputmode="decimal"/i);
  });

  it('sets inputMode="decimal" on AccountModal opening balance input', () => {
    const html = renderWithQuery(<AccountModal open={true} onClose={() => {}} />);
    const balanceInput = getInputTagByAttr(html, /id="acct-balance"/);
    expect(balanceInput).not.toBeNull();
    expect(balanceInput).toMatch(/inputmode="decimal"/i);
  });

  it('sets inputMode="decimal" on RecurringModal expected amount input', () => {
    const html = renderWithQuery(
      <RecurringModal
        open={true}
        onClose={() => {}}
        accounts={sampleAccounts}
        groups={sampleGroups}
      />,
    );
    const amountInput = getInputTagByAttr(html, /id="rec-amount"/);
    expect(amountInput).not.toBeNull();
    expect(amountInput).toMatch(/inputmode="decimal"/i);
  });

  it('sets inputMode="decimal" on CategoryModal default monthly limit input', () => {
    const html = renderWithQuery(
      <CategoryModal open={true} onClose={() => {}} groups={sampleGroups} />,
    );
    const limitInput = getInputTagByAttr(html, /id="cat-limit"/);
    expect(limitInput).not.toBeNull();
    expect(limitInput).toMatch(/inputmode="decimal"/i);
  });
});
