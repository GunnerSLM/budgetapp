import React, { useEffect, useRef, useState } from 'react';
import { useAccounts, useCategories, useCreateTransaction, useSettings } from '../hooks/useApi';
import {
  backfillTransactionFormAccounts,
  buildCreateTransactionPayload,
  createInitialTransactionFormState,
  type TransactionFormMode,
  type TransactionFormState,
} from '../lib/transactionForm';
import { runCreateTransactionAction } from '../lib/transactionActions';
import { useToast } from './ToastProvider';
import { TransactionForm } from './TransactionForm';
import { Button, Modal } from './ui';

export function QuickAddModal({
  open,
  onClose,
  initialMode = 'expense',
}: {
  open: boolean;
  onClose: () => void;
  initialMode?: TransactionFormMode;
}) {
  const { data: accounts = [] } = useAccounts(false);
  const { data: categoryGroups = [] } = useCategories(false);
  const { data: settings } = useSettings();
  const createTx = useCreateTransaction();
  const { showToast } = useToast();

  const [formState, setFormState] = useState<TransactionFormState>(() =>
    createInitialTransactionFormState({ initialMode, accounts }),
  );
  const [error, setError] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setFormState(createInitialTransactionFormState({ initialMode, accounts }));
      setError(null);
    }
  }, [open, initialMode, accounts]);

  // Backfill default account IDs if accounts finish loading after modal opens
  useEffect(() => {
    if (!open || accounts.length === 0) return;
    setFormState((prev) => backfillTransactionFormAccounts(prev, accounts));
  }, [open, accounts]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const built = buildCreateTransactionPayload(formState);
    if (!built.ok) {
      setError(built.error);
      return;
    }

    const result = await runCreateTransactionAction(built.payload, {
      createTransaction: (input) => createTx.mutateAsync(input),
      showToast,
      onSuccess: onClose,
    });
    if (!result.ok) {
      setError(result.error);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Transaction"
      subtitle="Log an expense, income, or transfer between accounts."
    >
      {accounts.length === 0 ? (
        <div className="rounded-xl bg-surface-subtle p-4 text-sm text-ink-muted">
          Create an account on the <span className="font-medium text-ink">Accounts</span> page
          before logging transactions.
        </div>
      ) : (
        <TransactionForm
          variant="create"
          idPrefix="qa"
          state={formState}
          onChange={setFormState}
          accounts={accounts}
          categoryGroups={categoryGroups}
          currency={currency}
          locale={locale}
          error={error}
          onSubmit={handleSubmit}
          autoFocusAmount
          footer={
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={createTx.isPending}>
                {createTx.isPending ? 'Saving...' : 'Save Transaction'}
              </Button>
            </div>
          }
        />
      )}
    </Modal>
  );
}
