import { Plus, Trash2 } from 'lucide-react';
import {
  formatCents,
  parseCurrencyToCents,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { Badge, Input } from './ui';
import { CategorySelect } from './CategorySelect';
import { validateAndBuildSplits, type SplitRow } from '../lib/transactionForm';

export { validateAndBuildSplits, type SplitRow };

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
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-muted">Split breakdown</span>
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
            ? 'Split amounts must be positive'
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
            style={{ gridTemplateColumns: `1fr ${amountColWidth} auto` }}
          >
            <CategorySelect
              groups={groups}
              emptyLabel="Category..."
              aria-label={`Split line ${idx + 1} category`}
              value={row.categoryId}
              onChange={(e) => {
                const next = [...splits];
                next[idx] = { ...next[idx], categoryId: e.target.value };
                onChange(next);
              }}
            />
            <Input
              aria-label={`Split line ${idx + 1} amount`}
              value={row.amount}
              onChange={(e) => {
                const next = [...splits];
                next[idx] = { ...next[idx], amount: e.target.value };
                onChange(next);
              }}
              placeholder="0.00"
              className={`tabular-nums ${isNegative ? 'border-terracotta focus:border-terracotta' : ''}`}
            />
            <button
              type="button"
              disabled={splits.length <= 2}
              onClick={() => onChange(splits.filter((_, i) => i !== idx))}
              className="rounded-lg p-1.5 text-ink-muted hover:text-terracotta disabled:opacity-30 cursor-pointer"
              aria-label={`Remove split line ${idx + 1}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => onChange([...splits, { categoryId: '', amount: '', memo: '' }])}
        className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer pt-1"
      >
        <Plus className="h-3.5 w-3.5" /> Add split line
      </button>
    </div>
  );
}
