import { useMemo, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import type { CategoryGroupWithCategories, TransactionDetail } from '@budgetapp/shared';
import { usePopoverDismiss } from '../hooks/usePopoverDismiss';
import { getInlineCategoryGroups, getInlineCategoryKind } from '../lib/transactionActions';
import { CategoryListbox } from './CategoryListbox';

export interface InlineCategoryPickerProps {
  transaction: TransactionDetail;
  categoryGroups: CategoryGroupWithCategories[];
  isOpen: boolean;
  isPending: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelectCategory: (categoryId: string | null, categoryName: string | null) => void;
}

export function InlineCategoryPicker({
  transaction,
  categoryGroups,
  isOpen,
  isPending,
  onToggle,
  onClose,
  onSelectCategory,
}: InlineCategoryPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const kind = getInlineCategoryKind(transaction);
  const filteredGroups = useMemo(
    () => getInlineCategoryGroups(categoryGroups, transaction),
    [categoryGroups, transaction],
  );

  usePopoverDismiss(isOpen, containerRef, onClose);

  if (!kind) return null;

  const isCategorized = Boolean(transaction.categoryName);
  const pillClasses = isCategorized
    ? 'bg-surface-subtle text-ink-muted hover:text-ink hover:bg-border-soft/60'
    : 'bg-amber-soft text-amber hover:opacity-85';

  return (
    <div
      ref={containerRef}
      className="relative inline-flex max-w-full"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={
          transaction.categoryName
            ? `Change category from ${transaction.categoryName}`
            : 'Assign category'
        }
        disabled={isPending}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${pillClasses}`}
      >
        <span className="truncate">{transaction.categoryName ?? 'Uncategorized'}</span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
      </button>

      {isOpen && (
        <CategoryListbox
          groups={filteredGroups}
          ariaLabel={kind === 'income' ? 'Income categories' : 'Expense categories'}
          emptyMessage={`No ${kind} categories available`}
          selectedCategoryId={transaction.categoryId}
          showUncategorizedOption={Boolean(transaction.categoryId)}
          onSelect={onSelectCategory}
          className="left-0 top-full z-30 mt-1.5 w-60 shadow-lg"
        />
      )}
    </div>
  );
}
