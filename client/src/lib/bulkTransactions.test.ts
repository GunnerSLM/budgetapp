import { describe, expect, it, vi } from 'vitest';
import {
  BULK_TRANSACTION_MAX_IDS,
  type BulkTransactionsInput,
  type BulkTransactionsResult,
  type TransactionDetail,
} from '@budgetapp/shared';
import {
  formatBulkCategorizeToast,
  formatBulkChangeAccountToast,
  formatBulkDeleteConfirmMessage,
  formatBulkDeleteToast,
  formatSelectAllLoadedLabel,
  pruneSelectionToLoaded,
  runBulkCategorizeAction,
  runBulkChangeAccountAction,
  runBulkDeleteAction,
  summarizeBulkSelection,
  toggleSelectAllLoaded,
  toggleTransactionSelection,
} from './bulkTransactions';

function makeTx(overrides: Partial<TransactionDetail> & { id: string }): TransactionDetail {
  return {
    accountId: 'acc-checking',
    accountName: 'Checking',
    date: '2026-04-10',
    payee: 'Sample',
    notes: null,
    amountCents: -2500,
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
    ...overrides,
  };
}

describe('bulkTransactions selection state & summary', () => {
  const expense1 = makeTx({ id: 'tx-exp-1', amountCents: -1500 });
  const expense2 = makeTx({ id: 'tx-exp-2', amountCents: -3000 });
  const income1 = makeTx({ id: 'tx-inc-1', amountCents: 200000 });
  const splitTx = makeTx({
    id: 'tx-split',
    amountCents: -5000,
    splits: [
      { id: 's1', transactionId: 'tx-split', categoryId: 'c1', amountCents: -3000, memo: null },
      { id: 's2', transactionId: 'tx-split', categoryId: 'c2', amountCents: -2000, memo: null },
    ],
  });
  const transferOut = makeTx({
    id: 'tx-tr-out',
    amountCents: -10000,
    isTransfer: true,
    transferPeerId: 'tx-tr-in',
  });
  const transferIn = makeTx({
    id: 'tx-tr-in',
    accountId: 'acc-savings',
    amountCents: 10000,
    isTransfer: true,
    transferPeerId: 'tx-tr-out',
  });

  const loaded = [expense1, expense2, income1, splitTx, transferOut, transferIn];

  it('toggles individual rows, toggles all loaded rows, and prunes unloaded IDs', () => {
    const s1 = toggleTransactionSelection(new Set(), 'tx-exp-1');
    expect(Array.from(s1)).toEqual(['tx-exp-1']);

    const s2 = toggleTransactionSelection(s1, 'tx-exp-1');
    expect(s2.size).toBe(0);

    const all = toggleSelectAllLoaded(new Set(['tx-exp-1']), loaded);
    expect(all.size).toBe(loaded.length);

    const cleared = toggleSelectAllLoaded(all, loaded);
    expect(cleared.size).toBe(0);

    const pruned = pruneSelectionToLoaded(new Set(['tx-exp-1', 'tx-gone']), [expense1, expense2]);
    expect(Array.from(pruned)).toEqual(['tx-exp-1']);
  });

  it('summarizes expense-only selection with skipped Transfers and Category Splits', () => {
    const summary = summarizeBulkSelection(
      loaded,
      new Set([expense1.id, splitTx.id, transferOut.id]),
    );

    expect(summary.selectedCount).toBe(3);
    expect(summary.categorizableCount).toBe(1);
    expect(summary.categorizableKind).toBe('expense');
    expect(summary.canBulkCategorize).toBe(true);
    expect(summary.categorizeDisabledReason).toBeNull();
    expect(summary.accountChangeableCount).toBe(2);
    expect(summary.canBulkChangeAccount).toBe(true);
    expect(summary.pairedTransferPeerCount).toBe(1);
  });

  it('disables bulk categorize with the exact inline hint when eligible rows mix expense and income', () => {
    const summary = summarizeBulkSelection(loaded, new Set([expense1.id, income1.id]));

    expect(summary.categorizableKind).toBe('mixed');
    expect(summary.canBulkCategorize).toBe(false);
    expect(summary.categorizeDisabledReason).toBe(
      'Select only expenses or only income to bulk-categorize',
    );
    expect(summary.canBulkChangeAccount).toBe(true);
  });

  it('does not count paired Transfer peer when both sides are already selected', () => {
    const summary = summarizeBulkSelection(loaded, new Set([transferOut.id, transferIn.id]));

    expect(summary.selectedCount).toBe(2);
    expect(summary.pairedTransferPeerCount).toBe(0);
    expect(summary.canBulkCategorize).toBe(false);
    expect(summary.canBulkChangeAccount).toBe(false);
    expect(summary.canBulkDelete).toBe(true);
  });

  it('caps Select all loaded at BULK_TRANSACTION_MAX_IDS and disables bulk actions if more are selected manually', () => {
    const manyLoaded = Array.from({ length: BULK_TRANSACTION_MAX_IDS + 5 }, (_, idx) =>
      makeTx({ id: `tx-${idx}`, amountCents: -1000 }),
    );

    expect(formatSelectAllLoadedLabel(4)).toBe('Select all 4 loaded');
    expect(formatSelectAllLoadedLabel(manyLoaded.length)).toBe(
      `Select first ${BULK_TRANSACTION_MAX_IDS} of ${manyLoaded.length} loaded`,
    );

    const capped = toggleSelectAllLoaded(new Set(), manyLoaded);
    expect(capped.size).toBe(BULK_TRANSACTION_MAX_IDS);
    expect(capped.has('tx-0')).toBe(true);
    expect(capped.has(`tx-${BULK_TRANSACTION_MAX_IDS - 1}`)).toBe(true);
    expect(capped.has(`tx-${BULK_TRANSACTION_MAX_IDS}`)).toBe(false);

    const cappedSummary = summarizeBulkSelection(manyLoaded, capped);
    expect(cappedSummary.allLoadedSelected).toBe(true);
    expect(cappedSummary.someLoadedSelected).toBe(false);
    expect(cappedSummary.exceedsMaxSelection).toBe(false);
    expect(cappedSummary.canBulkCategorize).toBe(true);
    expect(cappedSummary.canBulkChangeAccount).toBe(true);
    expect(cappedSummary.canBulkDelete).toBe(true);

    // Toggling select-all again clears the capped selection
    expect(toggleSelectAllLoaded(capped, manyLoaded).size).toBe(0);

    // Manually selecting more than BULK_TRANSACTION_MAX_IDS disables all bulk actions with a clear hint
    const overLimit = new Set(manyLoaded.slice(0, BULK_TRANSACTION_MAX_IDS + 1).map((t) => t.id));
    const overSummary = summarizeBulkSelection(manyLoaded, overLimit);
    expect(overSummary.exceedsMaxSelection).toBe(true);
    expect(overSummary.canBulkCategorize).toBe(false);
    expect(overSummary.canBulkChangeAccount).toBe(false);
    expect(overSummary.canBulkDelete).toBe(false);
    expect(overSummary.maxSelectionExceededReason).toBe(
      `Select at most ${BULK_TRANSACTION_MAX_IDS} transactions for bulk actions`,
    );
  });
});

describe('bulkTransactions copy & action runners', () => {
  it('formats categorize, change account, delete confirm, and delete result messages', () => {
    expect(
      formatBulkCategorizeToast(
        {
          action: 'categorize',
          updatedCount: 2,
          skippedTransferCount: 1,
          skippedSplitCount: 1,
        },
        'Groceries',
      ),
    ).toBe('Categorized 2 transactions as "Groceries" (skipped 1 Transfer, 1 Category Split)');

    expect(
      formatBulkCategorizeToast(
        {
          action: 'categorize',
          updatedCount: 1,
          skippedTransferCount: 0,
          skippedSplitCount: 0,
        },
        null,
      ),
    ).toBe('Cleared category on 1 transaction');

    expect(
      formatBulkChangeAccountToast(
        {
          action: 'change_account',
          updatedCount: 3,
          skippedTransferCount: 2,
        },
        'Savings',
      ),
    ).toBe('Moved 3 transactions to "Savings" (skipped 2 Transfers)');

    expect(formatBulkDeleteConfirmMessage(3, 0)).toBe(
      'Delete 3 selected transactions? This cannot be undone.',
    );
    expect(formatBulkDeleteConfirmMessage(2, 1)).toBe(
      'Delete 2 selected transactions? 1 paired Transfer peer will also be deleted so no half-transfers remain. This cannot be undone.',
    );

    expect(
      formatBulkDeleteToast({
        action: 'delete',
        deletedCount: 4,
        deletedPeerCount: 1,
      }),
    ).toBe('Deleted 4 transactions (including 1 paired Transfer peer)');
  });

  it('runs bulk actions, emits toasts, and only calls onSuccess when the mutation succeeds', async () => {
    const showToast = vi.fn();
    const onSuccess = vi.fn();
    const mutate = vi.fn(
      async (input: BulkTransactionsInput): Promise<BulkTransactionsResult> => {
        if (input.action === 'categorize') {
          return {
            action: 'categorize',
            updatedCount: 2,
            skippedTransferCount: 1,
            skippedSplitCount: 0,
          };
        }
        if (input.action === 'change_account') {
          return {
            action: 'change_account',
            updatedCount: 2,
            skippedTransferCount: 0,
          };
        }
        return {
          action: 'delete',
          deletedCount: 3,
          deletedPeerCount: 1,
        };
      },
    );

    const catOk = await runBulkCategorizeAction(
      { transactionIds: ['a', 'b'], categoryId: 'cat-1', categoryName: 'Groceries' },
      { bulkMutate: mutate, showToast, onSuccess },
    );
    expect(catOk).toBe(true);
    expect(showToast).toHaveBeenLastCalledWith(
      'Categorized 2 transactions as "Groceries" (skipped 1 Transfer)',
      'success',
    );
    expect(onSuccess).toHaveBeenCalledTimes(1);

    const accOk = await runBulkChangeAccountAction(
      { transactionIds: ['a', 'b'], accountId: 'acc-2', accountName: 'Savings' },
      { bulkMutate: mutate, showToast, onSuccess },
    );
    expect(accOk).toBe(true);
    expect(showToast).toHaveBeenLastCalledWith('Moved 2 transactions to "Savings"', 'success');
    expect(onSuccess).toHaveBeenCalledTimes(2);

    const delOk = await runBulkDeleteAction(
      { transactionIds: ['a', 'b'] },
      { bulkMutate: mutate, showToast, onSuccess },
    );
    expect(delOk).toBe(true);
    expect(showToast).toHaveBeenLastCalledWith(
      'Deleted 3 transactions (including 1 paired Transfer peer)',
      'success',
    );
    expect(onSuccess).toHaveBeenCalledTimes(3);

    // Failure path surfaces error toast and does not call onSuccess
    const failingMutate = vi.fn(async () => {
      throw new Error('Category not found');
    });
    const failed = await runBulkCategorizeAction(
      { transactionIds: ['a'], categoryId: 'bad', categoryName: 'Bad' },
      { bulkMutate: failingMutate, showToast, onSuccess },
    );
    expect(failed).toBe(false);
    expect(showToast).toHaveBeenLastCalledWith('Category not found', 'error');
    expect(onSuccess).toHaveBeenCalledTimes(3);
  });
});
