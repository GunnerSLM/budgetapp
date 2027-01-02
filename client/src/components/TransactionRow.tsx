import { ArrowLeftRight, Split } from 'lucide-react';
import {
  formatCents,
  type CategoryGroupWithCategories,
  type TransactionDetail,
} from '@budgetapp/shared';
import { InlineCategoryPicker } from './InlineCategoryPicker';
import { Badge } from './ui';

export interface TransactionRowProps {
  transaction: TransactionDetail;
  categoryGroups: CategoryGroupWithCategories[];
  currency: string;
  locale: string;
  isPickerOpen: boolean;
  isCategorizing: boolean;
  isSelected?: boolean;
  showMobileCheckbox?: boolean;
  onToggleSelect?: (txId: string) => void;
  onOpenDrawer: (tx: TransactionDetail) => void;
  onTogglePicker: (txId: string) => void;
  onClosePicker: () => void;
  onSelectCategory: (
    tx: TransactionDetail,
    categoryId: string | null,
    categoryName: string | null,
  ) => void;
}

export function TransactionRow({
  transaction: tx,
  categoryGroups,
  currency,
  locale,
  isPickerOpen,
  isCategorizing,
  isSelected = false,
  showMobileCheckbox = false,
  onToggleSelect,
  onOpenDrawer,
  onTogglePicker,
  onClosePicker,
  onSelectCategory,
}: TransactionRowProps) {
  return (
    <div
      onClick={() => onOpenDrawer(tx)}
      className={`flex min-h-[60px] w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors first:rounded-t-2xl last:rounded-b-2xl cursor-pointer sm:min-h-0 sm:items-center sm:gap-4 sm:px-5 ${
        isSelected ? 'bg-sage-soft/35 hover:bg-sage-soft/45' : 'hover:bg-surface-subtle/50'
      }`}
    >
      {onToggleSelect && (
        <div
          className={`${showMobileCheckbox ? 'flex' : 'hidden sm:flex'} shrink-0 items-center pt-0.5 sm:pt-0`}
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(tx.id)}
            aria-label={`Select ${tx.payee}`}
            className="h-4 w-4 rounded border-border-soft accent-sage cursor-pointer"
          />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDrawer(tx);
            }}
            className="min-w-0 truncate text-left text-sm font-medium text-ink hover:underline cursor-pointer"
          >
            {tx.payee}
          </button>
          {tx.notes && (
            <span className="hidden truncate text-xs text-ink-muted sm:inline">— {tx.notes}</span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          {tx.isTransfer ? (
            <Badge tone="sage" className="max-w-full">
              <ArrowLeftRight className="h-3 w-3 shrink-0" />
              <span className="truncate">
                Transfer {tx.transferPeerAccountName ? `↔ ${tx.transferPeerAccountName}` : ''}
              </span>
            </Badge>
          ) : tx.splits.length >= 2 ? (
            <button
              type="button"
              aria-label={`Edit Category Split (${tx.splits.length} splits)`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenDrawer(tx);
              }}
              className="inline-flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink hover:bg-border-soft/60 cursor-pointer"
            >
              <Split className="h-3 w-3 shrink-0" />
              <span>Split ({tx.splits.length})</span>
            </button>
          ) : (
            <InlineCategoryPicker
              transaction={tx}
              categoryGroups={categoryGroups}
              isOpen={isPickerOpen}
              isPending={isCategorizing}
              onToggle={() => onTogglePicker(tx.id)}
              onClose={onClosePicker}
              onSelectCategory={(categoryId, categoryName) =>
                onSelectCategory(tx, categoryId, categoryName)
              }
            />
          )}
          {tx.accountName && (
            <span className="truncate text-xs text-ink-muted">{tx.accountName}</span>
          )}
        </div>
      </div>

      <div
        className={`shrink-0 text-right text-sm font-semibold tabular-nums ${
          tx.isTransfer ? 'text-ink-muted' : tx.amountCents > 0 ? 'text-sage' : 'text-ink'
        }`}
      >
        {formatCents(tx.amountCents, currency, locale, { showSign: true })}
      </div>
    </div>
  );
}
