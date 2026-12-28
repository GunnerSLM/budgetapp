import { Plus, Trash2 } from 'lucide-react';
import {
  formatCents,
  parseCurrencyToCents,
  type AccountWithBalance,
} from '@budgetapp/shared';
import { Badge, Input, Select } from './ui';
import type { AccountSplitRow } from '../lib/transactionForm';

export function AccountSplitEditor({
  rows,
  onChange,
  accounts,
  totalAbsCents,
  currency,
  locale,
  amountColWidth = '100px',
}: {
  rows: AccountSplitRow[];
  onChange: (next: AccountSplitRow[]) => void;
  accounts: AccountWithBalance[];
  totalAbsCents: number;
  currency: string;
  locale: string;
  amountColWidth?: string;
}) {
  const hasNegativeRow = rows.some((row) => {
    const c = parseCurrencyToCents(row.amount);
    return c !== null && c < 0;
  });

  const selectedIds = rows.map((row) => row.accountId).filter(Boolean);
  const hasDuplicateAccount = new Set(selectedIds).size !== selectedIds.length;

  const sumAbsCents = rows.reduce((acc, row) => {
    const c = parseCurrencyToCents(row.amount);
    return acc + (c !== null && c > 0 ? c : 0);
  }, 0);

  const remainingCents = totalAbsCents - sumAbsCents;

  const badgeTone =
    hasNegativeRow || hasDuplicateAccount
      ? 'terracotta'
      : remainingCents === 0 && totalAbsCents > 0
        ? 'sage'
        : remainingCents < 0
          ? 'terracotta'
          : 'amber';

  const badgeLabel = hasNegativeRow
    ? 'Account Split amounts must be positive'
    : hasDuplicateAccount
      ? 'Accounts must be distinct'
      : `Remaining: ${formatCents(remainingCents, currency, locale)}`;

  const handleAddRow = () => {
    const usedIds = new Set(rows.map((r) => r.accountId).filter(Boolean));
    const nextAccountId = accounts.find((a) => !usedIds.has(a.id))?.id ?? '';
    onChange([...rows, { accountId: nextAccountId, amount: '' }]);
  };

  return (
    <div className="space-y-2 rounded-xl border border-border-soft bg-surface-subtle/60 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-muted">Account Split breakdown</span>
        <Badge tone={badgeTone} className="tabular-nums">
          {badgeLabel}
        </Badge>
      </div>

      {rows.map((row, idx) => {
        const parsedRow = parseCurrencyToCents(row.amount);
        const isNegative = parsedRow !== null && parsedRow < 0;
        const otherSelectedIds = new Set(
          rows.filter((_, i) => i !== idx).map((r) => r.accountId).filter(Boolean),
        );

        return (
          <div
            key={idx}
            className="grid gap-2 items-center"
            style={{ gridTemplateColumns: `1fr ${amountColWidth} auto` }}
          >
            <Select
              aria-label={`Account split line ${idx + 1} account`}
              value={row.accountId}
              onChange={(e) => {
                const next = [...rows];
                next[idx] = { ...next[idx], accountId: e.target.value };
                onChange(next);
              }}
            >
              <option value="">Account...</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id} disabled={otherSelectedIds.has(a.id)}>
                  {a.name}
                </option>
              ))}
            </Select>
            <Input
              aria-label={`Account split line ${idx + 1} amount`}
              value={row.amount}
              onChange={(e) => {
                const next = [...rows];
                next[idx] = { ...next[idx], amount: e.target.value };
                onChange(next);
              }}
              placeholder="0.00"
              className={`tabular-nums ${isNegative ? 'border-terracotta focus:border-terracotta' : ''}`}
            />
            <button
              type="button"
              disabled={rows.length <= 2}
              onClick={() => onChange(rows.filter((_, i) => i !== idx))}
              className="rounded-lg p-1.5 text-ink-muted hover:text-terracotta disabled:opacity-30 cursor-pointer"
              aria-label={`Remove account split line ${idx + 1}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        disabled={rows.length >= accounts.length}
        onClick={handleAddRow}
        className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink disabled:opacity-40 cursor-pointer pt-1"
      >
        <Plus className="h-3.5 w-3.5" /> Add account line
      </button>
    </div>
  );
}
