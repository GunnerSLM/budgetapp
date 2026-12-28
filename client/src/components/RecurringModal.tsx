import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  centsToInputString,
  parseCurrencyToCents,
  todayIsoDate,
  type AccountWithBalance,
  type CategoryGroupWithCategories,
  type RecurringCadence,
  type RecurringItemDetail,
} from '@budgetapp/shared';
import { useCreateRecurring, useDeleteRecurring, useUpdateRecurring } from '../hooks/useApi';
import { Button, ConfirmDialog, Input, Label, Modal, Select } from './ui';
import { CategorySelect } from './CategorySelect';

export function RecurringModal({
  open,
  onClose,
  accounts,
  groups,
  item,
}: {
  open: boolean;
  onClose: () => void;
  accounts: AccountWithBalance[];
  groups: CategoryGroupWithCategories[];
  item?: RecurringItemDetail | null;
}) {
  const createRec = useCreateRecurring();
  const updateRec = useUpdateRecurring();
  const deleteRec = useDeleteRecurring();

  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [name, setName] = useState('');
  const [payeePattern, setPayeePattern] = useState('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [cadence, setCadence] = useState<RecurringCadence>('monthly');
  const [nextDueDate, setNextDueDate] = useState(todayIsoDate());
  const [isActive, setIsActive] = useState(true);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const lastItemIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastItemIdRef.current = null;
      return;
    }
    const itemId = item?.id ?? null;
    if (!wasOpenRef.current || lastItemIdRef.current !== itemId) {
      wasOpenRef.current = true;
      lastItemIdRef.current = itemId;
      if (item) {
        setKind(item.amountCents < 0 ? 'expense' : 'income');
        setName(item.name);
        setPayeePattern(item.payeePattern);
        setAccountId(item.accountId);
        setCategoryId(item.categoryId);
        setAmount(centsToInputString(Math.abs(item.amountCents)));
        setCadence(item.cadence);
        setNextDueDate(item.nextDueDate);
        setIsActive(item.isActive);
      } else {
        setKind('expense');
        setName('');
        setPayeePattern('');
        setAccountId(accounts[0]?.id ?? '');
        const firstExpenseCat =
          groups.find((g) => g.kind === 'expense' && g.categories.length > 0)?.categories[0]?.id ??
          '';
        setCategoryId(firstExpenseCat);
        setAmount('');
        setCadence('monthly');
        setNextDueDate(todayIsoDate());
        setIsActive(true);
      }
      setConfirmDeleteOpen(false);
      setError(null);
    }
  }, [open, item, accounts, groups]);

  useEffect(() => {
    if (!open) return;
    if (accounts.length > 0) {
      setAccountId((prev) => prev || accounts[0]?.id || '');
    }
    if (groups.length > 0) {
      const fallbackCat =
        groups.find((g) => g.kind === kind && g.categories.length > 0)?.categories[0]?.id ?? '';
      if (fallbackCat) {
        setCategoryId((prev) => prev || fallbackCat);
      }
    }
  }, [open, accounts, groups, kind]);

  const relevantGroups = groups.filter((g) => g.kind === kind && g.categories.length > 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const absCents = parseCurrencyToCents(amount);
    if (absCents === null || absCents <= 0) {
      setError('Please enter a positive expected amount.');
      return;
    }

    const signed = kind === 'expense' ? -absCents : absCents;

    try {
      const payload = {
        name: name.trim(),
        payeePattern: payeePattern.trim() || name.trim(),
        accountId,
        categoryId,
        amountCents: signed,
        cadence,
        nextDueDate,
        isActive,
      };
      if (item) {
        await updateRec.mutateAsync({ id: item.id, input: payload });
      } else {
        await createRec.mutateAsync(payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save recurring item');
    }
  };

  const handleDelete = async () => {
    if (!item) return;
    try {
      await deleteRec.mutateAsync(item.id);
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to delete recurring item');
    }
  };

  const isPending = createRec.isPending || updateRec.isPending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? 'Edit Recurring Item' : 'New Recurring Bill / Income'}
      subtitle="Shows as an upcoming reminder on Overview and auto-matches during CSV/OFX import."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 rounded-xl bg-surface-subtle p-1" role="group" aria-label="Recurring item type">
          <button
            type="button"
            aria-pressed={kind === 'expense'}
            onClick={() => {
              setKind('expense');
              setCategoryId(
                groups.find((g) => g.kind === 'expense' && g.categories.length > 0)?.categories[0]
                  ?.id ?? '',
              );
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
              kind === 'expense' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
            }`}
          >
            Bill / Expense
          </button>
          <button
            type="button"
            aria-pressed={kind === 'income'}
            onClick={() => {
              setKind('income');
              setCategoryId(
                groups.find((g) => g.kind === 'income' && g.categories.length > 0)?.categories[0]
                  ?.id ?? '',
              );
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
              kind === 'income' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
            }`}
          >
            Income
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rec-name">Name</Label>
            <Input
              id="rec-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Rent, Spotify, Paycheck"
              required
              autoFocus
            />
          </div>
          <div>
            <Label htmlFor="rec-pattern">Import Match Keyword</Label>
            <Input
              id="rec-pattern"
              value={payeePattern}
              onChange={(e) => setPayeePattern(e.target.value)}
              placeholder="e.g., SPOTIFY"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rec-amount">Expected Amount</Label>
            <Input
              id="rec-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="tabular-nums"
              required
            />
          </div>
          <div>
            <Label htmlFor="rec-cadence">Cadence</Label>
            <Select
              id="rec-cadence"
              value={cadence}
              onChange={(e) => setCadence(e.target.value as RecurringCadence)}
            >
              <option value="weekly">Weekly</option>
              <option value="biweekly">Biweekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rec-account">Account</Label>
            <Select
              id="rec-account"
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
          <div>
            <Label htmlFor="rec-category">Category</Label>
            <CategorySelect
              id="rec-category"
              groups={relevantGroups}
              showEmptyOption={relevantGroups.length === 0}
              emptyLabel={`No ${kind} categories yet`}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              required
            />
          </div>
        </div>

        <div>
          <Label htmlFor="rec-due">Next Due Date</Label>
          <Input
            id="rec-due"
            type="date"
            value={nextDueDate}
            onChange={(e) => setNextDueDate(e.target.value)}
            required
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="accent-sage"
          />
          Active reminder
        </label>

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          {item ? (
            <Button
              variant="danger"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleteRec.isPending}
            >
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          ) : (
            <div />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Saving...' : item ? 'Save Changes' : 'Create Recurring'}
            </Button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete recurring item?"
        message={`Delete recurring reminder "${item?.name ?? ''}"? Existing logged transactions will not be deleted.`}
        confirmLabel="Delete Reminder"
        isPending={deleteRec.isPending}
      />
    </Modal>
  );
}
