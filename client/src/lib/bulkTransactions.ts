import {
  BULK_TRANSACTION_MAX_IDS,
  type BulkCategorizeTransactionsResult,
  type BulkChangeAccountTransactionsResult,
  type BulkDeleteTransactionsResult,
  type BulkTransactionsInput,
  type BulkTransactionsResult,
  type CategoryKind,
  type TransactionDetail,
} from '@budgetapp/shared';
import type { ToastFn } from './transactionActions';

type BulkCategorizableKind = CategoryKind | 'mixed' | null;

export interface BulkSelectionSummary {
  selectedIds: string[];
  selectedCount: number;
  loadedCount: number;
  allLoadedSelected: boolean;
  someLoadedSelected: boolean;
  exceedsMaxSelection: boolean;
  maxSelectionExceededReason: string | null;
  categorizableCount: number;
  categorizableKind: BulkCategorizableKind;
  canBulkCategorize: boolean;
  categorizeDisabledReason: string | null;
  accountChangeableCount: number;
  canBulkChangeAccount: boolean;
  changeAccountDisabledReason: string | null;
  canBulkDelete: boolean;
  pairedTransferPeerCount: number;
}

export function formatSelectAllLoadedLabel(
  loadedCount: number,
  maxSelectable = BULK_TRANSACTION_MAX_IDS,
): string {
  if (loadedCount > maxSelectable) {
    return `Select first ${maxSelectable} of ${loadedCount} loaded`;
  }
  return `Select all ${loadedCount} loaded`;
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function toggleTransactionSelection(
  selectedIds: ReadonlySet<string>,
  txId: string,
): Set<string> {
  const next = new Set(selectedIds);
  if (next.has(txId)) {
    next.delete(txId);
  } else {
    next.add(txId);
  }
  return next;
}

export function toggleSelectAllLoaded(
  selectedIds: ReadonlySet<string>,
  loadedTransactions: ReadonlyArray<Pick<TransactionDetail, 'id'>>,
  maxSelectable = BULK_TRANSACTION_MAX_IDS,
): Set<string> {
  const selectable = loadedTransactions.slice(0, maxSelectable);
  if (selectable.length === 0) {
    return new Set();
  }
  const allSelectableSelected = selectable.every((tx) => selectedIds.has(tx.id));
  if (allSelectableSelected) {
    return new Set();
  }
  return new Set(selectable.map((tx) => tx.id));
}

export function pruneSelectionToLoaded(
  selectedIds: ReadonlySet<string>,
  loadedTransactions: ReadonlyArray<Pick<TransactionDetail, 'id'>>,
): Set<string> {
  if (selectedIds.size === 0) return new Set();
  const loadedSet = new Set(loadedTransactions.map((tx) => tx.id));
  const next = new Set<string>();
  for (const id of selectedIds) {
    if (loadedSet.has(id)) {
      next.add(id);
    }
  }
  return next;
}

export function summarizeBulkSelection(
  loadedTransactions: ReadonlyArray<TransactionDetail>,
  selectedIds: ReadonlySet<string>,
): BulkSelectionSummary {
  const selectedRows = loadedTransactions.filter((tx) => selectedIds.has(tx.id));
  const selectedIdSet = new Set(selectedRows.map((tx) => tx.id));

  let categorizableCount = 0;
  let hasExpense = false;
  let hasIncome = false;
  let accountChangeableCount = 0;
  const unselectedPeerIds = new Set<string>();

  for (const tx of selectedRows) {
    if (tx.isTransfer) {
      if (tx.transferPeerId && !selectedIdSet.has(tx.transferPeerId)) {
        unselectedPeerIds.add(tx.transferPeerId);
      }
      continue;
    }

    accountChangeableCount++;

    if (tx.splits.length === 0 && tx.amountCents !== 0) {
      categorizableCount++;
      if (tx.amountCents < 0) hasExpense = true;
      if (tx.amountCents > 0) hasIncome = true;
    }
  }

  let categorizableKind: BulkCategorizableKind = null;
  if (hasExpense && hasIncome) {
    categorizableKind = 'mixed';
  } else if (hasExpense) {
    categorizableKind = 'expense';
  } else if (hasIncome) {
    categorizableKind = 'income';
  }

  const exceedsMaxSelection = selectedRows.length > BULK_TRANSACTION_MAX_IDS;
  const maxSelectionExceededReason = exceedsMaxSelection
    ? `Select at most ${BULK_TRANSACTION_MAX_IDS} transactions for bulk actions`
    : null;

  const canBulkCategorize =
    !exceedsMaxSelection &&
    categorizableCount > 0 &&
    (categorizableKind === 'expense' || categorizableKind === 'income');

  let categorizeDisabledReason: string | null = null;
  if (exceedsMaxSelection) {
    categorizeDisabledReason = maxSelectionExceededReason;
  } else if (selectedRows.length > 0 && !canBulkCategorize) {
    if (categorizableKind === 'mixed') {
      categorizeDisabledReason = 'Select only expenses or only income to bulk-categorize';
    } else {
      categorizeDisabledReason =
        'Selected rows are Transfers or Category Splits and cannot be bulk-categorized';
    }
  }

  const canBulkChangeAccount = !exceedsMaxSelection && accountChangeableCount > 0;
  const changeAccountDisabledReason = exceedsMaxSelection
    ? maxSelectionExceededReason
    : selectedRows.length > 0 && !canBulkChangeAccount
      ? 'Transfers cannot be moved in bulk'
      : null;

  const canBulkDelete = selectedRows.length > 0 && !exceedsMaxSelection;
  const selectableLoaded = loadedTransactions.slice(0, BULK_TRANSACTION_MAX_IDS);
  const allLoadedSelected =
    selectableLoaded.length > 0 && selectableLoaded.every((tx) => selectedIdSet.has(tx.id));

  return {
    selectedIds: selectedRows.map((tx) => tx.id),
    selectedCount: selectedRows.length,
    loadedCount: loadedTransactions.length,
    allLoadedSelected,
    someLoadedSelected: selectedRows.length > 0 && !allLoadedSelected,
    exceedsMaxSelection,
    maxSelectionExceededReason,
    categorizableCount,
    categorizableKind,
    canBulkCategorize,
    categorizeDisabledReason,
    accountChangeableCount,
    canBulkChangeAccount,
    changeAccountDisabledReason,
    canBulkDelete,
    pairedTransferPeerCount: unselectedPeerIds.size,
  };
}

function formatSkippedSuffix(parts: string[]): string {
  return parts.length > 0 ? ` (skipped ${parts.join(', ')})` : '';
}

export function formatBulkCategorizeToast(
  result: BulkCategorizeTransactionsResult,
  categoryName: string | null,
): string {
  const skipped: string[] = [];
  if (result.skippedTransferCount > 0) {
    skipped.push(pluralize(result.skippedTransferCount, 'Transfer'));
  }
  if (result.skippedSplitCount > 0) {
    skipped.push(pluralize(result.skippedSplitCount, 'Category Split'));
  }
  const suffix = formatSkippedSuffix(skipped);

  if (result.updatedCount === 0) {
    return `No eligible transactions updated${suffix}`;
  }
  if (categoryName) {
    return `Categorized ${pluralize(result.updatedCount, 'transaction')} as "${categoryName}"${suffix}`;
  }
  return `Cleared category on ${pluralize(result.updatedCount, 'transaction')}${suffix}`;
}

export function formatBulkChangeAccountToast(
  result: BulkChangeAccountTransactionsResult,
  accountName: string,
): string {
  const skipped: string[] = [];
  if (result.skippedTransferCount > 0) {
    skipped.push(pluralize(result.skippedTransferCount, 'Transfer'));
  }
  const suffix = formatSkippedSuffix(skipped);

  if (result.updatedCount === 0) {
    return `No eligible transactions moved${suffix}`;
  }
  return `Moved ${pluralize(result.updatedCount, 'transaction')} to "${accountName}"${suffix}`;
}

export function formatBulkDeleteConfirmMessage(
  selectedCount: number,
  pairedTransferPeerCount: number,
): string {
  const base = `Delete ${pluralize(selectedCount, 'selected transaction')}?`;
  if (pairedTransferPeerCount > 0) {
    return `${base} ${pluralize(pairedTransferPeerCount, 'paired Transfer peer')} will also be deleted so no half-transfers remain. This cannot be undone.`;
  }
  return `${base} This cannot be undone.`;
}

export function formatBulkDeleteToast(result: BulkDeleteTransactionsResult): string {
  const base = `Deleted ${pluralize(result.deletedCount, 'transaction')}`;
  if (result.deletedPeerCount > 0) {
    return `${base} (including ${pluralize(result.deletedPeerCount, 'paired Transfer peer')})`;
  }
  return base;
}

interface BulkActionDeps {
  bulkMutate: (input: BulkTransactionsInput) => Promise<BulkTransactionsResult>;
  showToast: ToastFn;
  onSuccess: () => void;
}

export async function runBulkCategorizeAction(
  params: {
    transactionIds: string[];
    categoryId: string | null;
    categoryName: string | null;
  },
  deps: BulkActionDeps,
): Promise<boolean> {
  try {
    const result = await deps.bulkMutate({
      action: 'categorize',
      transactionIds: params.transactionIds,
      categoryId: params.categoryId,
    });
    if (result.action === 'categorize') {
      deps.showToast(formatBulkCategorizeToast(result, params.categoryName), 'success');
    }
    deps.onSuccess();
    return true;
  } catch (err) {
    deps.showToast(
      err instanceof Error ? err.message : 'Failed to categorize transactions',
      'error',
    );
    return false;
  }
}

export async function runBulkChangeAccountAction(
  params: {
    transactionIds: string[];
    accountId: string;
    accountName: string;
  },
  deps: BulkActionDeps,
): Promise<boolean> {
  try {
    const result = await deps.bulkMutate({
      action: 'change_account',
      transactionIds: params.transactionIds,
      accountId: params.accountId,
    });
    if (result.action === 'change_account') {
      deps.showToast(formatBulkChangeAccountToast(result, params.accountName), 'success');
    }
    deps.onSuccess();
    return true;
  } catch (err) {
    deps.showToast(
      err instanceof Error ? err.message : 'Failed to change Account for transactions',
      'error',
    );
    return false;
  }
}

export async function runBulkDeleteAction(
  params: {
    transactionIds: string[];
  },
  deps: BulkActionDeps,
): Promise<boolean> {
  try {
    const result = await deps.bulkMutate({
      action: 'delete',
      transactionIds: params.transactionIds,
    });
    if (result.action === 'delete') {
      deps.showToast(formatBulkDeleteToast(result), 'success');
    }
    deps.onSuccess();
    return true;
  } catch (err) {
    deps.showToast(
      err instanceof Error ? err.message : 'Failed to delete transactions',
      'error',
    );
    return false;
  }
}
