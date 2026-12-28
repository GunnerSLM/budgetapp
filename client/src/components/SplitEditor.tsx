import { Plus, Trash2 } from 'lucide-react';
import {
  formatCents,
  parseCurrencyToCents,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { Badge, Input } from './ui';
import { CategorySelect } from './CategorySelect';
import type { SplitRow } from '../lib/transactionForm';

export function SplitEditor({
  splits,
  onChange,
  groups,
  totalAbsCents,
  currency,
  locale,
  amountColWidth = '100px',
}: {
  splits: SplitRow[];
  onChange: (next: SplitRow[]) => void;
  groups: CategoryGroupWithCategories[];
  totalAbsCents: number;
  currency: string;
  locale: string;
  amountColWidth?: string;
}) {
  const hasNegativeRow = splits.some((s) => {
    const c = parseCurrencyToCents(s.amount);
    return c !== null && c < 0;
  });

  const splitSumAbsCents = splits.reduce((acc, s) => {
    const c = parseCurrencyToCents(s.amount);
    return acc + (c !== null && c > 0 ? c : 0);
  }, 0);

  const splitRemainingCents = totalAbsCents - splitSumAbsCents;

  return (
    <div className="space-y-2 rounded-xl border border-border-soft bg-surface-subtle/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-ink-muted">Category Split breakdown</span>
        <Badge
          tone={
            hasNegativeRow
              ? 'terracotta'
              : splitRemainingCents === 0 && totalAbsCents > 0
                ? 'sage'
                : splitRemainingCents < 0
                  ? 'terracotta'
                  : 'amber'
          }
          className="tabular-nums"
        >
          {hasNegativeRow
            ? 'Category Split amounts must be positive'
            : `Remaining: ${formatCents(splitRemainingCents, currency, locale)}`}
        </Badge>
      </div>

      {splits.map((row, idx) => {
        const parsedRow = parseCurrencyToCents(row.amount);
        const isNegative = parsedRow !== null && parsedRow < 0;
        return (
          <div
            key={idx}
            className="grid gap-2 items-center"
            style={{ gridTemplateColumns: `minmax(0, 1fr) ${amountColWidth} auto` }}
          >
            <CategorySelect
              groups={groups}
              emptyLabel="Category..."
              aria-label={`Split line ${idx + 1} category`}
              value={row.categoryId}
              className="min-h-[44px] min-w-0 sm:min-h-0"
              onChange={(e) => {
                const next = [...splits];
                next[idx] = { ...next[idx], categoryId: e.target.value };
                onChange(next);
              }}
            />
            <Input
              aria-label={`Split line ${idx + 1} amount`}
              inputMode="decimal"
              value={row.amount}
              onChange={(e) => {
                const next = [...splits];
                next[idx] = { ...next[idx], amount: e.target.value };
                onChange(next);
              }}
              placeholder="0.00"
              className={`min-h-[44px] min-w-0 tabular-nums sm:min-h-0 ${isNegative ? 'border-terracotta focus:border-terracotta' : ''}`}
            />
            <button
              type="button"
              disabled={splits.length <= 2}
              onClick={() => onChange(splits.filter((_, i) => i !== idx))}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:text-terracotta disabled:opacity-30 cursor-pointer sm:h-auto sm:w-auto sm:p-1.5"
              aria-label={`Remove split line ${idx + 1}`}
            >
              <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => onChange([...splits, { categoryId: '', amount: '', memo: '' }])}
        className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer sm:min-h-0 sm:pt-1"
      >
        <Plus className="h-3.5 w-3.5" /> Add category line
      </button>
    </div>
  );
}
