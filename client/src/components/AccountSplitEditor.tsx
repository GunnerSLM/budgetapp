import { Plus, Trash2 } from 'lucide-react';
import {
  formatCents,
  parseCurrencyToCents,
  type AccountWithBalance,
} from '@budgetapp/shared';
import { Badge, Input, Select } from './ui';
import {
  computeAccountSplitCents,
  parsePercentage,
  PERCENT_TOLERANCE,
  type AccountSplitMode,
  type AccountSplitRow,
} from '../lib/transactionForm';

function formatRemainingPercent(remaining: number): string {
  if (Math.abs(remaining) <= PERCENT_TOLERANCE) return '0%';
  const rounded = Math.round(remaining * 100) / 100;
  return `${rounded === 0 ? 0 : rounded}%`;
}

export function AccountSplitEditor({
  rows,
  onChange,
  mode,
  onModeChange,
  accounts,
  totalAbsCents,
  currency,
  locale,
  amountColWidth = '100px',
}: {
  rows: AccountSplitRow[];
  onChange: (next: AccountSplitRow[]) => void;
  mode: AccountSplitMode;
  onModeChange: (nextMode: AccountSplitMode) => void;
  accounts: AccountWithBalance[];
  totalAbsCents: number;
  currency: string;
  locale: string;
  amountColWidth?: string;
}) {
  const isPercent = mode === 'percent';

  const hasNegativeRow = rows.some((row) => {
    const val = isPercent ? parsePercentage(row.amount) : parseCurrencyToCents(row.amount);
    return val !== null && val < 0;
  });

  const selectedIds = rows.map((row) => row.accountId).filter(Boolean);
  const hasDuplicateAccount = new Set(selectedIds).size !== selectedIds.length;

  let badgeTone: 'sage' | 'amber' | 'terracotta';
  let badgeLabel: string;

  if (isPercent) {
    const sumPct = rows.reduce((acc, row) => {
      const p = parsePercentage(row.amount);
      return acc + (p !== null && p > 0 ? p : 0);
    }, 0);
    const remainingPct = 100 - sumPct;

    badgeTone =
      hasNegativeRow || hasDuplicateAccount
        ? 'terracotta'
        : Math.abs(remainingPct) <= PERCENT_TOLERANCE
          ? 'sage'
          : remainingPct < -PERCENT_TOLERANCE
            ? 'terracotta'
            : 'amber';

    badgeLabel = hasNegativeRow
      ? 'Account Split percentages must be positive'
      : hasDuplicateAccount
        ? 'Accounts must be distinct'
        : `Remaining: ${formatRemainingPercent(remainingPct)}`;
  } else {
    const sumAbsCents = rows.reduce((acc, row) => {
      const c = parseCurrencyToCents(row.amount);
      return acc + (c !== null && c > 0 ? c : 0);
    }, 0);
    const remainingCents = totalAbsCents - sumAbsCents;

    badgeTone =
      hasNegativeRow || hasDuplicateAccount
        ? 'terracotta'
        : remainingCents === 0 && totalAbsCents > 0
          ? 'sage'
          : remainingCents < 0
            ? 'terracotta'
            : 'amber';

    badgeLabel = hasNegativeRow
      ? 'Account Split amounts must be positive'
      : hasDuplicateAccount
        ? 'Accounts must be distinct'
        : `Remaining: ${formatCents(remainingCents, currency, locale)}`;
  }

  const computedCents = isPercent ? computeAccountSplitCents(rows, totalAbsCents) : null;

  const handleAddRow = () => {
    const usedIds = new Set(rows.map((r) => r.accountId).filter(Boolean));
    const nextAccountId = accounts.find((a) => !usedIds.has(a.id))?.id ?? '';
    onChange([...rows, { accountId: nextAccountId, amount: '' }]);
  };

  return (
    <div className="space-y-2 rounded-xl border border-border-soft bg-surface-subtle/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-ink-muted">Account Split</span>
          <div
            className="inline-flex rounded-lg border border-border-soft bg-surface p-0.5"
            role="group"
            aria-label="Account split input mode"
          >
            <button
              type="button"
              aria-pressed={mode === 'amount'}
              onClick={() => onModeChange('amount')}
              className={`rounded-md px-2 py-0.5 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'amount'
                  ? 'bg-surface-subtle text-ink shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              $
            </button>
            <button
              type="button"
              aria-pressed={mode === 'percent'}
              onClick={() => onModeChange('percent')}
              className={`rounded-md px-2 py-0.5 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'percent'
                  ? 'bg-surface-subtle text-ink shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              %
            </button>
          </div>
        </div>
        <Badge tone={badgeTone} className="tabular-nums">
          {badgeLabel}
        </Badge>
      </div>

      {rows.map((row, idx) => {
        const parsedRow = isPercent
          ? parsePercentage(row.amount)
          : parseCurrencyToCents(row.amount);
        const isNegative = parsedRow !== null && parsedRow < 0;
        const otherSelectedIds = new Set(
          rows.filter((_, i) => i !== idx).map((r) => r.accountId).filter(Boolean),
        );
        const rowComputedCents = computedCents ? computedCents[idx] : null;

        return (
          <div
            key={idx}
            className="grid gap-2 items-center"
            style={{
              gridTemplateColumns: isPercent
                ? '1fr 78px minmax(68px, auto) auto'
                : `1fr ${amountColWidth} auto`,
            }}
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
              aria-label={`Account split line ${idx + 1} ${isPercent ? 'percentage' : 'amount'}`}
              value={row.amount}
              onChange={(e) => {
                const next = [...rows];
                next[idx] = { ...next[idx], amount: e.target.value };
                onChange(next);
              }}
              placeholder={isPercent ? '0%' : '0.00'}
              className={`tabular-nums ${isNegative ? 'border-terracotta focus:border-terracotta' : ''}`}
            />
            {isPercent && (
              <span
                className={`text-right text-xs tabular-nums whitespace-nowrap ${
                  rowComputedCents !== null && rowComputedCents <= 0
                    ? 'text-terracotta font-medium'
                    : 'text-ink-muted'
                }`}
              >
                {rowComputedCents !== null ? formatCents(rowComputedCents, currency, locale) : '—'}
              </span>
            )}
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
