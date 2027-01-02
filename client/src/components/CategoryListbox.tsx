import { Check } from 'lucide-react';
import type { CategoryGroupWithCategories } from '@budgetapp/shared';
import { DEFAULT_CATEGORY_COLOR } from './ui';

interface CategoryListboxProps {
  groups: CategoryGroupWithCategories[];
  ariaLabel: string;
  emptyMessage: string;
  selectedCategoryId?: string | null;
  showUncategorizedOption?: boolean;
  onSelect: (categoryId: string | null, categoryName: string | null) => void;
  className: string;
}

export function CategoryListbox({
  groups,
  ariaLabel,
  emptyMessage,
  selectedCategoryId,
  showUncategorizedOption = true,
  onSelect,
  className,
}: CategoryListboxProps) {
  return (
    <div
      role="listbox"
      aria-label={ariaLabel}
      className={`absolute max-h-64 overflow-y-auto rounded-xl border border-border-soft bg-surface p-1.5 ${className}`}
    >
      {showUncategorizedOption && (
        <button
          type="button"
          role="option"
          aria-selected={false}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(null, null);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-amber hover:bg-surface-subtle cursor-pointer"
        >
          <span>Uncategorized</span>
        </button>
      )}

      {groups.length === 0 ? (
        <div className="px-2.5 py-2 text-xs text-ink-muted">{emptyMessage}</div>
      ) : (
        groups.map((group) => (
          <div key={group.id} className="mt-1 first:mt-0">
            <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              {group.name}
            </div>
            {group.categories.map((cat) => {
              const isSelected = Boolean(selectedCategoryId && cat.id === selectedCategoryId);
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(cat.id, cat.name);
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
  );
}
