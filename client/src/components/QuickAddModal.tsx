import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PayeeSuggestion } from '@budgetapp/shared';
import {
  useAccounts,
  useCategories,
  useCreateTransaction,
  usePayeeSuggestions,
  useSettings,
} from '../hooks/useApi';
import {
  applyPayeeSuggestion,
  backfillTransactionFormAccounts,
  buildCreateTransactionPayload,
  createInitialTransactionFormState,
  filterCategoryGroupsForMode,
  resetTransactionFormForAddAnother,
  type TransactionFormMode,
  type TransactionFormState,
} from '../lib/transactionForm';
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
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [debouncedPayeeSearch, setDebouncedPayeeSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const wasOpenRef = useRef(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setFormState(createInitialTransactionFormState({ initialMode, accounts }));
      setCategoryTouched(false);
      setDebouncedPayeeSearch('');
      setError(null);
    }
  }, [open, initialMode, accounts]);

  // Backfill default account IDs if accounts finish loading after modal opens
  useEffect(() => {
    if (!open || accounts.length === 0) return;
    setFormState((prev) => backfillTransactionFormAccounts(prev, accounts));
  }, [open, accounts]);

  // Reset categoryTouched when switching transaction mode
  const prevModeRef = useRef(formState.mode);
  useEffect(() => {
    if (prevModeRef.current !== formState.mode) {
      prevModeRef.current = formState.mode;
      setCategoryTouched(false);
    }
  }, [formState.mode]);

  // Debounce payee autocomplete queries while typing
  useEffect(() => {
    if (!open || formState.mode === 'transfer') {
      setDebouncedPayeeSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedPayeeSearch(formState.payee.trim());
    }, 150);
    return () => window.clearTimeout(timer);
  }, [open, formState.mode, formState.payee]);

  const { data: payeeSuggestions = [] } = usePayeeSuggestions(debouncedPayeeSearch, {
    enabled: open && formState.mode !== 'transfer',
    limit: 8,
  });

  const { relevantGroups } = useMemo(
    () => filterCategoryGroupsForMode(categoryGroups, formState.mode),
    [categoryGroups, formState.mode],
  );

  const handleSelectPayeeSuggestion = (suggestion: PayeeSuggestion) => {
    setFormState((prev) =>
      applyPayeeSuggestion(prev, suggestion, relevantGroups, categoryTouched),
    );
  };

  const submitTransaction = async ({ addAnother }: { addAnother: boolean }) => {
    setError(null);

    const built = buildCreateTransactionPayload(formState);
    if (!built.ok) {
      setError(built.error);
      return;
    }

    try {
      await createTx.mutateAsync(built.payload);
      const label =
        built.payload.kind === 'transfer'
          ? 'Transfer saved'
          : built.payload.kind === 'account_split'
            ? 'Account Split saved'
            : 'Transaction saved';
      showToast(label, 'success');

      if (addAnother) {
        setFormState((prev) => resetTransactionFormForAddAnother(prev));
        setCategoryTouched(false);
        setDebouncedPayeeSearch('');
        setError(null);
        requestAnimationFrame(() => {
          amountInputRef.current?.focus();
        });
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create transaction');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitTransaction({ addAnother: false });
  };

  const handleSaveAndAddAnother = () => {
    if (formRef.current && !formRef.current.reportValidity()) {
      return;
    }
    void submitTransaction({ addAnother: true });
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
          formRef={formRef}
          amountInputRef={amountInputRef}
          payeeSuggestions={formState.mode === 'transfer' ? undefined : payeeSuggestions}
          onSelectPayeeSuggestion={handleSelectPayeeSuggestion}
          onCategoryTouched={() => setCategoryTouched(true)}
          autoFocusAmount
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                type="button"
                onClick={handleSaveAndAddAnother}
                disabled={createTx.isPending}
              >
                Save &amp; Add Another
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
