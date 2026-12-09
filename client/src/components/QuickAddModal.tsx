import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Split } from 'lucide-react';
import {
  parseCurrencyToCents,
  todayIsoDate,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { useAccounts, useCategories, useCreateTransaction, useSettings } from '../hooks/useApi';
import { Button, Input, Label, Modal, Select } from './ui';
import { CategoryModal } from './CategoryModal';
import { CategorySelect } from './CategorySelect';
import { SplitEditor, validateAndBuildSplits, type SplitRow } from './SplitEditor';

type TxMode = 'expense' | 'income' | 'transfer';

export function QuickAddModal({
  open,
  onClose,
  initialMode = 'expense',
}: {
  open: boolean;
  onClose: () => void;
  initialMode?: TxMode;
}) {
  const { data: accounts = [] } = useAccounts(false);
  const { data: categoryGroups = [] } = useCategories(false);
  const { data: settings } = useSettings();
  const createTx = useCreateTransaction();

  const [mode, setMode] = useState<TxMode>(initialMode);
  const [date, setDate] = useState(todayIsoDate());
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [payee, setPayee] = useState('');
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const [isSplit, setIsSplit] = useState(false);
  const [splits, setSplits] = useState<SplitRow[]>([
    { categoryId: '', amount: '', memo: '' },
    { categoryId: '', amount: '', memo: '' },
  ]);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const groupsForMode = useMemo<CategoryGroupWithCategories[]>(() => {
    const kind = mode === 'income' ? 'income' : 'expense';
    return categoryGroups.filter((g) => g.kind === kind);
  }, [categoryGroups, mode]);

  const relevantGroups = useMemo<CategoryGroupWithCategories[]>(
    () => groupsForMode.filter((g) => g.categories.length > 0),
    [groupsForMode],
  );

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setMode(initialMode);
      setDate(todayIsoDate());
      setAccountId(accounts[0]?.id ?? '');
      setToAccountId(accounts[1]?.id ?? '');
      setPayee('');
      setAmount('');
      setCategoryId('');
      setNotes('');
      setIsSplit(false);
      setSplits([
        { categoryId: '', amount: '', memo: '' },
        { categoryId: '', amount: '', memo: '' },
      ]);
      setError(null);
    }
  }, [open, initialMode, accounts]);

  // Backfill default account IDs if accounts finish loading after modal opens
  useEffect(() => {
    if (!open || accounts.length === 0) return;
    setAccountId((prev) => prev || accounts[0]?.id || '');
    setToAccountId((prev) => prev || accounts[1]?.id || '');
  }, [open, accounts]);

  const totalAbsCents = useMemo(() => {
    const parsed = parseCurrencyToCents(amount);
    return parsed !== null && parsed > 0 ? parsed : 0;
  }, [amount]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedAbs = parseCurrencyToCents(amount);
    if (parsedAbs === null || parsedAbs <= 0) {
      setError('Please enter a positive amount.');
      return;
    }

    try {
      if (mode === 'transfer') {
        if (!accountId || !toAccountId) {
          setError('Select both source and destination accounts.');
          return;
        }
        if (accountId === toAccountId) {
          setError('Source and destination accounts must be different.');
          return;
        }
        await createTx.mutateAsync({
          kind: 'transfer',
          fromAccountId: accountId,
          toAccountId,
          date,
          amountCents: parsedAbs,
          payee: payee.trim() || undefined,
          notes: notes.trim() || null,
        });
      } else {
        const sign: 1 | -1 = mode === 'expense' ? -1 : 1;
        const signedTotal = parsedAbs * sign;

        if (isSplit) {
          const splitValidation = validateAndBuildSplits(splits, parsedAbs, sign);
          if (!splitValidation.ok) {
            setError(splitValidation.error);
            return;
          }

          await createTx.mutateAsync({
            kind: 'standard',
            accountId,
            date,
            payee: payee.trim(),
            notes: notes.trim() || null,
            amountCents: signedTotal,
            categoryId: null,
            splits: splitValidation.splits,
          });
        } else {
          await createTx.mutateAsync({
            kind: 'standard',
            accountId,
            date,
            payee: payee.trim(),
            notes: notes.trim() || null,
            amountCents: signedTotal,
            categoryId: categoryId || null,
          });
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create transaction');
    }
  };

  return (
    <>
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
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Mode segmented control */}
          <div className="grid grid-cols-3 rounded-xl bg-surface-subtle p-1" role="group" aria-label="Transaction type">
            {(['expense', 'income', 'transfer'] as TxMode[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  if (mode !== m) {
                    setMode(m);
                    setCategoryId('');
                    setSplits((prev) => prev.map((row) => ({ ...row, categoryId: '' })));
                    if (m === 'transfer') {
                      setIsSplit(false);
                      if (toAccountId === accountId || !toAccountId) {
                        setToAccountId(accounts.find((a) => a.id !== accountId)?.id ?? '');
                      }
                    }
                  }
                }}
                className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  mode === m
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="qa-amount">Amount</Label>
              <Input
                id="qa-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="tabular-nums text-base font-medium"
                required
                autoFocus
              />
            </div>
            <div>
              <Label htmlFor="qa-date">Date</Label>
              <Input
                id="qa-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>
          </div>

          {mode === 'transfer' ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="qa-from">From Account</Label>
                <Select
                  id="qa-from"
                  value={accountId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setAccountId(nextId);
                    if (nextId === toAccountId) {
                      setToAccountId(accounts.find((a) => a.id !== nextId)?.id ?? '');
                    }
                  }}
                  required
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="qa-to">To Account</Label>
                <Select
                  id="qa-to"
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  required
                >
                  <option value="">Select destination...</option>
                  {accounts
                    .filter((a) => a.id !== accountId)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </Select>
              </div>
            </div>
          ) : (
            <div>
              <Label htmlFor="qa-account">Account</Label>
              <Select
                id="qa-account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <Label htmlFor="qa-payee">
              {mode === 'transfer' ? 'Description (optional)' : 'Payee'}
            </Label>
            <Input
              id="qa-payee"
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              placeholder={
                mode === 'transfer'
                  ? 'e.g., Credit card payoff'
                  : mode === 'income'
                    ? 'e.g., Acme Corp Payroll'
                    : 'e.g., Trader Joes'
              }
              required={mode !== 'transfer'}
            />
          </div>

          {mode !== 'transfer' && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label htmlFor={isSplit ? undefined : 'qa-category'} className="mb-0">
                  Category
                </Label>
                <button
                  type="button"
                  onClick={() => setIsSplit((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sage hover:underline cursor-pointer"
                >
                  <Split className="h-3.5 w-3.5" />
                  {isSplit ? 'Use single category' : 'Split transaction'}
                </button>
              </div>

              {!isSplit ? (
                <>
                  <CategorySelect
                    id="qa-category"
                    groups={relevantGroups}
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                  />
                  {relevantGroups.length === 0 && (
                    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-surface-subtle px-2.5 py-2 text-xs text-ink-muted">
                      <span>
                        No {mode} categories yet.{' '}
                        {groupsForMode.length > 0
                          ? `Add one to "${groupsForMode[0].name}" to categorize this transaction.`
                          : 'Create a group and category on the Budget page.'}
                      </span>
                      {groupsForMode.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setCatModalOpen(true)}
                          className="shrink-0 font-medium text-sage hover:underline cursor-pointer"
                        >
                          + Add category
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <SplitEditor
                  splits={splits}
                  onChange={setSplits}
                  groups={relevantGroups}
                  totalAbsCents={totalAbsCents}
                  currency={currency}
                  locale={locale}
                />
              )}
            </div>
          )}

          <div>
            <Label htmlFor="qa-notes">Notes (optional)</Label>
            <Input
              id="qa-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add a quick note..."
            />
          </div>

          {error && (
            <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={createTx.isPending}>
              {createTx.isPending ? 'Saving...' : 'Save Transaction'}
            </Button>
          </div>
        </form>
      )}
      </Modal>
      <CategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        groups={groupsForMode}
        defaultGroupId={groupsForMode[0]?.id}
        onCreated={(created) => {
          if (!isSplit) setCategoryId(created.id);
        }}
      />
    </>
  );
}
