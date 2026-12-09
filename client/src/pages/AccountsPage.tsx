import { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  Banknote,
  CreditCard,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  formatCents,
  formatDisplayDate,
  type AccountType,
  type AccountWithBalance,
} from '@budgetapp/shared';
import {
  useAccounts,
  useDeleteAccount,
  useSettings,
  useUpdateAccount,
} from '../hooks/useApi';
import { AccountModal } from '../components/AccountModal';
import { Badge, Button, Card, ConfirmDialog, QueryErrorState } from '../components/ui';
import { PageSkeleton } from '../components/Skeletons';
import { useToast } from '../components/ToastProvider';

const TYPE_META: Record<AccountType, { label: string; icon: typeof Landmark }> = {
  checking: { label: 'Checking', icon: Landmark },
  savings: { label: 'Savings', icon: PiggyBank },
  cash: { label: 'Cash', icon: Banknote },
  credit_card: { label: 'Credit Card', icon: CreditCard },
};

export function AccountsPage({ onOpenTransfer }: { onOpenTransfer: () => void }) {
  const [showArchived, setShowArchived] = useState(false);
  const { data: accounts = [], isLoading, isError, error, refetch } = useAccounts(showArchived);
  const { data: settings } = useSettings();
  const updateAccount = useUpdateAccount();
  const deleteAccount = useDeleteAccount();
  const { showToast } = useToast();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AccountWithBalance | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AccountWithBalance | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const { cashAccounts, creditAccounts, activeCount, totalCash, totalCredit, netBalance } = useMemo(() => {
    const active = accounts.filter((a) => !a.isArchived);
    const cash = accounts.filter((a) => a.type !== 'credit_card');
    const credit = accounts.filter((a) => a.type === 'credit_card');

    const cashSum = active
      .filter((a) => a.type !== 'credit_card')
      .reduce((acc, a) => acc + a.balanceCents, 0);
    const creditSum = active
      .filter((a) => a.type === 'credit_card')
      .reduce((acc, a) => acc + a.balanceCents, 0);

    return {
      cashAccounts: cash,
      creditAccounts: credit,
      activeCount: active.length,
      totalCash: cashSum,
      totalCredit: creditSum,
      netBalance: cashSum + creditSum,
    };
  }, [accounts]);

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (account: AccountWithBalance) => {
    setEditing(account);
    setModalOpen(true);
  };

  const handleToggleArchive = async (account: AccountWithBalance) => {
    try {
      await updateAccount.mutateAsync({
        id: account.id,
        input: { isArchived: !account.isArchived },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update account');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteAccount.mutateAsync(pendingDelete.id);
      setPendingDelete(null);
    } catch (err) {
      setPendingDelete(null);
      showToast(err instanceof Error ? err.message : 'Failed to delete account');
    }
  };

  const renderAccountCard = (account: AccountWithBalance) => {
    const meta = TYPE_META[account.type];
    const Icon = meta.icon;
    return (
      <Card
        key={account.id}
        className={`p-5 transition-colors hover:border-sage/40 ${account.isArchived ? 'opacity-65' : ''}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-subtle text-ink-muted">
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">{account.name}</h3>
                {account.isArchived && <Badge>Archived</Badge>}
              </div>
              <p className="text-xs text-ink-muted mt-0.5">
                {meta.label} · {account.transactionCount}{' '}
                {account.transactionCount === 1 ? 'transaction' : 'transactions'}
              </p>
            </div>
          </div>

          <div className="text-right">
            <div
              className={`text-lg font-semibold tabular-nums ${
                account.balanceCents < 0 ? 'text-terracotta' : 'text-ink'
              }`}
            >
              {formatCents(account.balanceCents, currency, locale)}
            </div>
            <div className="text-[11px] text-ink-muted mt-0.5">
              {account.lastTransactionDate
                ? `Last activity ${formatDisplayDate(account.lastTransactionDate, locale)}`
                : `Opened ${formatDisplayDate(account.openingBalanceDate, locale)}`}
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-border-soft flex items-center justify-between text-xs text-ink-muted">
          <span className="tabular-nums">
            Opening: {formatCents(account.openingBalanceCents, currency, locale)}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => openEdit(account)}
              className="rounded-lg p-1.5 hover:bg-surface-subtle hover:text-ink cursor-pointer"
              title="Edit account"
              aria-label={`Edit ${account.name}`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleToggleArchive(account)}
              className="rounded-lg p-1.5 hover:bg-surface-subtle hover:text-ink cursor-pointer"
              title={account.isArchived ? 'Restore account' : 'Archive account'}
              aria-label={account.isArchived ? `Restore ${account.name}` : `Archive ${account.name}`}
            >
              {account.isArchived ? (
                <ArchiveRestore className="h-3.5 w-3.5" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setPendingDelete(account)}
              className="rounded-lg p-1.5 hover:bg-terracotta-soft hover:text-terracotta cursor-pointer"
              title="Delete account"
              aria-label={`Delete ${account.name}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Accounts</h1>
          <p className="text-sm text-ink-muted mt-0.5">
            Track your cash accounts and credit cards in one place.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={onOpenTransfer} disabled={activeCount < 2}>
            <ArrowLeftRight className="h-4 w-4" />
            Transfer
          </Button>
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Account
          </Button>
        </div>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <div className="text-xs font-medium text-ink-muted">Total Cash</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-sage">
            {formatCents(totalCash, currency, locale)}
          </div>
        </Card>
        <Card className="p-5">
          <div className="text-xs font-medium text-ink-muted">Credit Cards</div>
          <div
            className={`mt-1.5 text-2xl font-semibold tabular-nums ${
              totalCredit < 0 ? 'text-terracotta' : 'text-ink'
            }`}
          >
            {formatCents(totalCredit, currency, locale)}
          </div>
        </Card>
        <Card className="p-5">
          <div className="text-xs font-medium text-ink-muted">Net Balance</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">
            {formatCents(netBalance, currency, locale)}
          </div>
        </Card>
      </div>

      {isError ? (
        <QueryErrorState
          title="Could not load accounts"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <PageSkeleton cards={0} rows={4} />
      ) : accounts.length === 0 ? (
        <Card className="p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sage-soft text-sage mb-3">
            <Landmark className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-ink">No accounts yet</h2>
          <p className="text-sm text-ink-muted mt-1 max-w-sm mx-auto">
            Add your checking, savings, cash, or credit card accounts to start tracking balances
            and transactions.
          </p>
          <Button onClick={openCreate} className="mt-5">
            <Plus className="h-4 w-4" />
            Add your first account
          </Button>
        </Card>
      ) : (
        <div className="space-y-6">
          {cashAccounts.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted px-1">
                Cash & Bank Accounts
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {cashAccounts.map(renderAccountCard)}
              </div>
            </section>
          )}

          {creditAccounts.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted px-1">
                Credit Cards
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {creditAccounts.map(renderAccountCard)}
              </div>
            </section>
          )}
        </div>
      )}

      <div className="flex justify-end">
        <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="rounded border-border-soft accent-sage"
          />
          Show archived accounts
        </label>
      </div>

      <AccountModal open={modalOpen} onClose={() => setModalOpen(false)} account={editing} />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        title="Delete account?"
        message={`Delete "${pendingDelete?.name ?? ''}" and its ${pendingDelete?.transactionCount ?? 0} transaction(s)? This cannot be undone.`}
        confirmLabel="Delete Account"
        isPending={deleteAccount.isPending}
      />
    </div>
  );
}
