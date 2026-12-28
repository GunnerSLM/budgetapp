import React, { useEffect, useState } from 'react';
import {
  centsToInputString,
  parseCurrencyToCents,
  todayIsoDate,
  type AccountType,
  type AccountWithBalance,
} from '@budgetapp/shared';
import { useCreateAccount, useUpdateAccount } from '../hooks/useApi';
import { Button, Input, Label, Modal, Select } from './ui';

export function AccountModal({
  open,
  onClose,
  account,
}: {
  open: boolean;
  onClose: () => void;
  account?: AccountWithBalance | null;
}) {
  const createAccount = useCreateAccount();
  const updateAccount = useUpdateAccount();

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [openingBalance, setOpeningBalance] = useState('0.00');
  const [openingDate, setOpeningDate] = useState(todayIsoDate());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (account) {
      setName(account.name);
      setType(account.type);
      setOpeningBalance(centsToInputString(account.openingBalanceCents));
      setOpeningDate(account.openingBalanceDate);
    } else {
      setName('');
      setType('checking');
      setOpeningBalance('0.00');
      setOpeningDate(todayIsoDate());
    }
    setError(null);
  }, [open, account]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cents = parseCurrencyToCents(openingBalance);
    if (cents === null) {
      setError('Please enter a valid opening balance.');
      return;
    }

    try {
      if (account) {
        await updateAccount.mutateAsync({
          id: account.id,
          input: {
            name: name.trim(),
            type,
            openingBalanceCents: cents,
            openingBalanceDate: openingDate,
          },
        });
      } else {
        await createAccount.mutateAsync({
          name: name.trim(),
          type,
          openingBalanceCents: cents,
          openingBalanceDate: openingDate,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save account');
    }
  };

  const isPending = createAccount.isPending || updateAccount.isPending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={account ? 'Edit Account' : 'Add Account'}
      subtitle="Track cash, checking, savings, or credit card balances."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="acct-name">Account Name</Label>
          <Input
            id="acct-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Chase Checking, Sapphire Visa"
            required
            autoFocus
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <Label htmlFor="acct-type">Account Type</Label>
            <Select
              id="acct-type"
              value={type}
              onChange={(e) => setType(e.target.value as AccountType)}
            >
              <option value="checking">Checking</option>
              <option value="savings">Savings</option>
              <option value="credit_card">Credit Card</option>
              <option value="cash">Cash</option>
            </Select>
          </div>
          <div className="min-w-0">
            <Label htmlFor="acct-date">Opening Balance Date</Label>
            <Input
              id="acct-date"
              type="date"
              value={openingDate}
              onChange={(e) => setOpeningDate(e.target.value)}
              className="min-w-0"
              required
            />
          </div>
        </div>

        <div>
          <Label htmlFor="acct-balance">
            Opening Balance {type === 'credit_card' ? '(use negative for amount owed)' : ''}
          </Label>
          <Input
            id="acct-balance"
            inputMode="decimal"
            value={openingBalance}
            onChange={(e) => setOpeningBalance(e.target.value)}
            placeholder="0.00"
            className="tabular-nums"
            required
          />
        </div>

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} className="min-h-[44px] sm:min-h-0">
            Cancel
          </Button>
          <Button type="submit" disabled={isPending} className="min-h-[44px] sm:min-h-0">
            {isPending ? 'Saving...' : account ? 'Save Changes' : 'Create Account'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
