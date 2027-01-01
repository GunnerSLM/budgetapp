import { useEffect, useMemo, useRef } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { CategoryGroupWithCategories, TransactionDetail } from '@budgetapp/shared';
import { getInlineCategoryGroups, getInlineCategoryKind } from '../lib/transactionActions';
import { DEFAULT_CATEGORY_COLOR } from './ui';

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

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onClose]);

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
        <div
          role="listbox"
          aria-label={kind === 'income' ? 'Income categories' : 'Expense categories'}
          className="absolute left-0 top-full z-30 mt-1.5 w-60 max-h-64 overflow-y-auto rounded-xl border border-border-soft bg-surface p-1.5 shadow-lg"
        >
          {transaction.categoryId && (
            <button
              type="button"
              role="option"
              aria-selected={false}
              onClick={(e) => {
                e.stopPropagation();
                onSelectCategory(null, null);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-amber hover:bg-surface-subtle cursor-pointer"
            >
              <span>Uncategorized</span>
            </button>
          )}

          {filteredGroups.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-ink-muted">
              No {kind} categories available
            </div>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.id} className="mt-1 first:mt-0">
                <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  {group.name}
                </div>
                {group.categories.map((cat) => {
                  const isSelected = cat.id === transaction.categoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCategory(cat.id, cat.name);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-sage-soft text-sage font-medium'
                          : 'text-ink hover:bg-surface-subtle'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: cat.color || DEFAULT_CATEGORY_COLOR }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{cat.name}</span>
                      </span>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
