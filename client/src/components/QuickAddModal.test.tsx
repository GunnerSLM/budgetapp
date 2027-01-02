import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type {
  AccountWithBalance,
  CategoryGroupWithCategories,
  PayeeSuggestion,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { handleEscapeKeyDown, registerEscapeLayer } from '../lib/escapeStack';
import { createInitialTransactionFormState } from '../lib/transactionForm';
import { QuickAddModal } from './QuickAddModal';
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

const sampleSuggestions: PayeeSuggestion[] = [
  {
    payee: 'Trader Joes',
    categoryId: 'cat-1',
    categoryName: 'Groceries',
    lastUsedDate: '2026-04-10',
  },
];

function renderWithSeededQuery(element: React.ReactElement): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  qc.setQueryData(queryKeys.accounts.list(false), sampleAccounts);
  qc.setQueryData(queryKeys.categories.list(false), sampleGroups);
  qc.setQueryData(queryKeys.settings, {
    id: 1,
    currencyCode: 'USD',
    locale: 'en-US',
    theme: 'light',
  });
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{element}</QueryClientProvider>);
}

function getInputTagById(html: string, id: string): string | null {
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  return inputs.find((tag) => tag.includes(`id="${id}"`)) ?? null;
}

describe('QuickAddModal and payee autocomplete contracts', () => {
  it('renders both Save & Add Another and Save Transaction actions in QuickAddModal', () => {
    const html = renderWithSeededQuery(<QuickAddModal open={true} onClose={() => {}} />);

    expect(html).toContain('Save &amp; Add Another');
    expect(html).toContain('Save Transaction');

    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const saveAndAddAnother = buttons.find((b) => b.includes('Save &amp; Add Another'));
    const savePrimary = buttons.find((b) => b.includes('Save Transaction'));
    expect(saveAndAddAnother).toBeDefined();
    expect(saveAndAddAnother).toMatch(/type="button"/);
    expect(savePrimary).toBeDefined();
    expect(savePrimary).toMatch(/type="submit"/);
  });

  it('renders combobox ARIA attributes on the payee input when payeeSuggestions are provided in non-transfer mode', () => {
    const html = renderWithSeededQuery(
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
        payeeSuggestions={sampleSuggestions}
        onSelectPayeeSuggestion={() => {}}
        footer={<button type="submit">Save</button>}
      />,
    );

    const payeeInput = getInputTagById(html, 'qa-payee');
    expect(payeeInput).not.toBeNull();
    expect(payeeInput).toMatch(/role="combobox"/);
    expect(payeeInput).toMatch(/aria-autocomplete="list"/);
    expect(payeeInput).toMatch(/aria-controls="qa-payee-listbox"/);
    expect(payeeInput).toMatch(/autocomplete="off"/i);
  });

  it('omits combobox ARIA attributes on the payee input in transfer mode', () => {
    const html = renderWithSeededQuery(
      <TransactionForm
        variant="create"
        idPrefix="qa"
        state={createInitialTransactionFormState({
          initialMode: 'transfer',
          accounts: sampleAccounts,
        })}
        onChange={() => {}}
        accounts={sampleAccounts}
        categoryGroups={sampleGroups}
        currency="USD"
        locale="en-US"
        error={null}
        onSubmit={() => {}}
        payeeSuggestions={sampleSuggestions}
        onSelectPayeeSuggestion={() => {}}
        footer={<button type="submit">Save</button>}
      />,
    );

    const payeeInput = getInputTagById(html, 'qa-payee');
    expect(payeeInput).not.toBeNull();
    expect(payeeInput).not.toMatch(/role="combobox"/);
  });

  it('dismisses only the payee autocomplete listbox on first Escape and closes QuickAddModal on second Escape', () => {
    const closeModal = vi.fn();
    let listboxOpen = true;
    const unregisterModal = registerEscapeLayer(closeModal);
    let unregisterListbox: (() => void) | null = null;
    const closeListbox = vi.fn(() => {
      listboxOpen = false;
      unregisterListbox?.();
      unregisterListbox = null;
    });
    unregisterListbox = registerEscapeLayer(closeListbox);

    try {
      const firstEscape = {
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      };
      expect(handleEscapeKeyDown(firstEscape)).toBe(true);
      expect(firstEscape.preventDefault).toHaveBeenCalledTimes(1);
      expect(firstEscape.stopPropagation).toHaveBeenCalledTimes(1);
      expect(closeListbox).toHaveBeenCalledTimes(1);
      expect(listboxOpen).toBe(false);
      expect(closeModal).not.toHaveBeenCalled();

      const secondEscape = {
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      };
      expect(handleEscapeKeyDown(secondEscape)).toBe(true);
      expect(secondEscape.preventDefault).toHaveBeenCalledTimes(1);
      expect(secondEscape.stopPropagation).toHaveBeenCalledTimes(1);
      expect(closeModal).toHaveBeenCalledTimes(1);
    } finally {
      unregisterListbox?.();
      unregisterModal();
    }
  });
});
