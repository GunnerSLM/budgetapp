import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Sparkles, Split, Trash2 } from 'lucide-react';
import {
  centsToInputString,
  parseCurrencyToCents,
  type TransactionDetail,
} from '@budgetapp/shared';
import {
  useAccounts,
  useCategories,
  useDeleteTransaction,
  useSettings,
  useUpdateTransaction,
} from '../hooks/useApi';
import { Button, ConfirmDialog, Drawer, Input, Label, Select } from './ui';
import { CategoryModal } from './CategoryModal';
import { CategorySelect } from './CategorySelect';
import { RuleModal } from './RuleModal';
import { SplitEditor, validateAndBuildSplits, type SplitRow } from './SplitEditor';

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

  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState('');
  const [payee, setPayee] = useState('');
  const [amount, setAmount] = useState('');
  const [isExpense, setIsExpense] = useState(true);
  const [categoryId, setCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const [isSplit, setIsSplit] = useState(false);
  const [splits, setSplits] = useState<SplitRow[]>([]);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  useEffect(() => {
    if (!transaction) return;
    setAccountId(transaction.accountId);
    setDate(transaction.date);
    setPayee(transaction.payee);
    setIsExpense(transaction.amountCents < 0);
    setAmount(centsToInputString(Math.abs(transaction.amountCents)));
    setCategoryId(transaction.categoryId ?? '');
    setNotes(transaction.notes ?? '');
    if (transaction.splits.length >= 2) {
      setIsSplit(true);
      setSplits(
        transaction.splits.map((s) => ({
          categoryId: s.categoryId,
          amount: centsToInputString(Math.abs(s.amountCents)),
          memo: s.memo ?? '',
        })),
      );
    } else {
      setIsSplit(false);
      setSplits([
        { categoryId: transaction.categoryId ?? '', amount: '', memo: '' },
        { categoryId: '', amount: '', memo: '' },
      ]);
    }
    setError(null);
  }, [transaction]);

  const groupsForKind = useMemo(() => {
    const kind = isExpense ? 'expense' : 'income';
    return categoryGroups.filter((g) => g.kind === kind);
  }, [categoryGroups, isExpense]);

  const relevantGroups = useMemo(
    () => groupsForKind.filter((g) => g.categories.length > 0),
    [groupsForKind],
  );

  const totalAbsCents = useMemo(() => {
    const p = parseCurrencyToCents(amount);
    return p !== null && p > 0 ? p : 0;
  }, [amount]);

  if (!transaction) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedAbs = parseCurrencyToCents(amount);
    if (parsedAbs === null || parsedAbs <= 0) {
      setError('Please enter a positive amount.');
      return;
    }

    const sign: 1 | -1 = isExpense ? -1 : 1;
    const signedAmount = parsedAbs * sign;

    try {
      if (transaction.isTransfer) {
        await updateTx.mutateAsync({
          id: transaction.id,
          input: {
            date,
            payee: payee.trim(),
            notes: notes.trim() || null,
            amountCents: signedAmount,
          },
        });
      } else if (isSplit) {
        const splitValidation = validateAndBuildSplits(splits, parsedAbs, sign);
        if (!splitValidation.ok) {
          setError(splitValidation.error);
          return;
        }
        await updateTx.mutateAsync({
          id: transaction.id,
          input: {
            accountId,
            date,
            payee: payee.trim(),
            notes: notes.trim() || null,
            amountCents: signedAmount,
            categoryId: null,
            splits: splitValidation.splits,
          },
        });
      } else {
        await updateTx.mutateAsync({
          id: transaction.id,
          input: {
            accountId,
            date,
            payee: payee.trim(),
            notes: notes.trim() || null,
            amountCents: signedAmount,
            categoryId: categoryId || null,
            splits: [],
          },
        });
      }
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
      <form onSubmit={handleSave} className="space-y-4">
        {transaction.isTransfer && (
          <div className="flex items-center gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-muted">
            <ArrowLeftRight className="h-4 w-4 shrink-0 text-sage" />
            <span>
              Editing the date, amount, or notes updates both sides of this transfer. Transfers are
              excluded from budget spending.
            </span>
          </div>
        )}

        {!transaction.isTransfer && (
          <div className="grid grid-cols-2 rounded-xl bg-surface-subtle p-1" role="group" aria-label="Transaction kind">
            <button
              type="button"
              aria-pressed={isExpense}
              onClick={() => {
                if (!isExpense) {
                  setIsExpense(true);
                  setCategoryId('');
                  setSplits((prev) => prev.map((row) => ({ ...row, categoryId: '' })));
                }
              }}
              className={`rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
                isExpense ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
              }`}
            >
              Expense
            </button>
            <button
              type="button"
              aria-pressed={!isExpense}
              onClick={() => {
                if (isExpense) {
                  setIsExpense(false);
                  setCategoryId('');
                  setSplits((prev) => prev.map((row) => ({ ...row, categoryId: '' })));
                }
              }}
              className={`rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
                !isExpense ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
              }`}
            >
              Income
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="ed-amount">Amount</Label>
            <Input
              id="ed-amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="tabular-nums font-medium"
              required
            />
          </div>
          <div>
            <Label htmlFor="ed-date">Date</Label>
            <Input
              id="ed-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>
        </div>

        {!transaction.isTransfer && (
          <div>
            <Label htmlFor="ed-account">Account</Label>
            <Select
              id="ed-account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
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
          <Label htmlFor="ed-payee">Payee</Label>
          <Input
            id="ed-payee"
            value={payee}
            onChange={(e) => setPayee(e.target.value)}
            required
          />
        </div>

        {!transaction.isTransfer && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor={isSplit ? undefined : 'ed-category'} className="mb-0">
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
                  id="ed-category"
                  groups={relevantGroups}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                />
                {relevantGroups.length === 0 && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-surface-subtle px-2.5 py-2 text-xs text-ink-muted">
                    <span>
                      No {isExpense ? 'expense' : 'income'} categories yet.{' '}
                      {groupsForKind.length > 0
                        ? `Add one to "${groupsForKind[0].name}" to categorize this transaction.`
                        : 'Create a group and category on the Budget page.'}
                    </span>
                    {groupsForKind.length > 0 && (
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
                amountColWidth="92px"
              />
            )}
          </div>
        )}

        <div>
          <Label htmlFor="ed-notes">Notes</Label>
          <Input
            id="ed-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes..."
          />
        </div>

        {!transaction.isTransfer && payee.trim() && (
          <button
            type="button"
            onClick={() => setRuleModalOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sage hover:underline cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Create auto-categorization rule for &ldquo;{payee.trim()}&rdquo;
          </button>
        )}

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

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
      </form>
      <RuleModal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        groups={categoryGroups}
        initialPattern={payee.trim()}
        initialCategoryId={categoryId}
      />
      <CategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        groups={groupsForKind}
        defaultGroupId={groupsForKind[0]?.id}
        onCreated={(created) => {
          if (!isSplit) setCategoryId(created.id);
        }}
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
