import { useMemo, useRef } from 'react';
import { ArrowRightLeft, ChevronUp, Tag, Trash2, X } from 'lucide-react';
import type { AccountWithBalance, CategoryGroupWithCategories } from '@budgetapp/shared';
import { usePopoverDismiss } from '../hooks/usePopoverDismiss';
import type { BulkSelectionSummary } from '../lib/bulkTransactions';
import { CategoryListbox } from './CategoryListbox';
import { Button } from './ui';

export type BulkPopoverKind = 'categorize' | 'account' | null;

export interface BulkActionBarProps {
  summary: BulkSelectionSummary;
  accounts: AccountWithBalance[];
  categoryGroups: CategoryGroupWithCategories[];
  activePopover: BulkPopoverKind;
  isPending: boolean;
  onTogglePopover: (kind: Exclude<BulkPopoverKind, null>) => void;
  onClosePopover: () => void;
  onClearSelection: () => void;
  onBulkCategorize: (categoryId: string | null, categoryName: string | null) => void;
  onBulkChangeAccount: (accountId: string, accountName: string) => void;
  onRequestDelete: () => void;
}

export function BulkActionBar({
  summary,
  accounts,
  categoryGroups,
  activePopover,
  isPending,
  onTogglePopover,
  onClosePopover,
  onClearSelection,
  onBulkCategorize,
  onBulkChangeAccount,
  onRequestDelete,
}: BulkActionBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);

  const filteredCategoryGroups = useMemo(() => {
    if (summary.categorizableKind !== 'expense' && summary.categorizableKind !== 'income') {
      return [];
    }
    return categoryGroups.filter(
      (g) => g.kind === summary.categorizableKind && g.categories.length > 0,
    );
  }, [categoryGroups, summary.categorizableKind]);

  const activeAccounts = useMemo(
    () => accounts.filter((a) => !a.isArchived),
    [accounts],
  );

  usePopoverDismiss(Boolean(activePopover), barRef, onClosePopover);

  if (summary.selectedCount === 0) return null;

  return (
    <div
      ref={barRef}
      role="region"
      aria-label="Bulk transaction actions"
      className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 md:bottom-4"
    >
      <div className="rounded-2xl border border-border-soft bg-surface/95 p-3 shadow-lg backdrop-blur-sm sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-ink tabular-nums">
              {summary.selectedCount} selected
            </span>
            <button
              type="button"
              onClick={onClearSelection}
              disabled={isPending}
              aria-label="Clear selection"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bulk Categorize */}
            <div className="relative">
              <Button
                variant="secondary"
                size="sm"
                disabled={isPending || !summary.canBulkCategorize}
                aria-haspopup="listbox"
                aria-expanded={activePopover === 'categorize'}
                title={summary.categorizeDisabledReason ?? undefined}
                onClick={() => onTogglePopover('categorize')}
                className="min-h-[40px] sm:min-h-0"
              >
                <Tag className="h-3.5 w-3.5" />
                <span>Categorize</span>
                <ChevronUp className="h-3.5 w-3.5 opacity-70" />
              </Button>

              {activePopover === 'categorize' && summary.canBulkCategorize && (
                <CategoryListbox
                  groups={filteredCategoryGroups}
                  ariaLabel={
                    summary.categorizableKind === 'income'
                      ? 'Bulk income categories'
                      : 'Bulk expense categories'
                  }
                  emptyMessage={`No ${summary.categorizableKind} categories available`}
                  onSelect={onBulkCategorize}
                  className="bottom-full left-0 z-40 mb-2 w-64 shadow-xl sm:left-auto sm:right-0"
                />
              )}
            </div>

            {/* Bulk Change Account */}
            <div className="relative">
              <Button
                variant="secondary"
                size="sm"
                disabled={isPending || !summary.canBulkChangeAccount || activeAccounts.length === 0}
                aria-haspopup="listbox"
                aria-expanded={activePopover === 'account'}
                title={summary.changeAccountDisabledReason ?? undefined}
                onClick={() => onTogglePopover('account')}
                className="min-h-[40px] sm:min-h-0"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>Change Account</span>
                <ChevronUp className="h-3.5 w-3.5 opacity-70" />
              </Button>

              {activePopover === 'account' && summary.canBulkChangeAccount && (
                <div
                  role="listbox"
                  aria-label="Target account"
                  className="absolute bottom-full right-0 z-40 mb-2 w-56 max-h-60 overflow-y-auto rounded-xl border border-border-soft bg-surface p-1.5 shadow-xl"
                >
                  {activeAccounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => onBulkChangeAccount(acc.id, acc.name)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-subtle cursor-pointer"
                    >
                      <span className="truncate font-medium">{acc.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Bulk Delete */}
            <Button
              variant="danger"
              size="sm"
              disabled={isPending || !summary.canBulkDelete}
              title={summary.maxSelectionExceededReason ?? undefined}
              onClick={onRequestDelete}
              className="min-h-[40px] sm:min-h-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </Button>
          </div>
        </div>

        {(summary.maxSelectionExceededReason ?? summary.categorizeDisabledReason) && (
          <p className="mt-2 text-xs text-amber">
            {summary.maxSelectionExceededReason ?? summary.categorizeDisabledReason}
          </p>
        )}
      </div>
    </div>
  );
}
