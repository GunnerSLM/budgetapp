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

    const built = buildUpdateTransactionPayload(formState, transaction.isTransfer);
    if (!built.ok) {
      setError(built.error);
      return;
    }

    try {
      await updateTx.mutateAsync({
        id: transaction.id,
        input: built.payload,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update transaction');
    }
  };

  const handleDelete = async () => {
    try {
      await deleteTx.mutateAsync(transaction.id);
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to delete transaction');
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
        isTransferEdit={transaction.isTransfer}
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
              className="inline-flex items-center gap-1.5 text-xs font-medium text-sage hover:underline cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Create auto-categorization rule for &ldquo;{formState.payee.trim()}&rdquo;
            </button>
          ) : null
        }
        footer={
          <div className="flex items-center justify-between pt-4 border-t border-border-soft">
            <Button
              variant="danger"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleteTx.isPending}
            >
              <Trash2 className="h-4 w-4" />
              {transaction.isTransfer ? 'Delete Both Sides' : 'Delete'}
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateTx.isPending}>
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
