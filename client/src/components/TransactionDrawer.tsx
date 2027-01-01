import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Trash2 } from 'lucide-react';
import type { TransactionDetail } from '@budgetapp/shared';
import {
  useAccounts,
  useCategories,
  useDeleteTransaction,
  useSettings,
  useUpdateTransaction,
} from '../hooks/useApi';
import {
  buildUpdateTransactionPayload,
  createEditTransactionFormState,
  createInitialTransactionFormState,
  type TransactionFormState,
} from '../lib/transactionForm';
import {
  runDeleteTransactionAction,
  runUpdateTransactionAction,
} from '../lib/transactionActions';
import { useToast } from './ToastProvider';
import { TransactionForm } from './TransactionForm';
import { Button, ConfirmDialog, Drawer } from './ui';
import { RuleModal } from './RuleModal';

export function TransactionDrawer({
  transaction,
  onClose,
}: {
  transaction: TransactionDetail | null;
  onClose: () => void;
}) {
  const { data: accounts = [] } = useAccounts(true);
  const { data: categoryGroups = [] } = useCategories(false);
  const { data: settings } = useSettings();
  const updateTx = useUpdateTransaction();
  const deleteTx = useDeleteTransaction();
  const { showToast } = useToast();

  const [formState, setFormState] = useState<TransactionFormState>(() =>
    transaction
      ? createEditTransactionFormState(transaction)
      : createInitialTransactionFormState({ accounts: [] }),
  );
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const wasOpenRef = useRef(false);
  const lastTxIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!transaction) {
      wasOpenRef.current = false;
      lastTxIdRef.current = null;
      return;
    }
    if (!wasOpenRef.current || lastTxIdRef.current !== transaction.id) {
      wasOpenRef.current = true;
      lastTxIdRef.current = transaction.id;
      setFormState(createEditTransactionFormState(transaction));
      setError(null);
    }
  }, [transaction]);

  if (!transaction) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const built = buildUpdateTransactionPayload(formState);
    if (!built.ok) {
      setError(built.error);
      return;
    }

    const result = await runUpdateTransactionAction(
      {
        id: transaction.id,
        isTransfer: transaction.isTransfer,
        payload: built.payload,
      },
      {
        updateTransaction: (args) => updateTx.mutateAsync(args),
        showToast,
        onSuccess: onClose,
      },
    );
    if (!result.ok) {
      setError(result.error);
    }
  };

  const handleDelete = async () => {
    const result = await runDeleteTransactionAction(
      {
        id: transaction.id,
        isTransfer: transaction.isTransfer,
      },
      {
        deleteTransaction: (id) => deleteTx.mutateAsync(id),
        showToast,
        onSuccess: () => {
          setConfirmDeleteOpen(false);
          onClose();
        },
      },
    );
    if (!result.ok) {
      setConfirmDeleteOpen(false);
      setError(result.error);
    }
  };

  return (
    <Drawer
      open={Boolean(transaction)}
      onClose={onClose}
      title="Edit Transaction"
      subtitle={
        transaction.isTransfer
          ? `Paired transfer with ${transaction.transferPeerAccountName ?? 'another account'}`
          : transaction.accountName
      }
    >
      <TransactionForm
        variant="edit"
        idPrefix="ed"
        state={formState}
        onChange={setFormState}
        accounts={accounts}
        categoryGroups={categoryGroups}
        currency={currency}
        locale={locale}
        error={error}
        onSubmit={handleSave}
        amountColWidth="92px"
        extraContent={
          !transaction.isTransfer && formState.payee.trim() ? (
            <button
              type="button"
              onClick={() => setRuleModalOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-left text-xs font-medium text-sage hover:underline cursor-pointer sm:min-h-0"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              Create auto-categorization rule for &ldquo;{formState.payee.trim()}&rdquo;
            </button>
          ) : null
        }
        footer={
          <div className="flex flex-col-reverse gap-2 pt-4 border-t border-border-soft sm:flex-row sm:items-center sm:justify-between">
            <Button
              variant="danger"
              className="min-h-[44px] w-full sm:min-h-0 sm:w-auto"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleteTx.isPending}
            >
              <Trash2 className="h-4 w-4" />
              {transaction.isTransfer ? 'Delete Both Sides' : 'Delete'}
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                className="min-h-[44px] flex-1 sm:min-h-0 sm:flex-initial"
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="min-h-[44px] flex-1 sm:min-h-0 sm:flex-initial"
                disabled={updateTx.isPending}
              >
                {updateTx.isPending ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </div>
        }
      />

      <RuleModal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        groups={categoryGroups}
        initialPattern={formState.payee.trim()}
        initialCategoryId={formState.categoryId}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleDelete}
        title={transaction.isTransfer ? 'Delete paired transfer?' : 'Delete transaction?'}
        message={
          transaction.isTransfer
            ? `Delete both sides of this transfer between ${transaction.accountName ?? 'this account'} and ${transaction.transferPeerAccountName ?? 'the linked account'}?`
            : `Delete "${transaction.payee}"? This cannot be undone.`
        }
        confirmLabel={transaction.isTransfer ? 'Delete Both Sides' : 'Delete Transaction'}
        isPending={deleteTx.isPending}
      />
    </Drawer>
  );
}
