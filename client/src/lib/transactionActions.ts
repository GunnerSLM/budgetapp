import type {
  CategoryGroupWithCategories,
  CategoryKind,
  CreateTransactionInput,
  TransactionDetail,
  UpdateTransactionInput,
} from '@budgetapp/shared';
import type { ToastTone } from '../components/ToastProvider';

export type InlineCategorizableTransaction = Pick<
  TransactionDetail,
  'id' | 'isTransfer' | 'splits' | 'amountCents' | 'categoryId'
>;

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface ToastFn {
  (message: string, tone?: ToastTone): void;
}

export function getInlineCategoryKind(
  tx: Pick<TransactionDetail, 'isTransfer' | 'splits' | 'amountCents'>,
): CategoryKind | null {
  if (tx.isTransfer || tx.splits.length >= 2 || tx.amountCents === 0) {
    return null;
  }
  return tx.amountCents < 0 ? 'expense' : 'income';
}

export function getInlineCategoryGroups(
  categoryGroups: ReadonlyArray<CategoryGroupWithCategories>,
  tx: Pick<TransactionDetail, 'isTransfer' | 'splits' | 'amountCents'>,
): CategoryGroupWithCategories[] {
  const kind = getInlineCategoryKind(tx);
  if (!kind) return [];
  return categoryGroups.filter((g) => g.kind === kind && g.categories.length > 0);
}

function formatInlineCategorizedToast(categoryName: string | null): string {
  return categoryName ? `Categorized as "${categoryName}"` : 'Cleared category';
}

function formatTransactionCreatedToast(payload: CreateTransactionInput): string {
  if (payload.kind === 'transfer') return 'Transfer saved';
  if (payload.kind === 'account_split') return 'Account Split saved';
  return 'Transaction saved';
}

function formatTransactionUpdatedToast(isTransfer: boolean): string {
  return isTransfer ? 'Transfer updated' : 'Transaction updated';
}

function formatTransactionDeletedToast(isTransfer: boolean): string {
  return isTransfer ? 'Transfer deleted' : 'Transaction deleted';
}

export async function runInlineCategorize(
  params: {
    transaction: InlineCategorizableTransaction;
    categoryId: string | null;
    categoryName: string | null;
  },
  deps: {
    updateTransaction: (args: { id: string; input: UpdateTransactionInput }) => Promise<unknown>;
    showToast: ToastFn;
  },
): Promise<boolean> {
  if (getInlineCategoryKind(params.transaction) === null) {
    return false;
  }
  if ((params.transaction.categoryId ?? null) === params.categoryId) {
    return true;
  }

  try {
    await deps.updateTransaction({
      id: params.transaction.id,
      input: { categoryId: params.categoryId },
    });
    deps.showToast(formatInlineCategorizedToast(params.categoryName), 'success');
    return true;
  } catch (err) {
    deps.showToast(err instanceof Error ? err.message : 'Failed to update category', 'error');
    return false;
  }
}

export async function runCreateTransactionAction(
  payload: CreateTransactionInput,
  deps: {
    createTransaction: (input: CreateTransactionInput) => Promise<unknown>;
    showToast: ToastFn;
    onSuccess: () => void;
  },
): Promise<ActionResult> {
  try {
    await deps.createTransaction(payload);
    deps.showToast(formatTransactionCreatedToast(payload), 'success');
    deps.onSuccess();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to create transaction',
    };
  }
}

export async function runUpdateTransactionAction(
  params: {
    id: string;
    isTransfer: boolean;
    payload: UpdateTransactionInput;
  },
  deps: {
    updateTransaction: (args: { id: string; input: UpdateTransactionInput }) => Promise<unknown>;
    showToast: ToastFn;
    onSuccess: () => void;
  },
): Promise<ActionResult> {
  try {
    await deps.updateTransaction({ id: params.id, input: params.payload });
    deps.showToast(formatTransactionUpdatedToast(params.isTransfer), 'success');
    deps.onSuccess();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to update transaction',
    };
  }
}

export async function runDeleteTransactionAction(
  params: {
    id: string;
    isTransfer: boolean;
  },
  deps: {
    deleteTransaction: (id: string) => Promise<unknown>;
    showToast: ToastFn;
    onSuccess: () => void;
  },
): Promise<ActionResult> {
  try {
    await deps.deleteTransaction(params.id);
    deps.showToast(formatTransactionDeletedToast(params.isTransfer), 'success');
    deps.onSuccess();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to delete transaction',
    };
  }
}
